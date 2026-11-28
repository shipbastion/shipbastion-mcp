// Offline generators: production security headers & /llms.txt. Pure functions, no network.

import { UserInputError, normalizeUrl } from "./api-client.mjs";

// ── 3. Security headers ──────────────────────────────────────────────────────

export const FRAMEWORKS = ["nextjs", "vercel", "cloudflare", "nginx", "caddy", "express"];

const ALIASES = {
  next: "nextjs", "next.js": "nextjs", nextjs: "nextjs",
  vercel: "vercel",
  cloudflare: "cloudflare", "cloudflare-pages": "cloudflare", cf: "cloudflare", netlify: "cloudflare",
  nginx: "nginx",
  caddy: "caddy", caddyfile: "caddy",
  express: "express", node: "express", expressjs: "express",
};

export function resolveFramework(input) {
  const key = String(input ?? "").trim().toLowerCase();
  const fw = ALIASES[key];
  if (!fw) throw new UserInputError(`Unknown framework "${input}". Choose one of: ${FRAMEWORKS.join(", ")}.`);
  return fw;
}

function buildCsp(fw) {
  // Next.js (and Next on Vercel) inject inline bootstrap scripts; without a nonce
  // middleware 'unsafe-inline' is required for script-src or the app breaks.
  const nextLike = fw === "nextjs" || fw === "vercel";
  return [
    "default-src 'self'",
    nextLike ? "script-src 'self' 'unsafe-inline'" : "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'self' https:",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    "upgrade-insecure-requests",
  ].join("; ");
}

export function securityHeaders(fw, { reportOnly = false } = {}) {
  return [
    [reportOnly ? "Content-Security-Policy-Report-Only" : "Content-Security-Policy", buildCsp(fw)],
    ["Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload"],
    ["X-Frame-Options", "DENY"],
    ["X-Content-Type-Options", "nosniff"],
    ["Referrer-Policy", "strict-origin-when-cross-origin"],
    ["Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()"],
    ["Cross-Origin-Opener-Policy", "same-origin"],
  ];
}

const q = (s) => JSON.stringify(s);

const RENDERERS = {
  nextjs: (h) => ({
    file: "next.config.mjs",
    language: "js",
    code: `/** @type {import('next').NextConfig} */
const securityHeaders = [
${h.map(([k, v]) => `  { key: ${q(k)}, value: ${q(v)} },`).join("\n")}
];

const nextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;`,
    notes: [
      "Merge into your existing next.config.(mjs|js|ts); keep any other config keys.",
      "`next dev` needs 'unsafe-eval' in script-src for React Refresh — apply headers only in production or add it for dev.",
      "For a strict nonce-based CSP, generate a per-request nonce in middleware.ts and drop 'unsafe-inline'.",
    ],
  }),
  vercel: (h) => ({
    file: "vercel.json",
    language: "json",
    code: JSON.stringify({ headers: [{ source: "/(.*)", headers: h.map(([key, value]) => ({ key, value })) }] }, null, 2),
    notes: ["Merge the `headers` array into your existing vercel.json.", "Works for any framework deployed on Vercel (Next.js, Vite, Astro, SvelteKit…)."],
  }),
  cloudflare: (h) => ({
    file: "_headers",
    language: "text",
    code: `/*\n${h.map(([k, v]) => `  ${k}: ${v}`).join("\n")}`,
    notes: [
      "Place `_headers` in your build output directory (e.g. public/ or dist/) for Cloudflare Pages — Netlify uses the same format.",
      "For Workers, set the same headers on the Response, or use a Transform Rule → Modify Response Header.",
    ],
  }),
  nginx: (h) => ({
    file: "nginx.conf (inside server { ... })",
    language: "nginx",
    code: `# Security headers — 'always' also applies them to error responses
server_tokens off;
${h.map(([k, v]) => `add_header ${k} ${q(v)} always;`).join("\n")}`,
    notes: [
      "nginx does NOT inherit add_header into a location block that defines its own add_header — repeat them there (or use an include file).",
      "Reload with: sudo nginx -t && sudo systemctl reload nginx",
    ],
  }),
  caddy: (h) => ({
    file: "Caddyfile (inside your site block)",
    language: "caddyfile",
    code: `header {
${h.map(([k, v]) => `\t${k} ${q(v)}`).join("\n")}
\t-Server
\t-X-Powered-By
}`,
    notes: ["Caddy already serves automatic HTTPS; HSTS preload is safe once every subdomain is HTTPS.", "Reload with: caddy reload"],
  }),
  express: (h) => ({
    file: "security-headers.js",
    language: "js",
    code: `// Zero-dependency Express middleware
const SECURITY_HEADERS = {
${h.map(([k, v]) => `  ${q(k)}: ${q(v)},`).join("\n")}
};

export function securityHeaders(req, res, next) {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
  next();
}

// app.disable("x-powered-by");
// app.use(securityHeaders);`,
    notes: ["Register before your routes and static middleware.", "Only send HSTS when served over HTTPS (behind a proxy, set app.set('trust proxy', 1))."],
  }),
};

