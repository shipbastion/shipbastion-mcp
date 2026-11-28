// Markdown renderers for MCP tool results (rendered inside Cursor / Claude chat).

import { LINKS, withDomain } from "./api-client.mjs";

const ICON = { critical: "🔴", high: "🟠", medium: "🟡", low: "🔵", info: "⚪" };

export function scanMarkdown(r) {
  const c = r.severityCounts || {};
  const out = [];
  out.push(`## VibeShield scan: ${r.hostname} — Grade ${r.grade ?? "?"} (${r.score ?? "?"}/100)`);
  out.push("");
  out.push(
    r.source === "live"
      ? `Live scan by **${r.engine}** · ${r.checksExecuted ?? "?"} checks · ${r.checkedAt}`
      : `⚠️ **Local passive fallback**: ${r.fallbackReason}. Score is an estimate from a lighter check.`,
  );
  if (r.summary) out.push("", `> ${r.summary}`);
  out.push("");
  out.push(`**Findings:** ${c.critical || 0} critical · ${c.high || 0} high · ${c.medium || 0} medium · ${c.low || 0} low`);
  if (r.tls) out.push(`**TLS:** ${r.tls.ok ? "✅" : "❌"} ${r.tls.protocol || ""}${r.tls.daysRemaining != null ? ` · cert expires in ${r.tls.daysRemaining} days` : ""}${r.tls.issuer ? ` · ${r.tls.issuer}` : ""}`);
  if (r.headers) out.push(`**Security headers:** ${r.headers.passed}/${r.headers.total} passed${r.headers.missing.length ? ` · missing: ${r.headers.missing.join(", ")}` : ""}`);
  const x = r.exposure || {};
  out.push(
    `**Exposure:** leaked secrets: ${x.secretsLeaked ?? "n/a"} · exposed source maps: ${x.exposedSourceMaps ?? "n/a"}` +
      (x.envExposed != null ? ` · .env exposed: ${x.envExposed ? "YES" : "no"} · .git exposed: ${x.gitExposed ? "YES" : "no"}` : ""),
  );
  if (r.emailAuth) {
    const e = r.emailAuth;
    out.push(`**Email auth (${e.domain}):** SPF ${e.spf ? "✅" : "❌"} · DMARC ${e.dmarc ? `✅ p=${e.dmarcPolicy}` : "❌ missing"}`);
  }
  out.push("", "### Findings");
  if (!r.findings.length) out.push("No issues found. 🎉");
  for (const f of r.findings) {
    out.push(`- ${ICON[f.severity] || ""} **${f.severity.toUpperCase()}** · ${f.category} — ${f.title}${f.locked ? " 🔒" : ""}`);
    if (f.detail && f.detail !== f.title) out.push(`  - ${f.detail}`);
    if (typeof f.remediation === "string" && f.remediation && f.remediation !== f.title && f.remediation !== f.detail) {
      out.push(`  - Fix: ${f.remediation}`);
    }
  }
  out.push("", "### Next steps");
  if (r.headers?.missing?.length) out.push("- Generate copy-paste headers for your stack with the `generate_security_headers` tool.");
  if (r.lockedFindingsCount) {
    out.push(`- 🔒 ${r.lockedFindingsCount} finding(s) have locked fix details. **VibeShield Pro Cursor Auto-Fix Pack ($9)** unlocks every fix + a tailored paste-into-Cursor prompt: ${r.upgrade.proAutoFix}`);
  } else {
    out.push(`- **VibeShield Pro Cursor Auto-Fix Pack ($9)** — tailored paste-into-Cursor fix prompt for this site: ${r.upgrade.proAutoFix}`);
  }
  out.push(`- **24/7 Continuous Monitor ($19/mo)** — alerts on Slack/Discord when your grade drops: ${r.upgrade.monitor}`);
  out.push(`- Block bad deploys in CI with the free GitHub Action: ${r.upgrade.githubAction}`);
  out.push(`- Public trust page: ${r.trustPageUrl}`);
  return out.join("\n");
}

