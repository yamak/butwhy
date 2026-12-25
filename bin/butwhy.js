#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { start } from '../server/index.js';

const HELP = `butwhy: ask side questions inside AI answers

Usage: butwhy [options]

  -p, --port <number>  Port to listen on (default: 6161, or $PORT)
      --data <folder>  Where chats are stored (default: ~/.butwhy, or $BUTWHY_DATA)
      --no-open        Don't open the browser
  -v, --version        Print the version
  -h, --help           Show this help

Set BUTWHY_USE_API_KEY=1 to let the CLIs use API keys from your environment.`;

const fail = (message) => { console.error(message); process.exit(1); };

let args;
try {
  ({ values: args } = parseArgs({
    options: {
      port: { type: 'string', short: 'p' }, data: { type: 'string' }, 'no-open': { type: 'boolean' },
      version: { type: 'boolean', short: 'v' }, help: { type: 'boolean', short: 'h' },
    },
  }));
} catch (err) { fail(`${err.message}\n\n${HELP}`); }

if (args.help) { console.log(HELP); process.exit(); }
if (args.version) {
  console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version);
  process.exit();
}

const port = Number(args.port ?? process.env.PORT ?? 6161);
if (!Number.isInteger(port) || port < 1 || port > 65535) fail('The port must be a number between 1 and 65535.');
const dataDir = args.data ?? process.env.BUTWHY_DATA ?? join(homedir(), '.butwhy');

function openBrowser(url) {
  if (args['no-open']) return;
  const [cmd, ...rest] = { darwin: ['open'], win32: ['cmd', '/c', 'start', ''] }[process.platform] ?? ['xdg-open'];
  const child = spawn(cmd, [...rest, url], { stdio: 'ignore', detached: true });
  child.on('error', () => {}); // no browser here: the printed address is enough
  child.unref();
}

try {
  const app = await start({ port, dataDir });
  console.log(`ButWhy is running at ${app.url}\nPress Ctrl+C to stop.`);
  openBrowser(app.url);
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, async () => { await app.close(); process.exit(0); });
  }
} catch (err) {
  if (err.code !== 'EADDRINUSE') throw err;
  const url = `http://localhost:${port}`;
  const running = await fetch(`${url}/api/app`).then((r) => r.json()).catch(() => null);
  if (running?.name !== 'butwhy') fail(`Port ${port} is in use. Try another one: butwhy --port ${port + 1}`);
  console.log(`ButWhy is already running at ${url}`);
  openBrowser(url);
}
