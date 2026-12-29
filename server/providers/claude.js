import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, execFile } from 'node:child_process';
import { createInterface } from 'node:readline';
import { childEnv } from './env.js';
import { PDF_TOOLS } from '../pdf.js';
import { MissingContextError } from '../errors.js';
import { claudeEventWindows, claudeUsageWindows } from '../limits.js';

const efforts = ['low', 'medium', 'high', 'xhigh', 'max']; // Claude Code lowers one that a model doesn't have
const defaultEffort = 'medium'; // what Claude Code uses for the current models behind these names
const MODELS = [
  { id: '', label: null, efforts, defaultEffort },
  { id: 'opus', label: 'Claude Opus', efforts, defaultEffort },
  { id: 'sonnet', label: 'Claude Sonnet', efforts, defaultEffort },
  { id: 'haiku', label: 'Claude Haiku', efforts, defaultEffort },
];

// Not Claude's own shell: commands go through ButWhy. Claude Code itself keeps these inside the folder, links included
const FOLDER_TOOLS = ['Read', 'Glob', 'Grep', 'Edit', 'Write'];
const PDF_NAMES = PDF_TOOLS.map(({ name }) => `mcp__butwhy__${name}`);
const ACTIONS = { Read: 'read', Edit: 'edit', Write: 'edit', ...Object.fromEntries(PDF_NAMES.map((name) => [name, 'read'])) };
const pathOf = (folder, { file_path: full, path }) => (full ? relative(folder, full) : path && relative(folder, resolve(folder, path)));

/** A private socket on which tools-mcp.js hands over commands. */
async function commandSocket(onCommand) {
  const dir = await mkdtemp(join(tmpdir(), 'butwhy-')); // only this user can open it
  const path = join(dir, 's');
  const server = createServer({ allowHalfOpen: true }, (conn) => {
    conn.on('error', () => {});
    createInterface({ input: conn }).once('line', async (line) => {
      const text = await Promise.resolve().then(() => onCommand(JSON.parse(line))).catch((err) => err.message);
      conn.end(JSON.stringify({ text }));
    }).on('error', () => {});
  });
  await new Promise((done, fail) => { server.once('error', fail); server.listen(path, done); });
  return { path, async close() { server.close(); await rm(dir, { recursive: true, force: true }); } };
}

function toolArgs(folder, web, socket) {
  const args = ['--tools', [...(folder ? FOLDER_TOOLS : []), ...(web ? ['WebSearch'] : [])].join(',')];
  const allowed = [...(folder ? PDF_NAMES : []), ...(socket ? ['mcp__butwhy__run_command'] : []), ...(web ? ['WebSearch'] : [])];
  if (allowed.length) args.push('--allowedTools', allowed.join(','));
  if (folder) {
    const butwhy = { command: process.execPath, args: [fileURLToPath(new URL('../tools-mcp.js', import.meta.url)), folder, ...(socket ? [socket] : [])], alwaysLoad: true };
    args.push('--permission-mode', 'acceptEdits', '--mcp-config', JSON.stringify({ mcpServers: { butwhy } }));
  }
  return args;
}

export function createClaude({ cwd }) {
  return {
    id: 'claude',

    status() {
      return new Promise((resolve) => {
        execFile('claude', ['auth', 'status'], { env: childEnv(), cwd, timeout: 15000 }, (err, stdout) => {
          if (err?.code === 'ENOENT') return resolve({ ready: false, reason: 'missing', models: [] });
          let ready = false;
          try { ready = JSON.parse(stdout).loggedIn === true; } catch { /* treat as signed out */ }
          resolve(ready
            ? { ready, models: MODELS }
            : { ready, reason: 'signed_out', models: [] });
        });
      });
    },

    limits() {
      return new Promise((resolve, reject) => {
        const child = execFile('claude', ['-p', '/usage', '--no-session-persistence', '--tools', '', '--strict-mcp-config', '--setting-sources', ''],
          { env: childEnv(), cwd, timeout: 20000 }, (err, stdout) => (err ? reject(err) : resolve(claudeUsageWindows(stdout))));
        child.stdin?.end();
      });
    },

    /**
     * Every turn runs in a copy of the previous session (--fork-session). Each answer therefore
     * keeps its own unchanging session, and a side question can branch off at any point.
     */
    async run({ ref, folder, web, terminal, system, prompt, model, effort, onDelta, onFile, onSearch, onCommand, onLimits, signal }) {
      const socket = terminal ? await commandSocket(onCommand) : null;
      const args = [
        '-p', '--output-format', 'stream-json', '--include-partial-messages', '--verbose',
        ...toolArgs(folder, web, socket?.path), '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands',
        '--system-prompt', system,
      ];
      if (model) args.push('--model', model);
      if (effort) args.push('--effort', effort);
      if (ref) args.push('--resume', ref.sessionId, '--fork-session');

      return new Promise((resolve, reject) => {
        const child = spawn('claude', args, { cwd: folder ?? cwd, env: { ...childEnv(), MCP_TOOL_TIMEOUT: '86400000' }, signal, stdio: ['pipe', 'pipe', 'pipe'] });
        let stderr = '', result = null, usedModel = model, blocks = 0, last = '';
        const calls = new Map(); // tool use id -> { action, path }
        child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
        child.stdin.on('error', () => {});
        // Keep a leading "/" from being read as a command
        child.stdin.end(prompt.startsWith('/') ? `Question: ${prompt}` : prompt);

        const lines = createInterface({ input: child.stdout });
        lines.on('line', (line) => {
          let msg;
          try { msg = JSON.parse(line); } catch { return; }
          if (msg.type === 'system' && msg.subtype === 'init') usedModel = msg.model;
          else if (msg.type === 'rate_limit_event') onLimits(claudeEventWindows(msg.rate_limit_info));
          else if (msg.type === 'result') result = msg;
          else if (msg.type === 'assistant') {
            for (const b of msg.message.content) {
              if (b.type !== 'tool_use') continue;
              if (b.name === 'WebSearch' && b.input.query) onSearch(b.input.query);
              const path = ACTIONS[b.name] && pathOf(folder, b.input);
              if (path) calls.set(b.id, { action: ACTIONS[b.name], path });
            }
          } else if (msg.type === 'user' && Array.isArray(msg.message.content)) {
            for (const b of msg.message.content) {
              const call = b.type === 'tool_result' && !b.is_error && calls.get(b.tool_use_id);
              if (call) onFile(msg.tool_use_result?.type === 'create' ? { ...call, action: 'create' } : call);
            }
          } else if (msg.type === 'stream_event') {
            const ev = msg.event;
            if (ev.type === 'content_block_start' && ev.content_block.type === 'text' && blocks++ && !last.endsWith('\n')) onDelta('\n\n');
            if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') { last = ev.delta.text; onDelta(last); }
          }
        });

        child.on('error', reject);
        child.on('close', (code) => {
          if (result && !result.is_error) return resolve({ ref: { sessionId: result.session_id }, model: usedModel });
          const detail = [result?.result, ...(result?.errors ?? []), stderr.trim()].filter(Boolean).join('\n')
            || `claude exited with code ${code}`;
          reject(/no conversation found/i.test(detail) ? new MissingContextError(detail) : new Error(detail));
        });
      }).finally(() => socket?.close());
    },

    close() {},
  };
}
