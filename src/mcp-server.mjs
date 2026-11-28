// Minimal, spec-compliant MCP server over stdio (newline-delimited JSON-RPC 2.0).
// Supports protocol revisions 2024-11-05 through 2025-11-25. Zero dependencies.
// IMPORTANT: stdout carries protocol messages only — all logging goes to stderr.

import { VERSION, UserInputError, scanUrl, brandVisibility, trustBadge } from "./api-client.mjs";
import { FRAMEWORKS, generateSecurityHeaders, generateLlmsTxt } from "./generators.mjs";
import { scanMarkdown, geoMarkdown, headersMarkdown, llmsMarkdown, badgeMarkdown } from "./format.mjs";

export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
export const SERVER_INFO = { name: "shipbastion-mcp", title: "ShipBastion", version: VERSION };

const INSTRUCTIONS =
  "ShipBastion pre-launch security & AI-search (GEO) toolkit. Use vibeshield_scan_url before deploying or launching a site, " +
  "generate_security_headers to fix missing headers, citeready_brand_visibility to measure how visible a brand is to LLMs, " +
  "generate_llms_txt to improve AI discoverability, and check_trust_badge to get a public 'Verified by ShipBastion' badge.";

const readOnlyNet = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const pureLocal = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export const TOOLS = [
  {
    name: "vibeshield_scan_url",
    title: "VibeShield pre-launch security scan",
    description:
      "Run a live ShipBastion VibeShield pre-launch security scan of a public website or AI-built app (Cursor, Lovable, Bolt, v0, Next.js, Supabase, Firebase). " +
      "Checks security headers, TLS, DNS (SPF/DMARC, subdomain takeover), leaked API keys in JS bundles, exposed source maps / .env / .git and more. " +
      "Returns a grade (A+..F), score, prioritized findings and fix links. Falls back to a local passive check if the API is rate-limited. Read-only.",
    inputSchema: {
      type: "object",
      properties: { url: { type: "string", description: "Public URL or domain to scan, e.g. https://myapp.com or myapp.vercel.app" } },
      required: ["url"],
      additionalProperties: false,
    },
    annotations: { title: "VibeShield security scan", ...readOnlyNet },
    run: async (a) => scanMarkdown(await scanUrl(a.url)),
  },
  {
    name: "citeready_brand_visibility",
    title: "CiteReady AI search / LLM citation visibility",
    description:
      "Audit how visible a brand is to AI search engines and LLMs (ChatGPT, Perplexity, Claude, Gemini) via the live CiteReady probe of the " +
      "high-authority sources LLMs cite (Wikidata, Wikipedia, GitHub, Hacker News, Reddit). Optionally compares against a competitor. " +
      "Returns a 0-100 AI citation authority score, per-source breakdown and concrete gaps to close.",
    inputSchema: {
      type: "object",
      properties: {
        brand: { type: "string", minLength: 2, description: "Brand / product name, e.g. Supabase" },
        category: { type: "string", description: "Product category or keyword, e.g. database" },
        competitor: { type: "string", description: "Optional competitor brand to compare against, e.g. Firebase" },
        domain: { type: "string", description: "Optional brand website domain (enables /llms.txt & schema.org probes)" },
      },
      required: ["brand", "category"],
      additionalProperties: false,
    },
    annotations: { title: "CiteReady AI visibility audit", ...readOnlyNet },
    run: async (a) => geoMarkdown(await brandVisibility(a)),
  },
  {
    name: "generate_security_headers",
    title: "Generate production security headers",
    description:
      "Generate copy-paste production security headers (Content-Security-Policy, HSTS, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, " +
      "Permissions-Policy, COOP) as ready-to-save config for Next.js, Vercel, Cloudflare Pages/Netlify, nginx, Caddy or Express. Offline; no network.",
    inputSchema: {
      type: "object",
      properties: {
        framework: { type: "string", enum: FRAMEWORKS, description: "Target framework / server" },
        reportOnly: { type: "boolean", description: "Emit CSP as Content-Security-Policy-Report-Only for a safe rollout (default false)" },
      },
      required: ["framework"],
      additionalProperties: false,
    },
    annotations: { title: "Generate security headers", ...pureLocal },
    run: async (a) => headersMarkdown(generateSecurityHeaders(a.framework, { reportOnly: Boolean(a.reportOnly) })),
  },
  {
    name: "generate_llms_txt",
    title: "Generate /llms.txt",
    description:
      "Generate a spec-compliant /llms.txt file (llmstxt.org) so ChatGPT, Perplexity, Claude and other AI search engines can understand and cite the site. " +
      "Also returns a robots.txt snippet allowing AI crawlers. Offline; no network.",
    inputSchema: {
      type: "object",
      properties: {
        siteName: { type: "string", description: "Site or product name (becomes the H1)" },
        url: { type: "string", description: "Site root URL, e.g. https://myapp.com" },
        description: { type: "string", description: "One-sentence summary of what the site/product does (becomes the blockquote)" },
        keyPages: {
          type: "array",
          description: "Important pages to list. Relative URLs are resolved against `url`. Use section \"Optional\" for secondary links.",
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              url: { type: "string" },
              description: { type: "string" },
              section: { type: "string", description: "H2 section name, e.g. Docs, Pricing, Optional (default: Key Pages)" },
            },
            required: ["url"],
            additionalProperties: false,
          },
        },
        details: { type: "string", description: "Optional extra paragraph of context placed after the summary" },
      },
      required: ["siteName", "url", "description"],
      additionalProperties: false,
    },
    annotations: { title: "Generate llms.txt", ...pureLocal },
    run: async (a) => llmsMarkdown(generateLlmsTxt(a)),
  },
  {
    name: "check_trust_badge",
    title: "Verified by ShipBastion trust badge",
    description:
      "Get the live 'Verified by ShipBastion' security trust badge for a domain: SVG badge URL, public trust-page URL, and copy-paste Markdown/HTML " +
      "embed snippets for a README or site footer. Fetches the live badge to report the current grade.",
    inputSchema: {
      type: "object",
      properties: { domain: { type: "string", description: "Domain, e.g. myapp.com (a URL is also accepted)" } },
      required: ["domain"],
      additionalProperties: false,
    },
    annotations: { title: "Trust badge", ...readOnlyNet },
    run: async (a) => badgeMarkdown(await trustBadge(a.domain)),
  },
];

