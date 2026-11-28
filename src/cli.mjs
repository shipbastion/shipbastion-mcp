// CLI mode: `shipbastion-mcp <command> ...`. Exit 0 = pass, 1 = fail/error.

import { writeFileSync } from "node:fs";
import { VERSION, LINKS, UserInputError, scanUrl, brandVisibility, trustBadge } from "./api-client.mjs";
import { FRAMEWORKS, generateSecurityHeaders, generateLlmsTxt } from "./generators.mjs";

export const CLI_COMMANDS = ["scan", "geo", "headers", "llms-txt", "badge", "help", "version"];

const useColor = process.stdout.isTTY && !process.env.NO_COLOR && !process.argv.includes("--no-color");
const paint = (code) => (s) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const c = { bold: paint(1), dim: paint(2), red: paint(31), green: paint(32), yellow: paint(33), blue: paint(34), cyan: paint(36), magenta: paint(35) };
const SEV = { critical: c.red, high: c.red, medium: c.yellow, low: c.blue, info: c.dim };
const gradeColor = (g) => (/^A/.test(g) ? c.green : /^[BC]/.test(g) ? c.yellow : c.red);

export const HELP = `shipbastion-mcp v${VERSION} — ShipBastion security & AI-search toolkit (MCP server + CLI)

Usage:
  shipbastion-mcp                         Start the MCP stdio server (for Cursor / Claude / Windsurf)
  shipbastion-mcp scan <url>              Pre-launch security scan (grade, findings, fixes)
      --fail-under <score>                Exit 1 if score < N (default: fail only on critical/high)
  shipbastion-mcp geo <brand> <category> [competitor]
                                          AI search / LLM citation visibility audit
      --domain <domain>                   Brand website (enables llms.txt/schema probes)
      --fail-under <score>                Exit 1 if visibility score < N
  shipbastion-mcp headers <framework>     Production security headers config
                                          (${FRAMEWORKS.join(" | ")})
      --report-only                       Emit CSP as Report-Only
  shipbastion-mcp llms-txt <siteName> <url> <description>
      --page "Title|url|description"      Add a key page (repeatable; section via --section before it)
      --section <name>                    Section for subsequent --page flags (default "Key Pages")
      --out <file>                        Write to a file instead of stdout
  shipbastion-mcp badge <domain>          "Verified by ShipBastion" badge + trust page
  shipbastion-mcp help | version

Global flags: --json (machine-readable output), --no-color

Examples:
  npx shipbastion-mcp scan https://myapp.com --fail-under 80
  npx shipbastion-mcp geo Supabase database Firebase
  npx shipbastion-mcp headers nextjs > next.config.mjs
  npx shipbastion-mcp llms-txt "Acme" https://acme.dev "Acme builds rockets" --page "Docs|/docs|API docs" --out public/llms.txt

${LINKS.home} · ${LINKS.cite}`;

// Tiny argv parser: positionals + --flag value / --flag / --flag=value. --page is repeatable.
const BOOL_FLAGS = new Set(["json", "no-color", "report-only", "help"]);
export function parseArgs(argv) {
  const pos = [];
  const flags = { pages: [] };
  let section = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h") { flags.help = true; continue; }
    if (!a.startsWith("--") || a === "--") { pos.push(a); continue; }
    let [k, v] = a.slice(2).split(/=(.*)/s, 2);
    if (!BOOL_FLAGS.has(k) && v === undefined) {
      v = argv[i + 1];
      if (v === undefined) throw new UserInputError(`Flag --${k} needs a value.`);
      i++;
    }
    if (k === "page") flags.pages.push(section ? { raw: v, section } : { raw: v });
    else if (k === "section") section = v;
    else flags[k] = v === undefined ? true : v;
  }
  return { pos, flags };
}

function failUnder(flags) {
  if (flags["fail-under"] === undefined) return null;
  const n = Number(flags["fail-under"]);
  if (!Number.isFinite(n) || n < 0 || n > 100) throw new UserInputError("--fail-under must be a number 0-100.");
  return n;
}

const print = (s = "") => process.stdout.write(`${s}\n`);

