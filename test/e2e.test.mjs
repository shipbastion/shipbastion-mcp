// End-to-end tests: spawns bin/shipbastion-mcp.mjs over real stdio JSON-RPC and
// exercises every tool (including LIVE calls to shipbastion.com / cite.shipbastion.com)
// plus the CLI. Run: node --test test/e2e.test.mjs

import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const BIN = fileURLToPath(new URL("../bin/shipbastion-mcp.mjs", import.meta.url));
const LIVE_TIMEOUT = 150_000;
const EXPECTED_TOOLS = [
  "vibeshield_scan_url",
  "citeready_brand_visibility",
  "generate_security_headers",
  "generate_llms_txt",
  "check_trust_badge",
];

// ── Minimal MCP stdio client ─────────────────────────────────────────────────
class McpClient {
  constructor(env = {}) {
    this.proc = spawn(process.execPath, [BIN], { env: { ...process.env, NO_COLOR: "1", ...env }, stdio: ["pipe", "pipe", "pipe"] });
    this.nextId = 1;
    this.waiters = new Map();
    this.unsolicited = [];
    this.nonJsonLines = [];
    this.stderr = "";
    let buf = "";
    this.proc.stdout.setEncoding("utf8");
    this.proc.stdout.on("data", (d) => {
      buf += d;
      let nl;
      while ((nl = buf.indexOf("\n")) !== -1) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          this.nonJsonLines.push(line);
          continue;
        }
        const w = this.waiters.get(msg.id);
        if (w) {
          this.waiters.delete(msg.id);
          w(msg);
        } else this.unsolicited.push(msg);
      }
    });
    this.proc.stderr.on("data", (d) => (this.stderr += d));
  }
  sendRaw(text) {
    this.proc.stdin.write(`${text}\n`);
  }
  notify(method, params) {
    this.sendRaw(JSON.stringify({ jsonrpc: "2.0", method, ...(params ? { params } : {}) }));
  }
  waitFor(id, timeoutMs = LIVE_TIMEOUT) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`timeout waiting for id ${id}; stderr: ${this.stderr}`)), timeoutMs);
      this.waiters.set(id, (m) => {
        clearTimeout(t);
        resolve(m);
      });
    });
  }
  request(method, params) {
    const id = this.nextId++;
    const p = this.waitFor(id);
    this.sendRaw(JSON.stringify({ jsonrpc: "2.0", id, method, ...(params !== undefined ? { params } : {}) }));
    return p;
  }
  async callTool(name, args) {
    const res = await this.request("tools/call", { name, arguments: args });
    assert.ok(res.result, `tools/call ${name} returned JSON-RPC error: ${JSON.stringify(res.error)}`);
    assert.ok(Array.isArray(res.result.content) && res.result.content[0].type === "text");
    return { text: res.result.content.map((c) => c.text).join("\n"), isError: res.result.isError };
  }
  async initialize(protocolVersion = "2025-03-26") {
    const res = await this.request("initialize", {
      protocolVersion,
      capabilities: {},
      clientInfo: { name: "e2e-test", version: "0.0.0" },
    });
    this.notify("notifications/initialized");
    return res;
  }
  close() {
    return new Promise((resolve) => {
      this.proc.once("exit", (code) => resolve(code));
      this.proc.stdin.end();
    });
  }
}

function runCli(args, env = {}) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [BIN, ...args], { env: { ...process.env, NO_COLOR: "1", ...env } });
    let stdout = "";
    let stderr = "";
    p.stdout.on("data", (d) => (stdout += d));
    p.stderr.on("data", (d) => (stderr += d));
    p.on("exit", (code) => resolve({ code, stdout, stderr }));
  });
}

// Structural JSON-Schema sanity check for MCP tool inputSchemas.
const JSON_TYPES = new Set(["string", "number", "integer", "boolean", "object", "array", "null"]);
function assertValidSchema(schema, path) {
  assert.ok(schema && typeof schema === "object", `${path}: schema must be an object`);
  assert.ok(JSON_TYPES.has(schema.type), `${path}: invalid type ${schema.type}`);
  if (schema.type === "object") {
    assert.equal(typeof schema.properties, "object", `${path}: object schema needs properties`);
    for (const r of schema.required || []) assert.ok(r in schema.properties, `${path}: required "${r}" not in properties`);
    for (const [k, v] of Object.entries(schema.properties)) {
      assertValidSchema(v, `${path}.${k}`);
      if (path.split(".").length === 1) assert.ok(v.description, `${path}.${k}: top-level params need a description`);
    }
  }
  if (schema.type === "array") assertValidSchema(schema.items, `${path}[]`);
  if (schema.enum) assert.ok(Array.isArray(schema.enum) && schema.enum.length > 0, `${path}: enum must be a non-empty array`);
}