const TOOL_MAP = new Map(TOOLS.map((t) => [t.name, t]));
const publicTool = ({ run, ...t }) => t;

// Light validation against our own schemas (required + primitive types).
function validateArgs(tool, args) {
  const s = tool.inputSchema;
  if (args === null || typeof args !== "object" || Array.isArray(args)) return "arguments must be an object";
  for (const k of s.required || []) {
    if (args[k] === undefined || args[k] === null || args[k] === "") return `missing required argument: ${k}`;
  }
  for (const [k, v] of Object.entries(args)) {
    const p = s.properties[k];
    if (!p) return `unknown argument: ${k}`;
    if (v === undefined || v === null) continue;
    const t = Array.isArray(v) ? "array" : typeof v;
    if (t !== p.type) return `argument ${k} must be of type ${p.type}`;
    if (p.enum && !p.enum.includes(v)) return `argument ${k} must be one of: ${p.enum.join(", ")}`;
  }
  return null;
}

export function createServer({ write, log = (m) => process.stderr.write(`[shipbastion-mcp] ${m}\n`) }) {
  let negotiated = SUPPORTED_PROTOCOL_VERSIONS[0];
  const inflight = new Map(); // id -> { cancelled }

  const reply = (id, result) => write({ jsonrpc: "2.0", id, result });
  const fail = (id, code, message, data) => write({ jsonrpc: "2.0", id, error: { code, message, ...(data ? { data } : {}) } });

  async function callTool(params) {
    const tool = TOOL_MAP.get(params?.name);
    if (!tool) throw Object.assign(new Error(`Unknown tool: ${params?.name}`), { rpcCode: -32602 });
    const args = params.arguments ?? {};
    const invalid = validateArgs(tool, args);
    if (invalid) return { content: [{ type: "text", text: `Invalid arguments for ${tool.name}: ${invalid}` }], isError: true };
    try {
      const text = await tool.run(args);
      return { content: [{ type: "text", text }], isError: false };
    } catch (e) {
      if (!(e instanceof UserInputError)) log(`tool ${tool.name} failed: ${e.stack || e.message}`);
      return { content: [{ type: "text", text: `${tool.name} failed: ${e.message}` }], isError: true };
    }
  }

  async function handle(msg) {
    if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
      if (msg && (msg.result !== undefined || msg.error !== undefined)) return; // response to us; ignore
      return fail(msg?.id ?? null, -32600, "Invalid Request");
    }
    const { id, method, params } = msg;
    const isNotification = id === undefined;

    if (isNotification) {
      if (method === "notifications/cancelled" && params?.requestId !== undefined) {
        const f = inflight.get(params.requestId);
        if (f) f.cancelled = true;
      }
      return; // notifications/initialized and others need no response
    }

    const flight = { cancelled: false };
    inflight.set(id, flight);
    try {
      let result;
      switch (method) {
        case "initialize": {
          const requested = params?.protocolVersion;
          negotiated = SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : SUPPORTED_PROTOCOL_VERSIONS[0];
          result = {
            protocolVersion: negotiated,
            capabilities: { tools: { listChanged: false } },
            serverInfo: SERVER_INFO,
            instructions: INSTRUCTIONS,
          };
          break;
        }
        case "ping":
          result = {};
          break;
        case "tools/list":
          result = { tools: TOOLS.map(publicTool) };
          break;
        case "tools/call":
          result = await callTool(params);
          break;
        // Not advertised, but some clients probe these unconditionally.
        case "resources/list":
          result = { resources: [] };
          break;
        case "resources/templates/list":
          result = { resourceTemplates: [] };
          break;
        case "prompts/list":
          result = { prompts: [] };
          break;
        default:
          return fail(id, -32601, `Method not found: ${method}`);
      }
      if (!flight.cancelled) reply(id, result);
    } catch (e) {
      if (!flight.cancelled) fail(id, e.rpcCode || -32603, e.rpcCode ? e.message : `Internal error: ${e.message}`);
    } finally {
      inflight.delete(id);
    }
  }

  /** Feed one raw line from the transport. Returns a promise that settles when handled. */
  function receive(line) {
    const trimmed = line.trim();
    if (!trimmed) return Promise.resolve();
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      fail(null, -32700, "Parse error");
      return Promise.resolve();
    }
    if (Array.isArray(msg)) {
      // JSON-RPC batch (2025-03-26). Responses are written individually as they complete.
      if (!msg.length) {
        fail(null, -32600, "Invalid Request");
        return Promise.resolve();
      }
      return Promise.all(msg.map(handle));
    }
    return handle(msg);
  }

  return { receive, get protocolVersion() { return negotiated; } };
}

export function runStdioServer({ stdin = process.stdin, stdout = process.stdout } = {}) {
  const write = (obj) => stdout.write(`${JSON.stringify(obj)}\n`);
  const server = createServer({ write });
  const pending = new Set();
  let buf = "";

  if (stdin.isTTY) {
    process.stderr.write(
      `shipbastion-mcp v${VERSION} — MCP server listening on stdio.\n` +
        `This mode is meant to be launched by an MCP client (Cursor, Claude Code, Claude Desktop, Windsurf).\n` +
        `For the CLI, run: npx shipbastion-mcp help\n`,
    );
  }

  stdin.setEncoding("utf8");
  stdin.on("data", (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      const p = server.receive(line).finally(() => pending.delete(p));
      pending.add(p);
    }
  });
  stdin.on("end", async () => {
    if (buf.trim()) pending.add(server.receive(buf));
    await Promise.allSettled([...pending]);
    process.exit(0);
  });
  return server;
}
