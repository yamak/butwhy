import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join, relative, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { HttpError } from './errors.js';
import { openFolder } from './files.js';

/** Where Claude Code and Codex keep their chats. They are only ever read. */
export const historyDirs = () => ({
  claude: join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects'),
  codex: process.env.CODEX_HOME || join(homedir(), '.codex'),
});

/** The same chat always gets the same id, so it cannot be imported twice. A version 5 UUID. */
export function importId(name) {
  const url = Buffer.from('6ba7b8119dad11d180b400c04fd430c8', 'hex');
  const h = createHash('sha1').update(url).update(`butwhy-import:${name}`).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  return h.toString('hex', 0, 16).replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
}

const parse = (line) => { try { return JSON.parse(line); } catch { return null; } };
const shorten = (text) => { const line = text.trim().replace(/\s+/g, ' '); return line.length > 80 ? `${line.slice(0, 78).trimEnd()}…` : line; };

async function* lines(file) {
  for await (const line of createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity })) {
    const entry = parse(line);
    if (entry && typeof entry === 'object') yield entry;
  }
}

/** Entries from the first or last part of a file, enough to describe it in the list. */
async function peek(file, size, { end = false, bytes }) {
  const handle = await open(file);
  try {
    const length = Math.min(size, bytes);
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, end ? size - length : 0);
    return buffer.toString('utf8', 0, bytesRead).split('\n').map(parse).filter((e) => e && typeof e === 'object');
  } finally { await handle.close(); }
}

async function jsonlFiles(dir) {
  const names = await readdir(dir, { recursive: true }).catch(() => []);
  return names.filter((name) => name.endsWith('.jsonl')).map((name) => join(dir, name));
}

