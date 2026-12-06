// ShipBastion API client — zero dependencies (Node 18+ global fetch, node:dns, node:tls).
//
// Talks to the live public endpoints:
//   GET https://shipbastion.com/api/free-scan?url=...                      (VibeShield scan)
//   GET https://cite.shipbastion.com/api/brand-visibility?brand=&category=&competitor=
//   GET https://shipbastion.com/badge/trust/<domain>.svg                    (trust badge)
//
// If the scan API is rate-limited / unreachable, falls back to a local *passive*
// check (only fetches the page and the assets it publicly references).

import dns from "node:dns/promises";
import net from "node:net";
import tls from "node:tls";
import { readFileSync } from "node:fs";

export const VERSION = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).version;

const env = (k, d) => (process.env[k] && process.env[k].trim()) || d;
const stripSlash = (s) => s.replace(/\/+$/, "");

export const API_BASE = stripSlash(env("SHIPBASTION_API_BASE", "https://shipbastion.com"));
export const CITE_BASE = stripSlash(env("SHIPBASTION_CITE_BASE", "https://cite.shipbastion.com"));
const TIMEOUT_MS = Number(env("SHIPBASTION_TIMEOUT_MS", "45000")) || 45000;
const FORCE_OFFLINE = /^(1|true|yes)$/i.test(env("SHIPBASTION_OFFLINE", ""));
const UA = `shipbastion-mcp/${VERSION} (+https://github.com/zColdWater/shipbastion-mcp)`;

export const LINKS = {
  home: "https://shipbastion.com",
  cite: "https://cite.shipbastion.com",
  pro: "https://shipbastion.com/checkout/vibeshield-pro",
  monitor: "https://shipbastion.com/checkout/vibeshield-monitor",
  action: "https://github.com/zColdWater/shipbastion-action",
};

export const withDomain = (url, domain) =>
  domain ? `${url}?domain=${encodeURIComponent(domain)}` : url;

export class UserInputError extends Error {}

// ── Input normalisation & SSRF guard ─────────────────────────────────────────

const HOST_RE = /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/i;

export function normalizeUrl(input) {
  let raw = String(input ?? "").trim();
  if (!raw) throw new UserInputError("A URL is required (e.g. https://myapp.com).");
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new UserInputError(`Not a valid URL: ${input}`);
  }
  if (!/^https?:$/.test(u.protocol)) throw new UserInputError("Only http:// and https:// URLs can be scanned.");
  if (u.username || u.password) throw new UserInputError("URLs with embedded credentials are not allowed.");
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (isPrivateHost(host)) throw new UserInputError("Private, localhost and internal addresses cannot be scanned. Use a public URL.");
  if (!net.isIP(host) && !HOST_RE.test(host)) throw new UserInputError(`Not a valid public hostname: ${host}`);
  return u;
}

export function normalizeDomain(input) {
  const raw = String(input ?? "").trim();
  if (!raw) throw new UserInputError("A domain is required (e.g. myapp.com).");
  const host = normalizeUrl(raw).hostname.toLowerCase().replace(/^www\./, "");
  if (net.isIP(host)) throw new UserInputError("Trust badges require a domain name, not an IP address.");
  return host;
}

function isPrivateHost(host) {
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return true;
  return net.isIP(host) ? isPrivateIp(host) : false;
}

export function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIp(mapped[1]);
    return v === "::" || v === "::1" || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || v.startsWith("ff");
  }
  return true;
}

async function assertPublicResolution(host) {
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new UserInputError("Private address blocked.");
    return;
  }
  const addrs = await dns.lookup(host, { all: true }).catch(() => {
    throw new UserInputError(`DNS lookup failed for ${host} — is the domain live?`);
  });
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) {
    throw new UserInputError(`${host} resolves to a private/internal address; refusing to scan.`);
  }
}

// ── HTTP helpers ─────────────────────────────────────────────────────────────

async function getJson(url, timeoutMs = TIMEOUT_MS) {
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON (e.g. HTML error page from a proxy) */
  }
  return { status: res.status, headers: res.headers, json, text };
}

// ── 1. VibeShield scan ───────────────────────────────────────────────────────

/**
 * Runs the live ShipBastion scan; falls back to a local passive check if the API
 * is rate-limited (429), erroring (5xx), returns non-JSON, or is unreachable.
 */
