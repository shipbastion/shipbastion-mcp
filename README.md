# shipbastion-mcp

> **ShipBastion — Passive pre-launch security, Supabase RLS, DMARC & AI search (`llms.txt`) audit for indie SaaS & AI-built apps.**  
> Official MCP server & CLI for Cursor, Claude Code, Claude Desktop, Windsurf, VS Code, and Antigravity · Native **8-language support**: `EN · FR · ES · PT · 日本語 · 한국어 · 繁體中文 · 简体中文`

[![zColdWater/mcp-launch-audit MCP server](https://glama.ai/mcp/servers/zColdWater/mcp-launch-audit/badges/score.svg)](https://glama.ai/mcp/servers/zColdWater/mcp-launch-audit)
[![Remote MCP](https://img.shields.io/badge/Remote_MCP-api.shipbastion.com%2Fmcp-7c3aed?logo=modelcontextprotocol&logoColor=white)](https://api.shipbastion.com/mcp)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D18-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![Zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](package.json)
[![MCP](https://img.shields.io/badge/MCP-2024--11--05%20→%202025--11--25-7c3aed)](https://modelcontextprotocol.io)
[![ShipBastion Security Score](https://shipbastion.com/api/badge.svg?url=shipbastion.com)](https://shipbastion.com/?scan=shipbastion.com)
[![Watch 60s Demo](https://img.shields.io/badge/YouTube_Short-60s_Demo-ef4444?logo=youtube&logoColor=white)](https://youtube.com/shorts/E04E_xEnZP0)

Ask your AI coding agent *"audit my landing page before launch"*, *"check if my Supabase RLS or JS bundles leak secrets"*, or *"is my domain DMARC & `/llms.txt` ready?"* and get a graded report with copy-paste fixes without leaving your editor.

> 🎬 **Watch the 60-second live demo:** [ShipBastion Pre-Launch Audit in Action (YouTube Short)](https://youtube.com/shorts/E04E_xEnZP0)

- **Zero-install Remote MCP (`https://api.shipbastion.com/mcp`):** Streamable HTTP endpoint — connect in 1 click with no Node install or API key.
- **Zero-dependency Local Stdio + CLI:** One `npx` command, Node 18+, nothing to compile, with local passive fallback if rate-limited.
- **Read-only & non-intrusive:** Only inspects public HTTP responses, DNS records, RDAP, and public bundles; refuses private/localhost addresses.

---

## One-Click Remote MCP Install (`https://api.shipbastion.com/mcp`)

Use the hosted Streamable HTTP endpoint for instant setup across all 4 ShipBastion pillars (**Security / VibeShield**, **Email DNS / InboxShield**, **AI Search / CiteReady**, and **Brand / BrandShield**):

### Cursor (One-Click)

[![Install in Cursor](https://cursor.com/deeplink/mcp-install-dark.svg)](cursor://anysphere.cursor-deeplink/mcp/install?name=shipbastion&config=eyJ1cmwiOiJodHRwczovL2FwaS5zaGlwYmFzdGlvbi5jb20vbWNwIn0=)

Or add to `~/.cursor/mcp.json` (global) or `.cursor/mcp.json` (per project):

```json
{
  "mcpServers": {
    "shipbastion": {
      "url": "https://api.shipbastion.com/mcp"
    }
  }
}
```

### Claude Code

```bash
claude mcp add --transport http shipbastion https://api.shipbastion.com/mcp
# Or add globally for every project:
claude mcp add --scope user --transport http shipbastion https://api.shipbastion.com/mcp
```

### Claude Desktop

Open **Settings → Connectors → Add custom connector** and enter:

- **Name:** `ShipBastion`
- **Remote MCP server URL:** `https://api.shipbastion.com/mcp`

*(Or use the local stdio config below in `claude_desktop_config.json`.)*

### Windsurf

Add to `~/.codeium/windsurf/mcp_config.json` (or **Windsurf Settings → Cascade → MCP Servers → View raw config**):

```json
{
  "mcpServers": {
    "shipbastion": {
      "serverUrl": "https://api.shipbastion.com/mcp"
    }
  }
}
```

### VS Code (Copilot Agent Mode)

```bash
code --add-mcp '{"name":"shipbastion","type":"http","url":"https://api.shipbastion.com/mcp"}'
```

### Antigravity

In the Agent panel open **⋯ → MCP Servers → Manage MCP Servers → View raw config** and add:

```json
{
  "mcpServers": {
    "shipbastion": {
      "serverUrl": "https://api.shipbastion.com/mcp"
    }
  }
}
```

---

## Local Stdio Install (Zero Dependencies + Offline Generators)

If you also want the offline `generate_security_headers` and `generate_llms_txt` tools or local CLI execution:

### Cursor (Local Stdio One-Click)

[![Install Local Stdio in Cursor](https://cursor.com/deeplink/mcp-install-dark.svg)](cursor://anysphere.cursor-deeplink/mcp/install?name=shipbastion-local&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsImdpdGh1YjpzaGlwYmFzdGlvbi9zaGlwYmFzdGlvbi1tY3AiXX0=)

### Claude Code (Local Stdio)

```bash
claude mcp add shipbastion-local -- npx -y github:shipbastion/shipbastion-mcp
```

### Cursor / Claude Desktop / Windsurf JSON (Local Stdio)

```json
{
  "mcpServers": {
    "shipbastion": {
      "command": "npx",
      "args": ["-y", "github:shipbastion/shipbastion-mcp"]
    }
  }
}
```

---

## Tools

### Remote Streamable HTTP (`https://api.shipbastion.com/mcp`) — 4-Pillar Live Scanner

| Tool | What it audits |
|---|---|
| `audit_web_app_security(url)` | **VibeShield 6-phase scanner:** TLS & dangling CNAME takeover, leaked API keys in client JS bundles (`NEXT_PUBLIC_`, `VITE_`, Stripe, OpenAI, Supabase `service_role`), exposed `.js.map` source maps / `.env` / `.git`, 10 Mozilla Observatory headers + CSP AST, read-only Supabase RLS & Firebase rule probes, and framework CVEs. |
| `audit_email_deliverability(domain)` | **InboxShield:** MX servers, recursive SPF 10-lookup ceiling (`PermError`), 18+ ESP DKIM selectors, DMARC policy enforcement (`p=none` vs `p=reject`), MTA-STS/BIMI, and DNSBL blocklists. |
| `audit_ai_search_visibility(url)` | **CiteReady:** `/llms.txt` availability (catching SPA HTML soft-404s), `robots.txt` access for `OAI-SearchBot`, `GPTBot`, `ClaudeBot`, `PerplexityBot`, and Schema.org JSON-LD entity validation. |
| `check_brand_availability(name, tlds?)` | **BrandShield:** Live RDAP/DNS domain availability, developer handle availability (GitHub, npm, PyPI, Bluesky), and live USPTO trademark conflict screening. |
| `full_launch_readiness_audit(domain)` | Combined multi-pillar launch readiness score, letter grade, and prioritized remediation checklist for one domain. |

### Local Stdio (`npx -y github:shipbastion/shipbastion-mcp`)

| Tool | What it does | Network |
|---|---|---|
| `vibeshield_scan_url(url)` | Live 100+ check security scan (headers, TLS, SPF/DMARC, subdomain takeover, JS bundle secret leaks, exposed source maps, `.env`/`.git`, Supabase/Firebase misconfigs) with automatic local passive fallback. | shipbastion.com |
| `citeready_brand_visibility(brand, category, competitor?, domain?)` | Measures LLM citation readiness across Wikidata, Wikipedia, GitHub, Hacker News, and Reddit, with optional competitor head-to-head. | cite.shipbastion.com |
| `generate_security_headers(framework, reportOnly?)` | Copy-paste CSP, HSTS, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy, and COOP config for `nextjs`, `vercel`, `cloudflare`, `nginx`, `caddy`, or `express`. | offline |
| `generate_llms_txt(siteName, url, description, keyPages?)` | Generates a spec-compliant [`/llms.txt`](https://llmstxt.org) plus a `robots.txt` snippet allowing AI search crawlers. | offline |
| `check_trust_badge(domain)` | Returns the live **Verified by ShipBastion** SVG badge, trust-page URL, and Markdown/HTML embed snippets. | shipbastion.com |

---

## Prompts to Try

- *"Audit https://myapp.com for leaked JS secrets, exposed source maps, Supabase RLS issues, and missing security headers before launch."*
- *"Check SPF, DKIM, and DMARC enforcement for myapp.com so Resend/Postmark emails don't hit spam."*
- *"Verify whether myapp.com has a valid `/llms.txt` and allows OAI-SearchBot and PerplexityBot."*
- *"Generate production security headers for my Next.js app and add them to next.config."*
- *"Give me a Verified by ShipBastion badge for myapp.com for my README."*

---

## CLI Usage & Pre-Deploy Gate

The local package doubles as a CI/pre-deploy CLI (exit code `0` = pass, `1` = fail):

```bash
npx -y github:shipbastion/shipbastion-mcp scan https://myapp.com
npx -y github:shipbastion/shipbastion-mcp scan https://myapp.com --fail-under 80
npx -y github:shipbastion/shipbastion-mcp geo Supabase database Firebase
npx -y github:shipbastion/shipbastion-mcp headers nextjs > next.config.mjs
npx -y github:shipbastion/shipbastion-mcp llms-txt "Acme" https://acme.dev "Acme builds rockets" \
    --section Docs --page "API|/docs/api|REST reference" --out public/llms.txt
npx -y github:shipbastion/shipbastion-mcp badge myapp.com
```

Add `--json` to any command for machine-readable output.

### GitHub Actions CI/CD Gate

For automated PR gates and GitHub Job Summaries in 5 lines of YAML, use the official GitHub Action: **[shipbastion/shipbastion-action](https://github.com/shipbastion/shipbastion-action)**.

```yaml
- name: ShipBastion Launch Audit
  uses: shipbastion/shipbastion-action@v1
  with:
    url: https://yourapp.com
    fail-below-grade: C
```

---

## Configuration (Local Stdio / CLI)

| Env var | Default | Purpose |
|---|---|---|
| `SHIPBASTION_TIMEOUT_MS` | `45000` | Timeout for live API calls (ms) |
| `SHIPBASTION_OFFLINE` | unset | Set `true` to always run the local passive scan |
| `NO_COLOR` | unset | Disable colored CLI output |

## Ecosystem, 7 Free Tools & Benchmark

- **Full Launch Audit (Free, Zero Signup · 8 Languages: `EN · FR · ES · PT · 日本語 · 한국어 · 繁體中文 · 简体中文`):** [https://shipbastion.com](https://shipbastion.com)
- **2026 100-App Pre-Launch Security, DMARC & AI Search Benchmark (`N = 100`):** [https://shipbastion.com/benchmarks/100-indie-apps](https://shipbastion.com/benchmarks/100-indie-apps)
- **Official GitHub Action CI Gate:** [shipbastion/shipbastion-action](https://github.com/shipbastion/shipbastion-action)
- **Open-Source Pre-Launch Checklist, Cursor Rules & Hardened Templates (MIT):** [shipbastion/vibe-coded-launch-checklist](https://github.com/shipbastion/vibe-coded-launch-checklist) ([Interactive Guide](https://shipbastion.github.io/vibe-coded-launch-checklist/))
- **YouTube Walkthroughs ([@ShipBastion](https://www.youtube.com/@ShipBastion)):** [60s Demo](https://youtube.com/shorts/E04E_xEnZP0) · [Cursor/Lovable API Key & RLS Fixes](https://www.youtube.com/watch?v=_JVPpd24szI) · [3-Min DMARC/SPF/DKIM Fix](https://www.youtube.com/watch?v=6ALu1-PxCC8) · [Write `/llms.txt` & Unblock AI Crawlers](https://www.youtube.com/watch?v=R2EB_D9RQXY)

### 7 Free Zero-Signup Developer Tools
- [Supabase RLS Checker](https://shipbastion.com/tools/supabase-rls-checker) — Passive `anon` key & exposed PostgREST table audit
- [SourceMap & JS Leak Checker](https://shipbastion.com/tools/sourcemap-checker) — Detect public `.js.map` files & client bundle secrets
- [HTTP Security Headers Checker](https://shipbastion.com/tools/headers) — Grade HSTS, CSP AST, XFO, XCTO, Referrer-Policy & TLS 443
- [AI Crawler & `/llms.txt` Checker](https://shipbastion.com/tools/ai-crawler-check) — Validate `/llms.txt` (catches SPA soft-404s) & AI search bots
- [SPF 10-Lookup Flattener](https://shipbastion.com/tools/spf-flattener) — Solve RFC 7208 `PermError` limits with clean CIDR records
- [DMARC RUA XML Report Analyzer](https://shipbastion.com/tools/dmarc-analyzer) — Pass rates, failing IPs & safe `p=reject` upgrade plan
- [Email Header Analyzer](https://shipbastion.com/tools/header-analyzer) — Trace SMTP hops, SPF/DKIM/DMARC alignment & DNSBLs

## Privacy & Safety

- Zero telemetry. Network calls are strictly limited to the audited public URL/domain and ShipBastion's public API endpoints.
- Private, loopback, and link-local IP addresses are rejected (including across HTTP redirects).
- Only audit domains and URLs you own or are authorized to assess.

## Development

```bash
npm test     # node --test test/e2e.test.mjs
```

## License

MIT © ShipBastion