async function cmdScan(pos, flags) {
  if (!pos[0]) throw new UserInputError("Usage: shipbastion-mcp scan <url>");
  const threshold = failUnder(flags);
  if (!flags.json) process.stderr.write(c.dim(`Scanning ${pos[0]} …\n`));
  const r = await scanUrl(pos[0]);
  const sc = r.severityCounts;
  const failed = threshold !== null ? r.score < threshold : sc.critical + sc.high > 0;
  if (flags.json) {
    print(JSON.stringify({ ...r, pass: !failed }, null, 2));
    return failed ? 1 : 0;
  }
  print();
  print(`${c.bold("VibeShield")} ${r.hostname}  ${gradeColor(r.grade)(c.bold(`Grade ${r.grade}`))}  ${c.bold(`${r.score}/100`)}  ${c.dim(r.source === "live" ? `live · ${r.checksExecuted} checks` : "local passive fallback")}`);
  if (r.fallbackReason) print(c.yellow(`! ${r.fallbackReason} — ran a lighter local check instead.`));
  if (r.summary) print(c.dim(r.summary));
  print();
  if (r.tls) print(`  TLS      ${r.tls.ok ? c.green("✔") : c.red("✘")} ${r.tls.protocol || ""}${r.tls.daysRemaining != null ? c.dim(` · ${r.tls.daysRemaining}d left`) : ""}`);
  if (r.headers) print(`  Headers  ${r.headers.passed}/${r.headers.total}${r.headers.missing.length ? c.dim(` · missing ${r.headers.missing.join(", ")}`) : ""}`);
  if (r.emailAuth) print(`  Email    SPF ${r.emailAuth.spf ? c.green("✔") : c.red("✘")}  DMARC ${r.emailAuth.dmarc ? c.green(`✔ p=${r.emailAuth.dmarcPolicy}`) : c.red("✘")}`);
  print(`  Secrets  ${r.exposure.secretsLeaked ? c.red(`${r.exposure.secretsLeaked} leaked`) : c.green("0 leaked")}   Source maps ${r.exposure.exposedSourceMaps ? c.red(r.exposure.exposedSourceMaps) : c.green(0)}`);
  print();
  for (const f of r.findings) print(`  ${SEV[f.severity](f.severity.toUpperCase().padEnd(8))} ${f.title}${f.locked ? c.dim(" (fix locked)") : ""}`);
  if (!r.findings.length) print(c.green("  No findings 🎉"));
  print();
  print(failed
    ? c.red(c.bold(`✘ FAIL — ${threshold !== null ? `score ${r.score} < ${threshold}` : `${sc.critical} critical / ${sc.high} high finding(s)`}`))
    : c.green(c.bold(`✔ PASS${threshold !== null ? ` — score ${r.score} ≥ ${threshold}` : " — no critical/high findings"}`)));
  print();
  print(c.dim(`  Fix it all in Cursor ($9):  ${r.upgrade.proAutoFix}`));
  print(c.dim(`  24/7 monitor ($19/mo):      ${r.upgrade.monitor}`));
  print(c.dim(`  CI GitHub Action:           ${r.upgrade.githubAction}`));
  print(c.dim(`  Trust page:                 ${r.trustPageUrl}`));
  return failed ? 1 : 0;
}

async function cmdGeo(pos, flags) {
  const [brand, category, competitor] = pos;
  if (!brand || !category) throw new UserInputError("Usage: shipbastion-mcp geo <brand> <category> [competitor]");
  const threshold = failUnder(flags);
  if (!flags.json) process.stderr.write(c.dim(`Probing AI citation sources for ${brand} …\n`));
  const r = await brandVisibility({ brand, category, competitor, domain: flags.domain });
  const failed = threshold !== null && r.score < threshold;
  if (flags.json) {
    print(JSON.stringify({ ...r, pass: !failed }, null, 2));
    return failed ? 1 : 0;
  }
  print();
  print(`${c.bold("CiteReady")} ${r.brand} ${c.dim(`(${r.category})`)}  ${gradeColor(r.grade)(c.bold(`Grade ${r.grade}`))}  ${c.bold(`${r.score}/100`)}`);
  print();
  for (const [k, v] of Object.entries(r.sources)) {
    const mark = v.found == null ? c.dim("–") : v.found ? c.green("✔") : c.red("✘");
    print(`  ${mark} ${k.padEnd(18)} ${v.score ?? c.dim("n/a")}${v.note ? c.dim(`  ${v.note}`) : ""}`);
  }
  if (r.competitor) {
    print();
    print(`  vs ${c.bold(r.competitor.brand)}: ${r.competitor.score}/100 (${r.competitor.grade}) → leader ${c.bold(r.comparison.leader)} (Δ ${r.comparison.delta > 0 ? "+" : ""}${r.comparison.delta})`);
  }
  if (r.gaps.length) {
    print();
    for (const g of r.gaps) print(`  ${c.yellow(g.impact.padEnd(6))} ${g.source}\n         ${c.dim(g.action)}`);
  }
  print();
  if (threshold !== null) print(failed ? c.red(c.bold(`✘ FAIL — score ${r.score} < ${threshold}`)) : c.green(c.bold(`✔ PASS — score ${r.score} ≥ ${threshold}`)));
  print(c.dim(`  Full GEO audit: ${r.upgrade.report}`));
  return failed ? 1 : 0;
}