export async function scanUrl(input) {
  const u = normalizeUrl(input);
  const emailAuthP = checkEmailAuth(u.hostname).catch(() => null);

  let live = null;
  let fallbackReason = null;
  if (FORCE_OFFLINE) {
    fallbackReason = "SHIPBASTION_OFFLINE=1 (forced local mode)";
  } else {
    try {
      const r = await getJson(`${API_BASE}/api/free-scan?url=${encodeURIComponent(u.href)}`);
      if (r.json && r.json.ok === true) live = r.json;
      else if (r.status === 429) fallbackReason = "ShipBastion API rate limit reached (HTTP 429)";
      else if (r.status >= 500 || !r.json) fallbackReason = `ShipBastion API unavailable (HTTP ${r.status})`;
      else throw new UserInputError(r.json.error || `Scan rejected (HTTP ${r.status}).`);
    } catch (e) {
      if (e instanceof UserInputError) throw e;
      fallbackReason = `ShipBastion API unreachable (${e.name === "TimeoutError" ? "timeout" : e.message})`;
    }
  }

  const report = live ? fromLiveScan(live, u) : await localPassiveScan(u, fallbackReason);
  report.emailAuth = await emailAuthP;
  if (report.emailAuth) addEmailAuthFindings(report);
  report.upgrade = {
    proAutoFix: withDomain(LINKS.pro, report.hostname),
    monitor: withDomain(LINKS.monitor, report.hostname),
    githubAction: LINKS.action,
  };
  return report;
}

const SEVERITIES = ["critical", "high", "medium", "low", "info"];

function fromLiveScan(j, u) {
  const a = j.assessment || {};
  const hostname = j.hostname || j.domain || j.target || u?.hostname || "unknown";
  const findings = (j.findings || []).map((f) => ({
    severity: SEVERITIES.includes(f.severity) ? f.severity : "info",
    category: f.category || "General",
    title: f.title || f.titleEn || f.summary || (f.locked ? `${f.category || "Security"} finding` : "Finding"),
    detail: f.locked ? null : f.summary || f.noteEn || f.detail || null,
    remediation: f.locked ? null : f.remediation || f.fix || null,
    locked: Boolean(f.locked),
  }));
  const checks = j.headers?.checks || [];
  return {
    source: "live",
    engine: `ShipBastion VibeShield ${j.engineVersion || "v10"}`.trim(),
    url: j.url || u?.href || `https://${hostname}`,
    hostname,
    checkedAt: j.checkedAt || j.scannedAt || new Date().toISOString(),
    score: a.score ?? j.score ?? null,
    projectedScore: a.projectedScore ?? null,
    grade: a.grade ?? j.grade ?? null,
    status: a.status ?? null,
    summary: a.executiveSummary || j.cursorAutoFixPrompt?.preview || null,
    checksExecuted: j.checksExecuted ?? j.total ?? findings.length,
    stack: j.stack || [],
    tls: j.tls
      ? { ok: j.tls.ok, protocol: j.tls.protocol, issuer: j.tls.issuer, daysRemaining: j.tls.daysRemaining, expired: j.tls.expired }
      : null,
    headers: checks.length
      ? { passed: j.headers.passed, total: j.headers.total, missing: checks.filter((c) => !c.present).map((c) => c.name) }
      : null,
    exposure: {
      secretsLeaked: j.secrets?.count ?? 0,
      exposedSourceMaps: (j.endpoints?.exposedSourceMaps || []).length,
      envExposed: Boolean(j.endpoints?.envExposed),
      gitExposed: Boolean(j.endpoints?.gitExposed),
      sensitiveEndpointsExposed: j.endpointProbes?.exposedCount ?? 0,
      subdomainTakeover: Boolean(j.takeover?.vulnerable),
    },
    findings,
    lockedFindingsCount: j.lockedFindingsCount ?? j.hidden ?? findings.filter((f) => f.locked).length,
    severityCounts: countSeverities(findings),
    trustPageUrl: j.trustPageUrl || `${API_BASE}/trust/${encodeURIComponent(hostname)}`,
    badgeUrl: j.trustBadgeUrl || `${API_BASE}/badge/trust/${encodeURIComponent(hostname)}.svg`,
    fallbackReason: null,
  };
}