export function generateSecurityHeaders(framework, opts = {}) {
  const fw = resolveFramework(framework);
  const headers = securityHeaders(fw, opts);
  return { framework: fw, headers: Object.fromEntries(headers), ...RENDERERS[fw](headers) };
}

// ── 4. llms.txt (https://llmstxt.org) ────────────────────────────────────────

const mdText = (s) => String(s).replace(/[\r\n]+/g, " ").replace(/([[\]])/g, "\\$1").trim();

function parsePage(p, base) {
  // Accept {title,url,description,section} objects or "Title|url|desc" / bare-URL strings.
  let o = p;
  if (typeof p === "string") {
    const parts = p.split("|").map((s) => s.trim());
    o = parts.length > 1 ? { title: parts[0], url: parts[1], description: parts[2] } : { url: parts[0] };
  }
  if (!o || typeof o !== "object" || !o.url) throw new UserInputError("Each keyPage needs at least a url.");
  let abs;
  try {
    abs = new URL(String(o.url), base).href;
  } catch {
    throw new UserInputError(`Invalid keyPage url: ${o.url}`);
  }
  const fallbackTitle = new URL(abs).pathname.replace(/\/$/, "").split("/").pop() || "Home";
  return {
    title: mdText(o.title || fallbackTitle.replace(/[-_]/g, " ").replace(/^\w/, (c) => c.toUpperCase())),
    url: abs,
    description: o.description ? String(o.description).replace(/[\r\n]+/g, " ").trim() : "",
    section: String(o.section || "").trim() || "Key Pages",
  };
}

export function generateLlmsTxt({ siteName, url, description, keyPages = [], details } = {}) {
  const name = String(siteName ?? "").trim();
  const desc = String(description ?? "").replace(/[\r\n]+/g, " ").trim();
  if (!name) throw new UserInputError("siteName is required.");
  if (!desc) throw new UserInputError("description is required.");
  const base = normalizeUrl(url);
  const pages = (Array.isArray(keyPages) ? keyPages : [keyPages]).filter(Boolean).map((p) => parsePage(p, base));
  if (!pages.length) pages.push({ title: "Home", url: base.href, description: desc, section: "Key Pages" });

  const sections = new Map();
  for (const p of pages) {
    const key = /^optional$/i.test(p.section) ? "Optional" : p.section;
    if (!sections.has(key)) sections.set(key, []);
    sections.get(key).push(p);
  }
  // Spec: "Optional" section (if any) goes last — LLMs may skip it for shorter context.
  const ordered = [...sections.entries()].sort(([a], [b]) => (a === "Optional") - (b === "Optional"));

  const lines = [`# ${name.replace(/[\r\n]+/g, " ")}`, "", `> ${desc}`, ""];
  if (details) lines.push(String(details).trim(), "");
  for (const [section, items] of ordered) {
    lines.push(`## ${section}`, "");
    for (const p of items) lines.push(`- [${p.title}](${p.url})${p.description ? `: ${p.description}` : ""}`);
    lines.push("");
  }
  const content = lines.join("\n").replace(/\n+$/, "\n");
  return {
    content,
    path: new URL("/llms.txt", base).href,
    pageCount: pages.length,
    robotsTxtSnippet: ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-User", "PerplexityBot", "Google-Extended"]
      .map((b) => `User-agent: ${b}\nAllow: /`)
      .join("\n\n"),
  };
}
