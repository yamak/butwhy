import { spawn, execFile } from 'node:child_process';
import { createInterface } from 'node:readline';
import { childEnv } from './env.js';
import { MissingContextError } from '../errors.js';
import { codexWindows } from '../limits.js';
import { COMMAND_TOOL } from '../command.js';
import { callFileTool, FILE_TOOLS } from '../files.js';
import { PDF_TOOLS, runPdf } from '../pdf.js';

// Chat only: no commands, files, browser or connected apps such as Gmail and Drive
const DISABLED = [
  'shell_tool', 'unified_exec', 'apps', 'plugins', 'remote_plugin', 'tool_suggest', 'hooks', 'goals',
  'image_generation', 'view_image', 'browser_use', 'browser_use_external', 'in_app_browser', 'computer_use',
  'multi_agent', 'in_app_local_automation', 'workspace_dependencies', 'code_mode_host', 'sleep_tool',
];

// Codex reads files through a shell that sees the whole disk. That stays off: with a folder attached,
// the model gets the tools in files.js instead, and Codex needs this feature to call them.
const TOOL_HOST = 'code_mode_host';
// Codex tells the model that its own sandbox is read-only, which would keep it from trying these
const TOOL_NOTE = `The read-only sandbox applies to Codex's built-in tools only. Don't use apply_patch or a built-in shell.
list_files, search_files, read_file, search_pdf, read_pdf, edit_file, create_file and run_command run in the ButWhy app, outside that sandbox:
edit_file and create_file really change the learner's folder, and the learner has allowed it.`;
const DYNAMIC_TOOLS = [...FILE_TOOLS, ...PDF_TOOLS, COMMAND_TOOL].map((tool) => ({ type: 'function', ...tool }));
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']; // the ones both providers know
const callTool = (folder, name, args) => (Object.hasOwn(runPdf, name) ? runPdf[name](folder, args ?? {}) : callFileTool(folder, name, args));