function countSeverities(findings) {
  const c = { critical: 0, high: 0, medium: 0, low: 0, info: 0, total: findings.length };
  for (const f of findings) c[f.severity] = (c[f.severity] || 0) + 1;
  return c;
}

// ── Local passive fallback ───────────────────────────────────────────────────

// Key-shaped patterns. Built from fragments so this source file itself never
// looks like it contains a credential to secret scanners.
const SECRET_PATTERNS = [
  ["Stripe live secret key", "critical", new RegExp("sk_" + "live_[0-9a-zA-Z]{20,}")],
  ["Stripe restricted key", "high", new RegExp("rk_" + "live_[0-9a-zA-Z]{20,}")],
  ["AWS access key ID", "critical", new RegExp("\\b(AKIA|ASIA)" + "[0-9A-Z]{16}\\b")],
  ["OpenAI API key", "critical", new RegExp("\\bsk-(proj-)?" + "[A-Za-z0-9_-]{32,}")],
  ["Anthropic API key", "critical", new RegExp("\\bsk-" + "ant-[A-Za-z0-9_-]{32,}")],
  ["GitHub token", "critical", new RegExp("\\bgh[pousr]_" + "[A-Za-z0-9]{36,}")],
  ["Slack token", "high", new RegExp("\\bxox[baprs]-" + "[A-Za-z0-9-]{10,}")],
  ["Private key block", "critical", new RegExp("-----BEGIN (RSA |EC |OPENSSH )?" + "PRIVATE KEY-----")],
  ["Supabase service_role JWT", "critical", new RegExp("eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]*" + "c2VydmljZV9yb2xl[A-Za-z0-9_-]*\\.[A-Za-z0-9_-]+")],
];

const HEADER_CHECKS = [
  ["Strict-Transport-Security", "medium", (h, https) => !https || /max-age=\d{7,}/i.test(h.get("strict-transport-security") || "")],
  ["Content-Security-Policy", "medium", (h) => h.has("content-security-policy")],
  ["X-Frame-Options", "low", (h) => h.has("x-frame-options") || /frame-ancestors/i.test(h.get("content-security-policy") || "")],
  ["X-Content-Type-Options", "low", (h) => /nosniff/i.test(h.get("x-content-type-options") || "")],
  ["Referrer-Policy", "low", (h) => h.has("referrer-policy")],
  ["Permissions-Policy", "low", (h) => h.has("permissions-policy")],
  ["Cross-Origin-Opener-Policy", "low", (h) => h.has("cross-origin-opener-policy")],
];

const MAX_BODY = 1_500_000;

async function readCapped(res) {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  while (size < MAX_BODY) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  reader.cancel().catch(() => {});
  return Buffer.concat(chunks).toString("utf8");
}

/** fetch with manual, SSRF-checked redirects. */
async function safeFetch(url, timeoutMs = 12000, hops = 5) {
  let current = new URL(url);
  for (let i = 0; i <= hops; i++) {
    await assertPublicResolution(current.hostname.replace(/^\[|\]$/g, ""));
    const res = await fetch(current, {
      redirect: "manual",
      headers: { "User-Agent": UA, Accept: "text/html,application/javascript,*/*" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      res.body?.cancel().catch(() => {});
      current = normalizeUrl(new URL(loc, current).href);
      continue;
    }
    return { res, finalUrl: current };
  }
  throw new Error("Too many redirects");
}

function tlsProbe(host, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const sock = tls.connect({ host, port: 443, servername: host, rejectUnauthorized: false, timeout: timeoutMs }, () => {
      const cert = sock.getPeerCertificate();
      const validTo = cert?.valid_to ? new Date(cert.valid_to) : null;
      const out = {
        ok: sock.authorized,
        protocol: sock.getProtocol(),
        issuer: cert?.issuer?.O || cert?.issuer?.CN || null,
        daysRemaining: validTo ? Math.floor((validTo - Date.now()) / 86400000) : null,
        expired: validTo ? validTo < new Date() : null,
        authorizationError: sock.authorizationError ? String(sock.authorizationError) : null,
      };
      sock.end();
      resolve(out);
    });
    sock.on("timeout", () => { sock.destroy(); resolve({ ok: false, error: "TLS timeout" }); });
    sock.on("error", (e) => resolve({ ok: false, error: e.message }));
  });
}

