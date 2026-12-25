import { spawn, execFile } from 'node:child_process';
import { createInterface } from 'node:readline';
import { childEnv } from './env.js';
import { MissingContextError } from '../errors.js';

const MODELS = [
  { id: '', label: null },
  { id: 'opus', label: 'Claude Opus' },
  { id: 'sonnet', label: 'Claude Sonnet' },
  { id: 'haiku', label: 'Claude Haiku' },
];

export function createClaude({ cwd, systemPrompt }) {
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

    /**
     * Every turn runs in a copy of the previous session (--fork-session). Each answer therefore
     * keeps its own unchanging session, and a side question can branch off at any point.
     */
    run({ ref, prompt, model, onDelta, signal }) {
      const args = [
        '-p', '--output-format', 'stream-json', '--include-partial-messages', '--verbose',
        '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands',
        '--system-prompt', systemPrompt,
      ];
      if (model) args.push('--model', model);
      if (ref) args.push('--resume', ref.sessionId, '--fork-session');

      return new Promise((resolve, reject) => {
        const child = spawn('claude', args, { cwd, env: childEnv(), signal, stdio: ['pipe', 'pipe', 'pipe'] });
        let stderr = '', result = null, usedModel = model, blocks = 0, last = '';
        child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
        child.stdin.on('error', () => {});
        // Keep a leading "/" from being read as a command
        child.stdin.end(prompt.startsWith('/') ? `Question: ${prompt}` : prompt);

        const lines = createInterface({ input: child.stdout });
        lines.on('line', (line) => {
          let msg;
          try { msg = JSON.parse(line); } catch { return; }
          if (msg.type === 'system' && msg.subtype === 'init') usedModel = msg.model;
          else if (msg.type === 'result') result = msg;
          else if (msg.type === 'stream_event') {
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
      });
    },

    close() {},
  };
}