// ---------- Codex ----------
/** What the learner typed, without what Codex wraps around it. '' if it isn't theirs. */
function codexQuestion(text) {
  const reply = /^\s*<send_user_message_question_reply>([\s\S]*)<\/send_user_message_question_reply>\s*$/.exec(text);
  if (reply) return (parse(reply[1]) ?? []).map((r) => (typeof r.answer === 'string' ? r.answer : JSON.stringify(r.answer))).join('\n\n').trim();
  return /^\s*(<(environment_context|user_instructions|permissions|turn_aborted|skill|subagent_notification)\b|# AGENTS\.md instructions)/.test(text) ? '' : text.trim();
}
const joinText = (content) => (Array.isArray(content) ? content.map((c) => c.text ?? '').join('') : '');

/** One step of a Codex chat. `kind` says which of its three ways of recording messages it came from. */
function codexStep({ type, payload: p }) {
  if (!p) return null;
  const say = (kind, role, text, phase) => ({ kind, role, text: role === 'user' ? codexQuestion(text) : text.trim(), final: phase ? phase === 'final_answer' : undefined });
  if (type === 'event_msg' && p.type === 'item_completed') {
    if (p.item.type === 'UserMessage') return say('item', 'user', joinText(p.item.content));
    if (p.item.type === 'AgentMessage') return say('item', 'assistant', joinText(p.item.content), p.item.phase);
    if (p.item.type === 'FileChange' && p.item.status !== 'failed') {
      return { files: Object.entries(p.item.changes ?? {}).filter(([, c]) => c.type !== 'delete').map(([path, c]) => ({ path, action: c.type === 'add' ? 'create' : 'edit' })) };
    }
  }
  if (type === 'event_msg' && p.type === 'user_message') return say('event', 'user', p.message ?? '');
  if (type === 'event_msg' && p.type === 'agent_message') return say('event', 'assistant', p.message ?? '', p.phase);
  if (type === 'response_item' && p.type === 'message' && (p.role === 'user' || p.role === 'assistant')) return say('raw', p.role, joinText(p.content), p.phase);
  return null;
}

const codex = {
  async files(dir) {
    const found = await Promise.all(['sessions', 'archived_sessions'].map((name) => jsonlFiles(join(dir, name))));
    return found.flat();
  },

  async titles(dir) {
    const index = await readFile(join(dir, 'session_index.jsonl'), 'utf8').catch(() => '');
    return new Map(index.split('\n').map(parse).filter((e) => e?.thread_name).map((e) => [e.id, e.thread_name]));
  },

  async describe(file, size, titles) {
    const head = await peek(file, size, { bytes: 1 << 19 });
    const meta = head[0]?.type === 'session_meta' && head[0].payload;
    // Skips helper agents, automatic reviews and ButWhy's own sessions
    if (!meta || typeof meta.source !== 'string' || (meta.thread_source ?? 'user') !== 'user' || meta.originator === 'butwhy') return null;
    const first = head.map(codexStep).find((s) => s?.role === 'user' && s.text);
    return first && { title: titles.get(meta.id) ?? first.text, folder: meta.cwd };
  },

  async read(file) {
    const steps = [];
    let model = '';
    for await (const entry of lines(file)) {
      if (entry.type === 'turn_context') model = entry.payload?.model ?? model;
      const step = codexStep(entry);
      if (step) steps.push({ ...step, at: Date.parse(entry.timestamp), model });
    }
    // The same message can be recorded in more than one way; use the best one this file has
    const kind = ['item', 'event', 'raw'].find((k) => steps.some((s) => s.kind === k && s.role === 'user' && s.text));
    return { steps: steps.filter((s) => s.files || (s.kind === kind && s.text)), model };
  },
};

// ---------- Claude Code ----------
function claudeQuestion(entry) {
  if (entry.type !== 'user' || entry.isMeta || entry.isSidechain || entry.isCompactSummary || entry.isVisibleInTranscriptOnly) return '';
  if (entry.origin && entry.origin.kind !== 'human') return '';
  const { content } = entry.message ?? {};
  if (Array.isArray(content) && content.some((c) => c.type === 'tool_result')) return '';
  const text = (typeof content === 'string' ? content : joinText(content)).trim();
  const command = /<command-name>([^<]*)<\/command-name>/.exec(text);
  if (command) return `${command[1]} ${/<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1] ?? ''}`.trim();
  return /^(<(local-command|bash-|task-notification|system-reminder|agent-message)|\[Request interrupted)/.test(text) ? '' : text;
}

/** Leaves out what the learner went back on: only the path to the last message counts. */
function currentBranch(entries) {
  const at = new Map(entries.map((e, i) => [e.uuid, i]));
  const kept = new Set();
  let i = entries.length - 1;
  while (i >= 0 && !kept.has(i)) {
    kept.add(i);
    const next = at.get(entries[i].parentUuid ?? entries[i].logicalParentUuid);
    if (next === undefined) break; // recorded before this point without a link: keep it all
    i = next;
  }
  const from = Math.min(...kept);
  let on = true;
  return entries.filter((e, n) => {
    if (claudeQuestion(e)) on = n < from || kept.has(n);
    return on;
  });
}

const CLAUDE_EDITS = new Set(['Edit', 'Write', 'MultiEdit']);

const claude = {
  async files(dir) {
    // Deeper files belong to helper agents
    return (await jsonlFiles(dir)).filter((file) => relative(dir, file).split(sep).length === 2);
  },

  async titles() { return new Map(); },

  async describe(file, size) {
    const head = await peek(file, size, { bytes: 1 << 20 });
    const first = head.find(claudeQuestion);
    if (!first || first.entrypoint?.startsWith('sdk')) return null; // run by a program, such as ButWhy
    const all = [...head, ...await peek(file, size, { end: true, bytes: 1 << 17 })];
    const title = all.findLast((e) => e.customTitle)?.customTitle ?? all.findLast((e) => e.aiTitle)?.aiTitle;
    return { title: title ?? claudeQuestion(first), folder: first.cwd };
  },

  async read(file) {
    const entries = [];
    for await (const e of lines(file)) if (e.uuid && !e.isSidechain) entries.push(e);
    const steps = [], edits = new Map();
    for (const e of currentBranch(entries)) {
      const base = { at: Date.parse(e.timestamp) };
      const content = Array.isArray(e.message?.content) ? e.message.content : [];
      if (e.type === 'assistant' && !e.isApiErrorMessage) {
        for (const b of content) {
          if (b.type === 'text' && b.text.trim()) steps.push({ ...base, role: 'assistant', text: b.text.trim(), model: e.message.model });
          if (b.type === 'tool_use') {
            steps.push({ ...base, tool: true });
            if (CLAUDE_EDITS.has(b.name)) edits.set(b.id, b.input?.file_path);
          }
        }
      } else if (e.type === 'user') {
        const text = claudeQuestion(e);
        if (text) steps.push({ ...base, role: 'user', text });
        for (const b of content) {
          const path = b.type === 'tool_result' && !b.is_error && edits.get(b.tool_use_id);
          if (path) steps.push({ files: [{ path, action: e.toolUseResult?.type === 'create' ? 'create' : 'edit' }] });
        }
      }
    }
    return { steps, model: '' };
  },
};

const SOURCES = { claude, codex };

/** Pairs every question with its final answer. Remarks made between tool calls are left out. */
function toMessages(steps, { provider, folder, id }) {
  const turns = [];
  for (const step of steps) {
    const turn = turns.at(-1);
    if (step.role === 'user') turns.push({ question: step.text, at: step.at, all: [], final: [], files: new Map() });
    else if (!turn) continue;
    else if (step.files) {
      for (const { path, action } of step.files) {
        const name = folder && relative(folder, path);
        if (name && !name.startsWith('..') && !turn.files.has(name)) turn.files.set(name, action);
      }
    } else if (step.tool) turn.final = [];
    else {
      turn.all.push(step.text);
      if (step.final !== false) turn.final.push(step.text);
      turn.model = step.model || turn.model;
    }
  }
  return turns
    // Sent again after stopping it, or a command such as /clear
    .filter((t, i) => t.all.length || (t.question !== turns[i + 1]?.question && !t.question.startsWith('/')))
    .flatMap((t, i) => {
      const text = (t.final.length ? t.final : t.all).join('\n\n');
      return [
        { id: importId(`${id}:${i}:q`), role: 'user', text: t.question, createdAt: t.at },
        {
          id: importId(`${id}:${i}:a`), role: 'assistant', text, status: text ? 'done' : 'stopped', provider, model: '', modelName: t.model || null,
          ref: null, error: null, folder, files: [...t.files].map(([path, action]) => ({ action, path })), createdAt: t.at,
        },
      ];
    });
}

/** Chats that can be brought over, newest first. */
export async function listImports(dirs = historyDirs()) {
  const found = await Promise.all(Object.entries(SOURCES).map(async ([provider, source]) => {
    const titles = await source.titles(dirs[provider]);
    const list = [];
    for (const file of await source.files(dirs[provider])) {
      try {
        const { size, mtimeMs } = await stat(file);
        const about = size && await source.describe(file, size, titles);
        if (about) list.push({ id: importId(basename(file)), provider, title: shorten(about.title), folder: about.folder ?? null, updatedAt: mtimeMs, file });
      } catch (err) { console.error(`Skipped unreadable history ${file} (${err.message})`); }
    }
    return list;
  }));
  return found.flat().sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Builds a ButWhy chat from one of them. The original stays as it is. */
export async function readImport(id, dirs = historyDirs()) {
  const item = (await listImports(dirs)).find((i) => i.id === id);
  if (!item) throw new HttpError(404, 'not_found', 'Chat not found');
  const { provider, title } = item;
  const folder = item.folder ? await openFolder(item.folder).catch(() => null) : null;
  const { steps, model } = await SOURCES[provider].read(item.file);
  const messages = toMessages(steps, { provider, folder, id });
  if (!messages.length) throw new HttpError(422, 'empty_import', 'That chat has no messages');
  return {
    version: 1, id, title, provider, model, folder, createdAt: messages[0].createdAt, updatedAt: messages.at(-1).createdAt,
    threads: { main: { id: 'main', parent: null, anchor: null, messages } },
  };
}