async function localPassiveScan(u, fallbackReason) {
  const findings = [];
  const add = (severity, category, title, detail, remediation = null) =>
    findings.push({ severity, category, title, detail, remediation, locked: false });

  const { res, finalUrl } = await safeFetch(u.href).catch((e) => {
    if (e instanceof UserInputError) throw e;
    throw new Error(`Could not connect to ${u.hostname} (${e.message}). ${fallbackReason}.`);
  });
  const html = await readCapped(res);
  const https = finalUrl.protocol === "https:";
  const h = res.headers;

  // Headers
  const missing = HEADER_CHECKS.filter(([, , ok]) => !ok(h, https));
  for (const [name, sev] of missing) {
    add(sev, "HTTP Security Headers", `Missing or weak ${name}`, `${name} is not set (or too weak) on ${finalUrl.origin}.`,
      "Run generate_security_headers for copy-paste config.");
  }
  const leaky = ["server", "x-powered-by"].filter((k) => /\d/.test(h.get(k) || ""));
  if (leaky.length) add("low", "Information Disclosure", "Server version disclosed in response headers", leaky.map((k) => `${k}: ${h.get(k)}`).join("; "));

  // TLS
  let tlsInfo = null;
  if (!https) {
    add("high", "Transport Security", "Site served over plain HTTP", `${finalUrl.href} did not redirect to HTTPS.`, "Force HTTPS redirects and enable HSTS.");
  } else {
    tlsInfo = await tlsProbe(finalUrl.hostname);
    if (tlsInfo.expired) add("critical", "Transport Security", "TLS certificate expired", tlsInfo.authorizationError || "");
    else if (tlsInfo.ok === false && tlsInfo.authorizationError) add("high", "Transport Security", "TLS certificate not trusted", tlsInfo.authorizationError);
    else if (tlsInfo.daysRemaining !== null && tlsInfo.daysRemaining < 14) add("medium", "Transport Security", `TLS certificate expires in ${tlsInfo.daysRemaining} days`, "Renew soon.");
    if (/TLSv1(\.1)?$/.test(tlsInfo.protocol || "")) add("medium", "Transport Security", `Weak TLS protocol negotiated (${tlsInfo.protocol})`, "Disable TLS 1.0/1.1.");
  }

  // Leaked keys & source maps in the page + up to 3 same-origin scripts it references.
  const scriptUrls = [...html.matchAll(/<script[^>]+src=["']([^"']+\.m?js[^"']*)["']/gi)]
    .map((m) => { try { return new URL(m[1], finalUrl); } catch { return null; } })
    .filter((s) => s && s.hostname === finalUrl.hostname)
    .slice(0, 3);
  const bodies = [{ where: finalUrl.href, text: html }];
  for (const s of scriptUrls) {
    try {
      const r = await safeFetch(s.href, 10000);
      bodies.push({ where: s.href, text: await readCapped(r.res) });
    } catch { /* skip unreachable asset */ }
  }
  let secretsLeaked = 0;
  let exposedSourceMaps = 0;
  for (const { where, text } of bodies) {
    for (const [label, sev, re] of SECRET_PATTERNS) {
      const m = text.match(re);
      if (m) {
        secretsLeaked++;
        add(sev, "Leaked Secrets", `${label} exposed in client code`, `${where} contains ${m[0].slice(0, 8)}… (masked)`, "Rotate the key immediately and move it server-side.");
      }
    }
    if (where !== finalUrl.href && /\/\/[#@] sourceMappingURL=(?!data:)\S+/.test(text)) {
      exposedSourceMaps++;
      add("medium", "Source Exposure", "Production source map referenced", `${where} references a sourceMappingURL, which can expose original source code.`, "Disable production source maps or restrict access.");
    }
  }

  const findingsSorted = findings.sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
  const r = {
    source: "local-passive",
    engine: `shipbastion-mcp local passive check ${VERSION}`,
    url: finalUrl.href,
    hostname: finalUrl.hostname,
    checkedAt: new Date().toISOString(),
    score: null,
    projectedScore: 100,
    grade: null,
    status: null,
    summary: null,
    checksExecuted: HEADER_CHECKS.length + SECRET_PATTERNS.length * bodies.length + 3,
    stack: [h.get("server"), h.get("x-powered-by")].filter(Boolean),
    tls: tlsInfo,
    headers: { passed: HEADER_CHECKS.length - missing.length, total: HEADER_CHECKS.length, missing: missing.map(([n]) => n) },
    exposure: { secretsLeaked, exposedSourceMaps, envExposed: null, gitExposed: null, sensitiveEndpointsExposed: null, subdomainTakeover: null },
    findings: findingsSorted,
    lockedFindingsCount: 0,
    severityCounts: null,
    trustPageUrl: `${API_BASE}/trust/${encodeURIComponent(finalUrl.hostname)}`,
    badgeUrl: `${API_BASE}/badge/trust/${encodeURIComponent(finalUrl.hostname)}.svg`,
    fallbackReason,
  };
  rescoreLocal(r);
  r.summary = `Local passive check (${fallbackReason}). Checked headers, TLS, DNS email auth and ${bodies.length} public asset(s) for leaked keys/source maps. For the full 100+ check deep scan, retry later or visit ${LINKS.home}.`;
  return r;
}

const PENALTY = { critical: 30, high: 15, medium: 8, low: 3, info: 0 };

function rescoreLocal(r) {
  r.severityCounts = countSeverities(r.findings);
  const score = Math.max(0, 100 - r.findings.reduce((s, f) => s + PENALTY[f.severity], 0));
  r.score = score;
  r.grade = gradeFor(score);
  r.status = score >= 90 ? "LOW_RISK" : score >= 70 ? "MODERATE_RISK" : "HIGH_RISK";
}

export function gradeFor(score) {
  return score >= 97 ? "A+" : score >= 90 ? "A" : score >= 80 ? "B" : score >= 70 ? "C" : score >= 60 ? "D" : "F";
}

// ── DNS email authentication (SPF / DMARC) ───────────────────────────────────

const MULTI_PART_SLD = new Set(["co", "com", "org", "net", "ac", "gov", "edu", "ne", "or"]);

export function registrableDomain(host) {
  const parts = host.toLowerCase().split(".");
  if (parts.length <= 2) return host.toLowerCase();
  const sld = parts[parts.length - 2];
  const take = parts[parts.length - 1].length === 2 && MULTI_PART_SLD.has(sld) ? 3 : 2;
  return parts.slice(-take).join(".");
}

async function txt(name) {
  try {
    return (await dns.resolveTxt(name)).map((r) => r.join(""));
  } catch {
    return [];
  }
}

export async function checkEmailAuth(host) {
  if (net.isIP(host)) return null;
  const domain = registrableDomain(host);
  const [apex, dmarcRecs] = await Promise.all([txt(domain), txt(`_dmarc.${domain}`)]);
  const spf = apex.find((r) => /^v=spf1/i.test(r)) || null;
  const dmarc = dmarcRecs.find((r) => /^v=DMARC1/i.test(r)) || null;
  const policy = dmarc ? (dmarc.match(/;\s*p=(\w+)/i)?.[1] || "none").toLowerCase() : null;
  return { domain, spf, dmarc, dmarcPolicy: policy };
}

function addEmailAuthFindings(r) {
  const e = r.emailAuth;
  const extra = [];
  if (!e.dmarc) extra.push(["medium", `No DMARC record on ${e.domain}`, `_dmarc.${e.domain} has no v=DMARC1 TXT record — anyone can spoof email from your domain.`, `Add TXT _dmarc.${e.domain} "v=DMARC1; p=quarantine; rua=mailto:dmarc@${e.domain}"`]);
  else if (e.dmarcPolicy === "none") extra.push(["low", `DMARC policy is p=none on ${e.domain}`, "Monitoring-only DMARC does not stop spoofed mail.", "Move to p=quarantine, then p=reject."]);
  if (!e.spf) extra.push(["low", `No SPF record on ${e.domain}`, "No v=spf1 TXT record found at the apex.", `Add TXT ${e.domain} "v=spf1 -all" (or include your mail provider).`]);
  for (const [severity, title, detail, remediation] of extra) {
    r.findings.push({ severity, category: "Email Authentication (DNS)", title, detail, remediation, locked: false, addedBy: "shipbastion-mcp" });
  }
  if (r.source === "local-passive") rescoreLocal(r);
  else r.severityCounts = countSeverities(r.findings); // live score is ShipBastion's; we only append DNS findings
}

// ── 2. CiteReady brand visibility ────────────────────────────────────────────

export async function brandVisibility({ brand, category, competitor, domain } = {}) {
  const b = String(brand ?? "").trim();
  if (b.length < 2) throw new UserInputError("brand is required (min 2 characters).");
  const qs = new URLSearchParams({ brand: b.slice(0, 80) });
  if (category) qs.set("category", String(category).trim().slice(0, 80));
  if (competitor) qs.set("competitor", String(competitor).trim().slice(0, 80));
  if (domain) qs.set("domain", String(domain).trim().slice(0, 120));
  let r;
  try {
    r = await getJson(`${CITE_BASE}/api/brand-visibility?${qs}`);
  } catch (e) {
    throw new Error(`CiteReady API unreachable (${e.name === "TimeoutError" ? "timeout" : e.message}). Try ${LINKS.cite} in the browser.`);
  }
  if (!r.json || r.json.ok !== true) {
    const msg = r.json?.error || `CiteReady API error (HTTP ${r.status}).`;
    if (r.status >= 400 && r.status < 500 && r.status !== 429) throw new UserInputError(msg);
    throw new Error(msg);
  }
  const j = r.json;
  return {
    source: "live",
    engine: j.engine,
    checkedAt: j.checkedAtUtc,
    cached: Boolean(j.cached),
    brand: j.brand,
    category: j.category,
    score: j.aiCitationAuthorityScore,
    grade: j.grade,
    sources: Object.fromEntries(
      Object.entries(j.sources || {}).map(([k, v]) =>
        v?.probed === false
          ? [k, { ok: null, found: null, score: null, note: "not probed — pass a domain to check llms.txt & schema.org" }]
          : [k, { ok: v?.ok ?? v?.probed ?? null, found: v?.found ?? v?.hasLlmsTxt ?? null, score: v?.score ?? null, note: v?.note || null }],
      ),
    ),
    gaps: (j.missingHighAuthoritySources || []).map((m) => ({ source: m.source, impact: m.impact, reason: m.reason, action: m.action })),
    competitor: j.competitor ? { brand: j.competitor.brand, score: j.competitor.aiCitationAuthorityScore, grade: j.competitor.grade } : null,
    comparison: j.comparison
      ? { leader: j.comparison.leader, delta: j.comparison.delta, sourceGaps: j.comparison.sourceGaps }
      : null,
    upgrade: { citeReady: LINKS.cite, report: j.upgradeUrl || LINKS.cite },
  };
}

// ── 5. Trust badge ───────────────────────────────────────────────────────────

export async function trustBadge(domainInput, { verify = true } = {}) {
  const domain = normalizeDomain(domainInput);
  const badgeUrl = `${API_BASE}/badge/trust/${encodeURIComponent(domain)}.svg`;
  const trustPageUrl = `${API_BASE}/trust/${encodeURIComponent(domain)}`;
  const out = {
    domain,
    badgeUrl,
    trustPageUrl,
    markdown: `[![Verified by ShipBastion](${badgeUrl})](${trustPageUrl})`,
    html: `<a href="${trustPageUrl}" target="_blank" rel="noopener"><img src="${badgeUrl}" alt="Verified by ShipBastion" height="30"></a>`,
    live: null,
    upgrade: { monitor: withDomain(LINKS.monitor, domain), proAutoFix: withDomain(LINKS.pro, domain) },
  };
  if (verify && !FORCE_OFFLINE) {
    try {
      const res = await fetch(badgeUrl, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      const svg = await res.text();
      const label = svg.match(/aria-label="([^"]+)"/)?.[1] || "";
      const m = label.match(/Grade\s+([A-F][+-]?)\s*\((\d+)\/100\)/);
      out.live = {
        ok: res.ok && svg.includes("<svg"),
        status: res.status,
        label: label || null,
        grade: m?.[1] || null,
        score: m ? Number(m[2]) : null,
      };
    } catch (e) {
      out.live = { ok: false, error: e.name === "TimeoutError" ? "timeout" : e.message };
    }
  }
  return out;
}