/** Speaks JSON-RPC with `codex app-server` over stdio. One process serves plain chats, one those with a folder or web search. */
export function createCodex({ cwd }) {
  const servers = new Map(); // with tools? -> connection

  function connect(tools = false) {
    if (servers.has(tools)) return servers.get(tools);
    const child = spawn('codex', [
      'app-server', '-c', 'web_search="disabled"', '-c', 'project_doc_max_bytes=0',
      ...DISABLED.filter((name) => !tools || name !== TOOL_HOST).flatMap((name) => ['--disable', name]),
    ], { cwd, env: childEnv(), stdio: ['pipe', 'pipe', 'pipe'] });

    const pending = new Map();
    const listeners = new Map(); // threadId -> fn(method, params)
    const callers = new Map(); // threadId -> fn(tool, args)
    let nextId = 1, stderr = '';

    const send = (msg) => child.stdin.write(JSON.stringify(msg) + '\n');
    const request = (method, params) => new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      send({ id, method, params });
    });
    const die = (err) => {
      if (servers.get(tools) === conn) servers.delete(tools);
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
        const call = msg.method === 'item/tool/call' && callers.get(msg.params.threadId);
        if (call) call(msg.params.tool, msg.params.arguments).then((result) => send({ id: msg.id, result }));
        // Approval requests: nothing else may run
        else send({ id: msg.id, error: { code: -32601, message: 'unsupported' } });
      } else if (msg.method) {
        listeners.get(msg.params?.threadId)?.(msg.method, msg.params);
      } else {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p?.reject(new Error(msg.error.message)); else p?.resolve(msg.result);
      }
    });

    const ready = request('initialize', {
      clientInfo: { name: 'butwhy', title: 'ButWhy', version: '0.1.0' }, capabilities: tools ? { experimentalApi: true } : null,
    }).then(() => send({ method: 'initialized' }));
    ready.catch(() => {});

    const conn = { ready, request, listeners, callers, child };
    servers.set(tools, conn);
    return conn;
  }

  /** Turns off the MCP servers in the user's own Codex settings, which the tool host would make callable. */
  async function withoutServers(conn) {
    const { config } = await conn.request('config/read', { includeLayers: false });
    return Object.fromEntries(Object.keys(config.mcp_servers ?? {}).map((name) => [`mcp_servers.${name}.enabled`, false]));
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
        const [{ data }, { config }] = await Promise.all([conn.request('model/list', {}), conn.request('config/read', { includeLayers: false })]);
        const models = data.filter((m) => !m.hidden)
          .sort((a, b) => b.isDefault - a.isDefault)
          .map((m) => ({
            id: m.model, label: m.displayName, defaultEffort: config.model_reasoning_effort ?? m.defaultReasoningEffort,
            efforts: EFFORTS.filter((e) => m.supportedReasoningEfforts?.some((s) => s.reasoningEffort === e)),
          }));
        return { ready: true, models };
      } catch (err) {
        return { ready: false, reason: err.message, models: [] };
      }
    },

    async limits() {
      const conn = connect();
      await conn.ready;
      return codexWindows(await conn.request('account/rateLimits/read'));
    },

    async run({ ref, folder, web, system, prompt, model, effort, onDelta, onFile, onSearch, onCommand, onLimits, signal }) {
      // A Codex thread keeps the tools it started with
      const toolCount = folder ? DYNAMIC_TOOLS.length : 0;
      if (ref && folder && ref.tools !== toolCount) throw new MissingContextError('Started with other tools');
      const tools = !!folder || !!web;
      const conn = connect(tools);
      await conn.ready;
      signal.throwIfAborted();
      const options = {
        cwd, model: model || null, sandbox: 'read-only', approvalPolicy: 'never', baseInstructions: system,
      };
      if (tools) options.config = { ...await withoutServers(conn), web_search: web ? 'live' : 'disabled' };
      if (folder) options.developerInstructions = TOOL_NOTE;
      let opened;
      if (ref) {
        try {
          opened = await conn.request('thread/fork', { ...options, threadId: ref.threadId, lastTurnId: ref.turnId });
        } catch (err) {
          throw new MissingContextError(err.message);
        }
      } else {
        opened = await conn.request('thread/start', tools ? { ...options, environments: [], ...(folder && { dynamicTools: DYNAMIC_TOOLS }) } : options);
      }
      const threadId = opened.thread.id;

      if (folder) {
        conn.callers.set(threadId, async (tool, args) => {
          try {
            signal.throwIfAborted();
            const { result, file } = tool === COMMAND_TOOL.name
              ? { result: { type: 'text', text: await onCommand(args ?? {}) } }
              : await callTool(folder, tool, args);
            if (file) onFile(file);
            const item = result.type === 'image' ? { type: 'inputImage', imageUrl: result.url } : { type: 'inputText', text: result.text };
            return { contentItems: [item], success: true };
          } catch (err) {
            return { contentItems: [{ type: 'inputText', text: err.message }], success: false };
          }
        });
      }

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
            } else if (method === 'item/completed' && p.item.type === 'webSearch') {
              if (p.item.query) onSearch(p.item.query);
            } else if (method === 'turn/completed') {
              if (p.turn.status === 'completed') resolve({ ref: { threadId, turnId: p.turn.id, tools: toolCount }, model: opened.model ?? model });
              else reject(new Error(p.turn.error?.message ?? 'Codex could not finish the answer'));
            } else if (method === 'closed') reject(p.error);
          });
          conn.request('turn/start', { threadId, ...(effort && { effort }), input: [{ type: 'text', text: prompt, text_elements: [] }] })
            .then((r) => {
              turnId = r.turn.id;
              if (signal.aborted) conn.request('turn/interrupt', { threadId, turnId }).catch(() => {});
            }, reject);
          if (signal.aborted) onAbort();
        });
      } finally {
        signal.removeEventListener('abort', onAbort);
        conn.listeners.delete(threadId);
        conn.callers.delete(threadId);
        conn.request('account/rateLimits/read').then((r) => onLimits(codexWindows(r))).catch(() => {}); // only for show
      }
    },

    close() { for (const { child } of servers.values()) child.kill(); },
  };
}
