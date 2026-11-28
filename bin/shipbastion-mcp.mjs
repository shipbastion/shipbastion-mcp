#!/usr/bin/env node
// shipbastion-mcp — MCP stdio server (default) + CLI (`shipbastion-mcp <command>`).

const [major] = process.versions.node.split(".").map(Number);
if (major < 18) {
  process.stderr.write(`shipbastion-mcp requires Node.js 18+ (found ${process.versions.node}).\n`);
  process.exit(1);
}

const args = process.argv.slice(2);
const first = args[0];
const SERVER_ALIASES = new Set([undefined, "mcp", "serve", "server", "--stdio", "stdio"]);

if (SERVER_ALIASES.has(first)) {
  const { runStdioServer } = await import("../src/mcp-server.mjs");
  runStdioServer();
} else {
  const { runCli } = await import("../src/cli.mjs");
  const normalized = first === "--version" || first === "-v" ? ["version"] : first === "--help" ? ["help"] : args;
  process.exitCode = await runCli(normalized);
}
