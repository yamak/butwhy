import { spawn, execFile } from 'node:child_process';
import { createInterface } from 'node:readline';
import { childEnv } from './env.js';
import { MissingContextError } from '../errors.js';

// Chat only: no commands, files, browser or connected apps such as Gmail and Drive
const DISABLED = [
  'shell_tool', 'unified_exec', 'apps', 'plugins', 'remote_plugin', 'tool_suggest', 'hooks', 'goals',
  'image_generation', 'view_image', 'browser_use', 'browser_use_external', 'in_app_browser', 'computer_use',
  'multi_agent', 'in_app_local_automation', 'workspace_dependencies', 'code_mode_host', 'sleep_tool',
];

/** Speaks JSON-RPC with `codex app-server` over stdio. One process serves every chat. */
export function createCodex({ cwd, systemPrompt }) {
  let server = null;

  function connect() {
    if (server) return server;
    const child = spawn('codex', [
      'app-server', '-c', 'web_search="disabled"', '-c', 'project_doc_max_bytes=0',
      ...DISABLED.flatMap((name) => ['--disable', name]),
    ], { cwd, env: childEnv(), stdio: ['pipe', 'pipe', 'pipe'] });

    const pending = new Map();
    const listeners = new Map(); // threadId -> fn(method, params)
    let nextId = 1, stderr = '';

    const send = (msg) => child.stdin.write(JSON.stringify(msg) + '\n');
    const request = (method, params) => new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      send({ id, method, params });
    });
    const die = (err) => {
      if (server === conn) server = null;
      for (const p of pending.values()) p.reject(err);
      pending.clear();
      for (const fn of listeners.values()) fn('closed', { error: err });
      listeners.clear();
    };

    child.stdin.on('error', () => {});
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
    child.on('error', die);
    child.on('close', () => die(new Error(`codex exited. ${stderr.trim()}`)));

    createInterface({ input: child.stdout }).on('line', (line) => {
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if (msg.method && msg.id !== undefined) {
        // Approval requests from the server: this app never runs tools
        send({ id: msg.id, error: { code: -32601, message: 'unsupported' } });
      } else if (msg.method) {
        listeners.get(msg.params?.threadId)?.(msg.method, msg.params);
      } else {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p?.reject(new Error(msg.error.message)); else p?.resolve(msg.result);
      }
    });

    const ready = request('initialize', {
      clientInfo: { name: 'butwhy', title: 'ButWhy', version: '0.1.0' }, capabilities: null,
    }).then(() => send({ method: 'initialized' }));
    ready.catch(() => {});

    const conn = { ready, request, listeners, child };
    server = conn;
    return conn;
  }

  return {
    id: 'codex',

    async status() {
      const login = await new Promise((resolve) => {
        execFile('codex', ['login', 'status'], { env: childEnv(), cwd, timeout: 15000 }, (err) => resolve(err));
      });
      if (login?.code === 'ENOENT') return { ready: false, reason: 'missing', models: [] };
      if (login) return { ready: false, reason: 'signed_out', models: [] };
      try {
        const conn = connect();
        await conn.ready;
        const { data } = await conn.request('model/list', {});
        const models = data.filter((m) => !m.hidden)
          .sort((a, b) => b.isDefault - a.isDefault)
          .map((m) => ({ id: m.model, label: m.displayName }));
        return { ready: true, models };
      } catch (err) {
        return { ready: false, reason: err.message, models: [] };
      }
    },

    async run({ ref, prompt, model, onDelta, signal }) {
      const conn = connect();
      await conn.ready;
      signal.throwIfAborted();
      const options = {
        cwd, model: model || null, sandbox: 'read-only', approvalPolicy: 'never', baseInstructions: systemPrompt,
      };
      let opened;
      if (ref) {
        try {
          opened = await conn.request('thread/fork', { ...options, threadId: ref.threadId, lastTurnId: ref.turnId });
        } catch (err) {
          throw new MissingContextError(err.message);
        }
      } else {
        opened = await conn.request('thread/start', options);
      }
      const threadId = opened.thread.id;

      let turnId = null, itemId = null, onAbort;
      try {
        return await new Promise((resolve, reject) => {
          onAbort = () => {
            if (turnId) conn.request('turn/interrupt', { threadId, turnId }).catch(() => {});
            reject(signal.reason);
          };
          signal.addEventListener('abort', onAbort);
          conn.listeners.set(threadId, (method, p) => {
            if (method === 'turn/started') turnId = p.turn.id;
            else if (method === 'item/agentMessage/delta') {
              if (itemId && itemId !== p.itemId) onDelta('\n\n');
              itemId = p.itemId;
              onDelta(p.delta);
            } else if (method === 'turn/completed') {
              if (p.turn.status === 'completed') resolve({ ref: { threadId, turnId: p.turn.id }, model: opened.model ?? model });
              else reject(new Error(p.turn.error?.message ?? 'Codex could not finish the answer'));
            } else if (method === 'closed') reject(p.error);
          });
          conn.request('turn/start', { threadId, input: [{ type: 'text', text: prompt, text_elements: [] }] })
            .then((r) => {
              turnId = r.turn.id;
              if (signal.aborted) conn.request('turn/interrupt', { threadId, turnId }).catch(() => {});
            }, reject);
          if (signal.aborted) onAbort();
        });
      } finally {
        signal.removeEventListener('abort', onAbort);
        conn.listeners.delete(threadId);
      }
    },

    close() { server?.child.kill(); },
  };
}