function cmdHeaders(pos, flags) {
  if (!pos[0]) throw new UserInputError(`Usage: shipbastion-mcp headers <${FRAMEWORKS.join("|")}>`);
  const r = generateSecurityHeaders(pos[0], { reportOnly: Boolean(flags["report-only"]) });
  if (flags.json) print(JSON.stringify(r, null, 2));
  else {
    // Code on stdout (pipe-friendly); guidance on stderr.
    process.stderr.write(c.dim(`# ${r.file}\n`));
    print(r.code);
    process.stderr.write(c.dim(`\n${r.notes.map((n) => `# ${n}`).join("\n")}\n`));
  }
  return 0;
}

function cmdLlms(pos, flags) {
  const [siteName, url, ...rest] = pos;
  const description = rest.join(" ");
  if (!siteName || !url || !description) throw new UserInputError('Usage: shipbastion-mcp llms-txt <siteName> <url> <description> [--page "Title|url|desc"]');
  const keyPages = flags.pages.map(({ raw, section }) => {
    const [title, u, desc] = raw.split("|").map((s) => s.trim());
    return u ? { title, url: u, description: desc, section } : { url: title, section };
  });
  const r = generateLlmsTxt({ siteName, url, description, keyPages });
  if (flags.json) print(JSON.stringify(r, null, 2));
  else if (flags.out) {
    writeFileSync(flags.out, r.content);
    process.stderr.write(`${c.green("✔")} Wrote ${flags.out} (${r.pageCount} page(s)). Serve it at ${r.path}\n`);
  } else print(r.content.trimEnd());
  return 0;
}

async function cmdBadge(pos, flags) {
  if (!pos[0]) throw new UserInputError("Usage: shipbastion-mcp badge <domain>");
  const r = await trustBadge(pos[0]);
  if (flags.json) {
    print(JSON.stringify(r, null, 2));
    return 0;
  }
  print(`${c.bold("Verified by ShipBastion")} ${r.domain}${r.live?.ok ? `  ${c.green("✔")} ${r.live.label}` : ""}`);
  print(`  Badge:      ${r.badgeUrl}`);
  print(`  Trust page: ${r.trustPageUrl}`);
  print();
  print(r.markdown);
  return 0;
}

export async function runCli(argv) {
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (e) {
    process.stderr.write(`${c.red("Error:")} ${e.message}\n`);
    return 1;
  }
  const { pos, flags } = parsed;
  const cmd = pos.shift();
  if (flags.help || cmd === "help" || cmd === undefined) {
    print(HELP);
    return 0;
  }
  if (cmd === "version") {
    print(VERSION);
    return 0;
  }
  const handlers = { scan: cmdScan, geo: cmdGeo, headers: cmdHeaders, "llms-txt": cmdLlms, badge: cmdBadge };
  const h = handlers[cmd];
  if (!h) {
    process.stderr.write(`${c.red("Unknown command:")} ${cmd}\n\n${HELP}\n`);
    return 1;
  }
  try {
    return await h(pos, flags);
  } catch (e) {
    if (flags.json) print(JSON.stringify({ ok: false, error: e.message }));
    process.stderr.write(`${c.red("Error:")} ${e.message}\n`);
    return 1;
  }
}