// ── MCP protocol ─────────────────────────────────────────────────────────────
describe("MCP stdio server", () => {
  let client;
  before(() => {
    client = new McpClient();
  });
  after(async () => {
    const code = await client.close();
    assert.equal(code, 0, "server should exit 0 when stdin closes");
    assert.deepEqual(client.nonJsonLines, [], "stdout must contain only JSON-RPC messages");
  });

  test("initialize negotiates 2025-03-26 and advertises tools", async () => {
    const res = await client.initialize("2025-03-26");
    assert.equal(res.jsonrpc, "2.0");
    assert.equal(res.result.protocolVersion, "2025-03-26");
    assert.equal(res.result.serverInfo.name, "shipbastion-mcp");
    assert.match(res.result.serverInfo.version, /^\d+\.\d+\.\d+$/);
    assert.ok(res.result.capabilities.tools, "tools capability advertised");
    assert.equal(typeof res.result.instructions, "string");
  });

  test("ping returns empty result; notifications get no response", async () => {
    const before = client.unsolicited.length;
    const res = await client.request("ping");
    assert.deepEqual(res.result, {});
    assert.equal(client.unsolicited.length, before, "notifications/initialized must not produce a response");
  });

  test("tools/list returns exactly the 5 tools with valid JSON Schemas", async () => {
    const res = await client.request("tools/list", {});
    const tools = res.result.tools;
    assert.deepEqual(tools.map((t) => t.name).sort(), [...EXPECTED_TOOLS].sort());
    for (const t of tools) {
      assert.ok(t.description.length > 40, `${t.name}: description too short`);
      assert.equal(t.inputSchema.type, "object");
      assertValidSchema(t.inputSchema, t.name);
      assert.ok(t.annotations && typeof t.annotations.readOnlyHint === "boolean", `${t.name}: annotations`);
      assert.equal("run" in t, false, "internal handler must not leak");
    }
    const scan = tools.find((t) => t.name === "vibeshield_scan_url");
    assert.deepEqual(scan.inputSchema.required, ["url"]);
    const headers = tools.find((t) => t.name === "generate_security_headers");
    assert.deepEqual(headers.inputSchema.properties.framework.enum, ["nextjs", "vercel", "cloudflare", "nginx", "caddy", "express"]);
  });

  test("tools/call vibeshield_scan_url — LIVE shipbastion.com scan", { timeout: LIVE_TIMEOUT }, async () => {
    const { text, isError } = await client.callTool("vibeshield_scan_url", { url: "https://example.com" });
    assert.equal(isError, false, text);
    assert.match(text, /VibeShield scan: example\.com — Grade [A-F][+]? \(\d+\/100\)/);
    assert.match(text, /Live scan by \*\*ShipBastion VibeShield/);
    assert.match(text, /Security headers:\*\* \d+\/\d+/);
    assert.match(text, /Email auth \(example\.com\)/);
    assert.ok(text.includes("https://shipbastion.com/checkout/vibeshield-pro?domain=example.com"), "Pro CTA present");
    assert.ok(text.includes("https://shipbastion.com/checkout/vibeshield-monitor?domain=example.com"), "Monitor CTA present");
    assert.ok(text.includes("https://github.com/zColdWater/vibeshield-action"), "GitHub Action CTA present");
  });

  test("tools/call citeready_brand_visibility — LIVE cite.shipbastion.com with competitor", { timeout: LIVE_TIMEOUT }, async () => {
    const { text, isError } = await client.callTool("citeready_brand_visibility", { brand: "Stripe", category: "payments", competitor: "Adyen" });
    assert.equal(isError, false, text);
    assert.match(text, /CiteReady AI visibility: Stripe \(payments\) — \d+\/100 · Grade [A-F][+]?/);
    assert.match(text, /\| wikidata \|/);
    assert.match(text, /### vs Adyen: \d+\/100/);
    assert.match(text, /leader: \*\*/);
  });

  test("tools/call generate_security_headers — all 6 frameworks", async () => {
    const expectations = {
      nextjs: /async headers\(\)/,
      vercel: /"headers": \[/,
      cloudflare: /^\/\*$/m,
      nginx: /add_header Strict-Transport-Security "max-age=63072000; includeSubDomains; preload" always;/,
      caddy: /^header \{$/m,
      express: /res\.setHeader\(k, v\)/,
    };
    for (const [fw, re] of Object.entries(expectations)) {
      const { text, isError } = await client.callTool("generate_security_headers", { framework: fw });
      assert.equal(isError, false, `${fw}: ${text}`);
      for (const h of ["Content-Security-Policy", "Strict-Transport-Security", "X-Frame-Options", "Permissions-Policy", "X-Content-Type-Options"]) {
        assert.ok(text.includes(h), `${fw} output missing ${h}`);
      }
      assert.match(text, re, `${fw} renderer format`);
    }
    // vercel.json snippet must be valid JSON
    const { text } = await client.callTool("generate_security_headers", { framework: "vercel" });
    const json = text.match(/```json\n([\s\S]+?)\n```/)[1];
    assert.equal(JSON.parse(json).headers[0].headers.length, 7);
    const ro = await client.callTool("generate_security_headers", { framework: "nginx", reportOnly: true });
    assert.match(ro.text, /Content-Security-Policy-Report-Only/);
  });

  test("tools/call generate_llms_txt — llmstxt.org structure", async () => {
    const { text, isError } = await client.callTool("generate_llms_txt", {
      siteName: "Acme Rockets",
      url: "https://acme.dev",
      description: "Acme builds reusable rockets for indie hackers.",
      keyPages: [
        { title: "Changelog", url: "/changelog", section: "Optional" },
        { title: "Docs", url: "/docs", description: "Full API reference", section: "Docs" },
        { title: "Pricing [new]", url: "https://acme.dev/pricing" },
      ],
    });
    assert.equal(isError, false, text);
    const body = text.match(/```markdown\n([\s\S]+?)\n```/)[1];
    const lines = body.split("\n");
    assert.equal(lines[0], "# Acme Rockets", "H1 first");
    assert.equal(lines[2], "> Acme builds reusable rockets for indie hackers.", "blockquote summary");
    assert.ok(body.includes("- [Docs](https://acme.dev/docs): Full API reference"), "relative URL resolved + description");
    assert.ok(body.includes("- [Pricing \\[new\\]](https://acme.dev/pricing)"), "brackets escaped");
    const h2 = lines.filter((l) => l.startsWith("## "));
    assert.equal(h2[h2.length - 1], "## Optional", "Optional section last");
    assert.match(text, /User-agent: GPTBot\nAllow: \//);
    assert.ok(text.includes("https://acme.dev/llms.txt"));
  });

  test("tools/call check_trust_badge — LIVE badge SVG", { timeout: LIVE_TIMEOUT }, async () => {
    const { text, isError } = await client.callTool("check_trust_badge", { domain: "https://www.shipbastion.com/pricing" });
    assert.equal(isError, false, text);
    assert.ok(text.includes("[![Verified by ShipBastion](https://shipbastion.com/badge/trust/shipbastion.com.svg)](https://shipbastion.com/trust/shipbastion.com)"));
    assert.match(text, /Live badge: ✅ Verified by ShipBastion · shipbastion\.com · Grade [A-F][+]? \(\d+\/100\)/);
  });

  test("tool errors: private URL, bad args, unknown framework are isError results", async () => {
    const priv = await client.callTool("vibeshield_scan_url", { url: "http://192.168.1.1" });
    assert.equal(priv.isError, true);
    assert.match(priv.text, /Private, localhost/);
    const missing = await client.callTool("citeready_brand_visibility", { brand: "Stripe" });
    assert.equal(missing.isError, true);
    assert.match(missing.text, /missing required argument: category/);
    const badEnum = await client.callTool("generate_security_headers", { framework: "apache" });
    assert.equal(badEnum.isError, true);
    const extra = await client.callTool("check_trust_badge", { domain: "a.com", evil: 1 });
    assert.equal(extra.isError, true);
  });

  test("JSON-RPC errors: unknown tool, unknown method, parse error, batch", async () => {
    const unknownTool = await client.request("tools/call", { name: "nope", arguments: {} });
    assert.equal(unknownTool.error.code, -32602);
    const unknownMethod = await client.request("does/not/exist", {});
    assert.equal(unknownMethod.error.code, -32601);

    const parseWait = new Promise((resolve) => {
      const start = client.unsolicited.length;
      const iv = setInterval(() => {
        const hit = client.unsolicited.slice(start).find((m) => m.error?.code === -32700);
        if (hit) {
          clearInterval(iv);
          resolve(hit);
        }
      }, 20);
    });
    client.sendRaw("{not json");
    assert.equal((await parseWait).id, null);

    const a = client.waitFor(9001);
    const b = client.waitFor(9002);
    client.sendRaw(JSON.stringify([
      { jsonrpc: "2.0", id: 9001, method: "ping" },
      { jsonrpc: "2.0", id: 9002, method: "tools/list" },
      { jsonrpc: "2.0", method: "notifications/initialized" },
    ]));
    assert.deepEqual((await a).result, {});
    assert.equal((await b).result.tools.length, 5);
  });
});

describe("MCP protocol version negotiation", () => {
  for (const [requested, expected] of [["2024-11-05", "2024-11-05"], ["2025-06-18", "2025-06-18"], ["1999-01-01", "2025-11-25"]]) {
    test(`client ${requested} → server ${expected}`, async () => {
      const c = new McpClient();
      const res = await c.initialize(requested);
      assert.equal(res.result.protocolVersion, expected);
      assert.equal((await c.close()), 0);
    });
  }
});

describe("Rate-limit fallback (mock API returns 429)", () => {
  let mock;
  let base;
  before(async () => {
    mock = createServer((req, res) => {
      res.writeHead(429, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: "Too many requests" }));
    });
    await new Promise((r) => mock.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${mock.address().port}`;
  });
  after(() => new Promise((r) => mock.close(r)));

  test("vibeshield_scan_url falls back to local passive check", { timeout: LIVE_TIMEOUT }, async () => {
    const c = new McpClient({ SHIPBASTION_API_BASE: base });
    await c.initialize();
    const { text, isError } = await c.callTool("vibeshield_scan_url", { url: "example.com" });
    assert.equal(isError, false, text);
    assert.match(text, /Local passive fallback\*\*: ShipBastion API rate limit reached \(HTTP 429\)/);
    assert.match(text, /Grade [A-F][+]? \(\d+\/100\)/);
    assert.match(text, /Security headers:\*\* \d+\/7/);
    assert.ok(text.includes("checkout/vibeshield-pro"), "CTA still present in fallback");
    await c.close();
  });
});

// ── Repo hygiene: zero local paths, zero secrets ─────────────────────────────
describe("Repo hygiene", () => {
  test("HYGIENE_HITS=0 — no local paths, emails or key-shaped secrets in any file", async () => {
    const { readdirSync, statSync } = await import("node:fs");
    const root = fileURLToPath(new URL("..", import.meta.url));
    // Only BRIEF.md is skipped: it is a gitignored, user-provided internal brief.
    const SKIP = new Set(["node_modules", ".git", "BRIEF.md"]);
    const files = [];
    const walk = (d) => {
      for (const name of readdirSync(d)) {
        if (SKIP.has(name)) continue;
        const p = join(d, name);
        statSync(p).isDirectory() ? walk(p) : files.push(p);
      }
    };
    walk(root);
    // Patterns assembled from fragments so this file never matches itself.
    const RULES = [
      ["macOS home path", new RegExp("/" + "Users/[A-Za-z0-9._-]+/")],
      ["Linux home path", new RegExp("/" + "home/[A-Za-z0-9._-]+/")],
      ["Windows home path", new RegExp("[A-Z]:\\\\" + "Users\\\\", "i")],
      ["email address", new RegExp("[A-Za-z0-9._%+-]+" + "@" + "(?!example\\.)[A-Za-z0-9-]+\\.[A-Za-z]{2,}")],
      ["Stripe key", new RegExp("[sr]k_" + "(live|test)_[0-9a-zA-Z]{16,}")],
      ["AWS key", new RegExp("\\b(AKIA|ASIA)" + "[0-9A-Z]{16}\\b")],
      ["OpenAI/Anthropic key", new RegExp("\\bsk-" + "(proj-|ant-)?[A-Za-z0-9_-]{32,}")],
      ["GitHub token", new RegExp("\\bgh[pousr]_" + "[A-Za-z0-9]{30,}")],
      ["Slack token", new RegExp("\\bxox" + "[baprs]-[A-Za-z0-9-]{10,}")],
      ["private key", new RegExp("-----BEGIN [A-Z ]*" + "PRIVATE KEY-----")],
      ["JWT", new RegExp("\\beyJ[A-Za-z0-9_-]{15,}\\." + "eyJ[A-Za-z0-9_-]{15,}\\.")],
      ["npm token", new RegExp("\\bnpm_" + "[A-Za-z0-9]{36}\\b")],
      ["hardcoded secret assignment", new RegExp("(secret|password|api[_-]?key|token)\\s*[:=]\\s*[\"'][^\"'\\s$]{12,}[\"']", "i")],
    ];
    const hits = [];
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      for (const [label, re] of RULES) {
        const m = text.match(re);
        if (m) hits.push(`${f.slice(root.length)}: ${label}: ${m[0].slice(0, 12)}…`);
      }
    }
    console.log(`# HYGIENE_FILES=${files.length} HYGIENE_HITS=${hits.length}`);
    assert.deepEqual(hits, [], `HYGIENE_HITS=${hits.length}`);
    assert.ok(files.length >= 10, "scanned the whole repo");
  });
});

// ── CLI ──────────────────────────────────────────────────────────────────────
describe("CLI", () => {
  let dir;
  before(() => {
    dir = mkdtempSync(join(tmpdir(), "sbmcp-"));
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  test("version / help / unknown command", async () => {
    const v = await runCli(["--version"]);
    assert.equal(v.code, 0);
    assert.equal(v.stdout.trim(), JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version);
    const h = await runCli(["help"]);
    assert.equal(h.code, 0);
    assert.match(h.stdout, /shipbastion-mcp scan <url>/);
    const u = await runCli(["frobnicate"]);
    assert.equal(u.code, 1);
    assert.match(u.stderr, /Unknown command/);
  });

  test("headers <framework> prints pipe-friendly config; bad framework exits 1", async () => {
    const ok = await runCli(["headers", "nextjs"]);
    assert.equal(ok.code, 0);
    assert.match(ok.stdout, /^\/\*\* @type/);
    assert.match(ok.stdout, /export default nextConfig;\s*$/);
    const bad = await runCli(["headers", "apache"]);
    assert.equal(bad.code, 1);
    assert.match(bad.stderr, /Unknown framework/);
  });

  test("llms-txt writes a file with --page and --section", async () => {
    const out = join(dir, "llms.txt");
    const r = await runCli(["llms-txt", "Acme", "https://acme.dev", "Acme builds rockets", "--section", "Docs", "--page", "API|/api|REST API", "--out", out]);
    assert.equal(r.code, 0, r.stderr);
    const txt = readFileSync(out, "utf8");
    assert.equal(txt, "# Acme\n\n> Acme builds rockets\n\n## Docs\n\n- [API](https://acme.dev/api): REST API\n");
    const missing = await runCli(["llms-txt", "Acme"]);
    assert.equal(missing.code, 1);
  });

  test("scan <url> --json — LIVE, exit 0 on pass", { timeout: LIVE_TIMEOUT }, async () => {
    const r = await runCli(["scan", "https://example.com", "--json"]);
    assert.equal(r.code, 0, r.stderr);
    const j = JSON.parse(r.stdout);
    assert.equal(j.source, "live");
    assert.equal(j.pass, true);
    assert.ok(Number.isInteger(j.score));
    assert.match(j.grade, /^[A-F][+]?$/);
  });

  test("scan --fail-under 100 exits 1 (pre-deploy gate); private URL exits 1", { timeout: LIVE_TIMEOUT }, async () => {
    const r = await runCli(["scan", "example.com", "--fail-under", "100"]);
    assert.equal(r.code, 1);
    assert.match(r.stdout, /✘ FAIL — score \d+ < 100/);
    const p = await runCli(["scan", "http://localhost:3000"]);
    assert.equal(p.code, 1);
    assert.match(p.stderr, /Private, localhost/);
  });

  test("geo <brand> <category> [competitor] — LIVE", { timeout: LIVE_TIMEOUT }, async () => {
    const r = await runCli(["geo", "Stripe", "payments", "Adyen"]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /CiteReady Stripe \(payments\)\s+Grade [A-F][+]?\s+\d+\/100/);
    assert.match(r.stdout, /vs Adyen: \d+\/100/);
    const j = await runCli(["geo", "Zqxvbnmplk Widgetcorp", "widgets", "--json", "--fail-under", "60"]);
    assert.equal(j.code, 1, "unknown brand must fail a 60-point visibility gate");
    const parsed = JSON.parse(j.stdout);
    assert.equal(parsed.pass, false);
    assert.ok(parsed.score < 60);
    const bad = await runCli(["geo", "Stripe", "payments", "--fail-under", "101"]);
    assert.equal(bad.code, 1);
    assert.match(bad.stderr, /--fail-under must be a number 0-100/);
  });

  test("badge <domain> --json — LIVE", { timeout: LIVE_TIMEOUT }, async () => {
    const r = await runCli(["badge", "shipbastion.com", "--json"]);
    assert.equal(r.code, 0, r.stderr);
    const j = JSON.parse(r.stdout);
    assert.equal(j.badgeUrl, "https://shipbastion.com/badge/trust/shipbastion.com.svg");
    assert.equal(j.trustPageUrl, "https://shipbastion.com/trust/shipbastion.com");
    assert.equal(j.live.ok, true);
  });
});