export function geoMarkdown(r) {
  const out = [`## CiteReady AI visibility: ${r.brand}${r.category ? ` (${r.category})` : ""} — ${r.score}/100 · Grade ${r.grade}`, ""];
  out.push(`Live probe by **${r.engine}** · ${r.checkedAt}${r.cached ? " (cached)" : ""}`, "");
  out.push("| Source | Found | Score |", "|---|---|---|");
  for (const [k, v] of Object.entries(r.sources)) {
    out.push(`| ${k} | ${v.found == null ? "–" : v.found ? "✅" : "❌"} | ${v.score ?? "n/a"}${v.note ? ` (${v.note})` : ""} |`);
  }
  if (r.comparison && r.competitor) {
    out.push("", `### vs ${r.competitor.brand}: ${r.competitor.score}/100 (${r.competitor.grade}) → leader: **${r.comparison.leader}** (Δ ${r.comparison.delta > 0 ? "+" : ""}${r.comparison.delta})`);
    const gaps = (r.comparison.sourceGaps || []).filter((g) => g.delta !== null && g.delta < 0);
    for (const g of gaps) out.push(`- ${g.source}: ${g.brandScore} vs ${g.competitorScore} (${g.delta})`);
  }
  out.push("", "### Gaps to close");
  if (!r.gaps.length) out.push("No high-authority gaps detected.");
  for (const g of r.gaps) out.push(`- **${g.impact}** · ${g.source} — ${g.reason || ""}\n  - Action: ${g.action}`);
  out.push("", "### Next steps");
  out.push("- Ship a spec-compliant `/llms.txt` with the `generate_llms_txt` tool so ChatGPT / Perplexity / Claude can parse your site.");
  out.push(`- Full CiteReady GEO audit & fix plan: ${r.upgrade.report}`);
  return out.join("\n");
}

export function headersMarkdown(r) {
  return [
    `## Production security headers — ${r.framework}`,
    "",
    `Save as **${r.file}**:`,
    "",
    "```" + r.language,
    r.code,
    "```",
    "",
    ...r.notes.map((n) => `- ${n}`),
    "",
    "Verify after deploy with the `vibeshield_scan_url` tool (or `npx shipbastion-mcp scan <url>`).",
    `Want every finding auto-fixed in Cursor? VibeShield Pro ($9): ${LINKS.pro}`,
  ].join("\n");
}

export function llmsMarkdown(r) {
  return [
    `## /llms.txt (${r.pageCount} page${r.pageCount === 1 ? "" : "s"})`,
    "",
    `Serve at **${r.path}** as \`text/plain\` (e.g. \`public/llms.txt\` in Next.js / Vite / Astro):`,
    "",
    "```markdown",
    r.content.trimEnd(),
    "```",
    "",
    "Make sure AI crawlers are allowed in `robots.txt`:",
    "",
    "```",
    r.robotsTxtSnippet,
    "```",
    "",
    `Then measure your AI citation visibility with the \`citeready_brand_visibility\` tool or ${LINKS.cite}.`,
  ].join("\n");
}

export function badgeMarkdown(r) {
  const out = [`## Verified by ShipBastion — ${r.domain}`, ""];
  if (r.live?.ok) out.push(`Live badge: ✅ ${r.live.label || "OK"}`, "");
  else if (r.live) out.push(`Live badge check failed (${r.live.error || `HTTP ${r.live.status}`}); URLs below are still valid once the domain is publicly reachable.`, "");
  out.push(`- Badge SVG: ${r.badgeUrl}`, `- Trust page: ${r.trustPageUrl}`, "", "**Markdown (README):**", "", "```markdown", r.markdown, "```", "", "**HTML (site footer):**", "", "```html", r.html, "```");
  out.push("", `Keep the badge green automatically — 24/7 Monitor ($19/mo): ${withDomain(LINKS.monitor, r.domain)}`);
  return out.join("\n");
}
