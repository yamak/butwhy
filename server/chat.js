import { randomUUID } from 'node:crypto';
import { HttpError, MissingContextError } from './errors.js';
import { runCommand } from './command.js';
import { folderGuide, openFolder, readImage } from './files.js';
import { listImports, readImport } from './imports.js';
import { planSources, readPlan, writePlan } from './plan.js';
import { applyReport, editSteps, hideBlocks, progressNote } from './progress.js';
import { askText, outlineRequest, systemPrompt, withTranscript } from './prompts.js';

const titleFrom = (text) => {
  const line = text.trim().replace(/\s+/g, ' ');
  return line.length > 60 ? `${line.slice(0, 58).trimEnd()}…` : line;
};

export class Chat {
  #runs = new Map(); // messageId -> AbortController
  #approvals = new Map(); // commandId -> fn(allowed)
  #pending = new Set(); // runs that may still have to save their answer

  constructor({ store, providers, emit, onLimits = () => {} }) {
    this.store = store;
    this.providers = providers;
    this.emit = emit;
    this.onLimits = onLimits;
  }

  session(id) {
    const session = this.store.get(id);
    if (!session) throw new HttpError(404, 'not_found', 'Chat not found');
    return session;
  }

  /** The chat as the page opens it, with the steps as they are in the folder now. */
  open(id) {
    const session = this.session(id);
    this.#readPlan(session);
    return session;
  }

  #readPlan(session) { if (session.progress?.on && !session.progress.working) readPlan(session.folder, session.progress); }

  #writePlan(session) {
    try { writePlan(session.folder, session.progress); } catch (err) { console.error('Could not save the steps in the folder:', err.message); }
  }

  thread(session, id) {
    const thread = Object.hasOwn(session.threads, id) && session.threads[id];
    if (!thread) throw new HttpError(404, 'not_found', 'Side question not found');
    return thread;
  }

  async start(input) {
    const ask = this.#validAsk(input);
    const folder = input.folder ? await openFolder(input.folder) : null;
    const session = this.store.create({ title: titleFrom(ask.text), provider: ask.provider, model: ask.model, effort: ask.effort, folder, web: input.web === true, terminal: folder ? this.#validTerminal(input.terminal ?? 'off') : 'off',
      progress: input.progress === true ? { on: true, steps: [], current: null } : null });
    await this.#ask(session, session.threads.main, ask);
    return session;
  }

  async send(sessionId, threadId, input) {
    const session = this.session(sessionId);
    const thread = this.thread(session, threadId);
    const ask = this.#validAsk(input);
    if (thread.messages.at(-1)?.status === 'streaming') throw new HttpError(409, 'busy', 'The previous answer is still being written');
    if (threadId === 'main') Object.assign(session, { provider: ask.provider, model: ask.model, effort: ask.effort });
    await this.#ask(session, thread, ask);
    return session;
  }

  async branch(sessionId, input) {
    const session = this.session(sessionId);
    const parent = this.thread(session, input.parent);
    const anchor = this.#validAnchor(parent.messages, input);
    const ask = this.#validAsk(input);
    const color = (Math.max(-1, ...Object.values(session.threads).map((t) => t.color ?? -1)) + 1) % 5;
    const thread = {
      id: randomUUID(), parent: parent.id, color, createdAt: Date.now(),
      anchor, messages: [],
    };
    session.threads[thread.id] = thread;
    await this.#ask(session, thread, ask);
    return { session, threadId: thread.id };
  }

  /** Marks a passage without asking anything. It takes the place of the highlights it covers. */
  async highlight(sessionId, input) {
    const session = this.session(sessionId);
    const anchor = this.#validAnchor(Object.values(session.threads).flatMap((t) => t.messages), input);
    const covered = (h) => h.messageId === anchor.messageId && h.start >= anchor.start && h.end <= anchor.end;
    session.highlights = (session.highlights ?? []).filter((h) => !covered(h));
    session.highlights.push({ id: randomUUID(), createdAt: Date.now(), ...anchor });
    await this.#save(session);
    return session;
  }

  async removeHighlight(sessionId, id) {
    const session = this.session(sessionId);
    const left = (session.highlights ?? []).filter((h) => h.id !== id);
    if (left.length === (session.highlights ?? []).length) throw new HttpError(404, 'not_found', 'Highlight not found');
    session.highlights = left;
    await this.#save(session);
    return session;
  }

  async retry(sessionId, messageId) {
    const session = this.session(sessionId);
    const thread = Object.values(session.threads).find((t) => t.messages.at(-1)?.id === messageId);
    const message = thread?.messages.at(-1);
    if (message?.role !== 'assistant' || message.status === 'streaming') throw new HttpError(409, 'bad_request', 'Only the last answer can be retried');
    if (Object.values(session.threads).some((t) => t.anchor?.messageId === messageId)) {
      throw new HttpError(409, 'has_side_questions', 'This answer has side questions');
    }
    session.highlights = session.highlights?.filter((h) => h.messageId !== messageId); // their text is about to go
    Object.assign(message, { text: '', status: 'streaming', error: null, ref: null, files: [], searches: [], commands: [] });
    await this.#save(session);
    this.#run(session, thread, message);
    return session;
  }

  stop(sessionId, messageId) {
    this.session(sessionId);
    this.#runs.get(messageId)?.abort();
  }

  async rename(sessionId, title) {
    const session = this.session(sessionId);
    if (typeof title !== 'string' || !title.trim()) throw new HttpError(400, 'empty', 'The title is empty');
    session.title = title.trim().slice(0, 120);
    await this.#save(session);
    return session;
  }

  /** Puts the chat in a group; null takes it out. A group exists as long as a chat is in it. */
  async setGroup(sessionId, name) {
    const session = this.session(sessionId);
    session.group = name === null ? null : this.#validGroup(name);
    await this.#save(session);
    return session;
  }

  /** Renames a group. With null as the new name the group goes away and its chats stay. */
  async renameGroup(from, to) {
    const group = to === null ? null : this.#validGroup(to);
    const inside = this.store.list().filter((s) => s.group !== null && s.group === from).map((s) => this.store.get(s.id));
    if (!inside.length) throw new HttpError(404, 'not_found', 'Group not found');
    for (const session of inside) session.group = group;
    await Promise.all(inside.map((session) => this.store.save(session)));
    this.emit({ type: 'sessions' });
    return { group };
  }

  async imports() {
    return (await listImports()).map(({ file, ...item }) => ({ ...item, imported: !!this.store.get(item.id) }));
  }

  /** Copies a Claude Code or Codex chat into ButWhy, or returns the copy made earlier. */
  async import(id) {
    if (this.store.get(id)) return this.store.get(id);
    const session = await readImport(id);
    if (this.store.get(id)) return this.store.get(id); // asked for twice at once
    this.store.add(session);
    await this.#save(session);
    return session;
  }

  /** An image an answer refers to, from the folder that was attached when it was written. */
  image(sessionId, messageId, path) {
    const session = this.session(sessionId);
    const message = Object.values(session.threads).flatMap((t) => t.messages).find((m) => m.id === messageId);
    return readImage(message?.folder, path);
  }

  /** Attaches a folder to the whole chat, side questions included. null detaches it. */
  async setFolder(sessionId, path) {
    const session = this.session(sessionId);
    const folder = path === null ? null : await openFolder(path);
    if (folder !== session.folder) session.terminal = 'off'; // it was turned on for the other folder
    session.folder = folder;
    this.#readPlan(session);
    await this.#save(session);
    return session;
  }

  /** Lets the whole chat search the web, or stops it. */
  async setWeb(sessionId, on) {
    const session = this.session(sessionId);
    session.web = on === true;
    await this.#save(session);
    return session;
  }

  /** Turns the outline of the topic on or off, works it out again ('renew'), or takes the learner's version of its steps. */
  async setProgress(sessionId, value) {
    const session = this.session(sessionId);
    const renew = value === 'renew';
    if (typeof value !== 'boolean' && !renew && !session.progress) throw new HttpError(400, 'bad_request', 'The progress view is off');
    const progress = session.progress ??= { on: false, steps: [], current: null };
    if (typeof value === 'boolean' || renew) progress.on = value !== false;
    if (progress.on) this.#readPlan(session);
    if (typeof value === 'object') {
      editSteps(progress, value?.steps);
      if (progress.file) this.#writePlan(session);
    }
    const busy = session.threads.main.messages.at(-1)?.status === 'streaming';
    if (renew && busy) throw new HttpError(409, 'busy', 'The previous answer is still being written');
    if (renew || (value === true && !progress.steps.length && !busy)) this.#outline(session, renew);
    await this.#save(session);
    return session;
  }

  /** Works out the steps of a chat that already has answers. Uses no tools and leaves the conversation as it is.
      Only with `save`, when the learner asked for a plan of the folder, does it write a file there. */
  #outline(session, save) {
    const { main } = session.threads, { progress, folder } = session;
    const last = main.messages.at(-1), key = `outline ${session.id}`;
    if (this.#runs.has(key)) return;
    const controller = new AbortController();
    this.#runs.set(key, controller);
    progress.working = true;
    const blocks = hideBlocks();
    let failed = false;
    const none = () => {};
    // The start of every message is enough to see the topics, and keeps a long chat cheap. The last ones show where the learner is
    const turns = this.#lineage(session, main);
    const size = Math.max(80, Math.min(600, Math.floor(60000 / turns.length)));
    const short = turns.map((t, i) => {
      const max = i >= turns.length - 4 ? 4000 : size;
      return { ...t, text: t.text.length > max ? `${t.text.slice(0, max)}…` : t.text };
    });
    const before = progress.steps;
    const run = Promise.resolve(folder ? planSources(folder) : []).then((files) => this.providers[session.provider].run({
      ref: null, folder: null, web: false, terminal: false, system: systemPrompt({ progress: true }),
      prompt: withTranscript(short, outlineRequest(files, before)),
      model: session.model, effort: 'low', signal: controller.signal, onDelta: (text) => blocks.push(text),
      onFile: none, onSearch: none, onCommand: none, onLimits: (windows) => this.onLimits(session.provider, windows),
    })).then(() => {
      // An answer or the learner may have changed the steps in the meantime
      const report = blocks.reports()[0];
      if (!report) throw new Error('The answer had no steps in it');
      if (progress.steps !== before || !report.steps?.length) return;
      const next = { ...progress, file: false, steps: structuredClone(before) };
      applyReport(next, [], { ...report, new: true }, last.id, true);
      Object.assign(progress, { steps: next.steps, current: next.current });
      if (save && folder && session.folder === folder) this.#writePlan(session);
    }).catch((err) => { failed = true; if (!controller.signal.aborted) console.error('Could not work out the steps:', err.message); }).then(async () => {
      this.#runs.delete(key);
      progress.working = false;
      this.emit({ type: 'progress', sessionId: session.id, progress, failed });
      await this.store.save(session);
    }).catch((err) => console.error('Could not save:', err)).finally(() => this.#pending.delete(run));
    this.#pending.add(run);
  }

  /** 'off', 'ask' before every command, or 'auto'. */
  async setTerminal(sessionId, mode) {
    const session = this.session(sessionId);
    if (this.#validTerminal(mode) !== 'off' && !session.folder) throw new HttpError(400, 'bad_request', 'Attach a folder first');
    session.terminal = mode;
    await this.#save(session);
    return session;
  }

  /** The learner's answer to a command that is waiting. */
  decide(sessionId, commandId, allow) {
    this.session(sessionId);
    const answer = this.#approvals.get(commandId);
    if (!answer) throw new HttpError(404, 'not_found', 'That command is no longer waiting');
    answer(allow === true);
  }

  async removeThread(sessionId, threadId) {
    const session = this.session(sessionId);
    this.thread(session, threadId);
    if (threadId === 'main') throw new HttpError(400, 'bad_request', 'The main thread cannot be deleted');
    const drop = (id) => {
      for (const t of Object.values(session.threads)) if (t.parent === id) drop(t.id);
      this.#abortAll(session.threads[id]);
      delete session.threads[id];
    };
    drop(threadId);
    const kept = new Set(Object.values(session.threads).flatMap((t) => t.messages.map((m) => m.id)));
    session.highlights = session.highlights?.filter((h) => kept.has(h.messageId));
    await this.#save(session);
    return session;
  }

  async removeSession(sessionId) {
    const session = this.session(sessionId);
    Object.values(session.threads).forEach((t) => this.#abortAll(t));
    this.#runs.get(`outline ${sessionId}`)?.abort();
    await this.store.remove(sessionId);
    this.emit({ type: 'sessions' });
  }

  /** Stops every answer and waits until what was written so far is on disk. */
  async close() {
    for (const run of this.#runs.values()) run.abort();
    await Promise.all(this.#pending);
  }

  #abortAll(thread) { for (const m of thread.messages) this.#runs.get(m.id)?.abort(); }

  #validGroup(name) {
    const clean = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ').slice(0, 60).trim() : '';
    if (!clean) throw new HttpError(400, 'empty', 'The group name is empty');
    return clean;
  }

  #validTerminal(mode) {
    if (!['off', 'ask', 'auto'].includes(mode)) throw new HttpError(400, 'bad_request', 'Invalid terminal setting');
    return mode;
  }

  /** Runs a command the model asked for, once it is allowed. Returns what the model gets to read. */
  async #command({ session, answer, folder, signal, changed }, { command, reason, timeout_seconds: seconds }) {
    if (typeof command !== 'string' || !command.trim() || command.length > 20000) return 'Give a command';
    if ((session.terminal ?? 'off') === 'off' || session.folder !== folder) return 'The terminal is off in this chat. The learner can turn it on below the question box.';
    signal.throwIfAborted();
    const entry = { id: randomUUID(), command, reason: String(reason ?? '').slice(0, 300), status: 'waiting', exitCode: null, output: '' };
    answer.commands.push(entry);
    if (session.terminal === 'ask') {
      changed();
      const allowed = await new Promise((resolve) => {
        this.#approvals.set(entry.id, resolve);
        signal.addEventListener('abort', () => resolve(false), { once: true });
      });
      this.#approvals.delete(entry.id);
      if (!allowed) {
        entry.status = signal.aborted ? 'stopped' : 'declined';
        changed();
        return "The learner declined this command. Don't try to reach the same thing another way. Ask what they would like instead.";
      }
    }
    entry.status = 'running';
    changed();
    const { exitCode, output, ended, limit } = await runCommand(command, { cwd: folder, signal, seconds });
    Object.assign(entry, { status: ended ?? 'done', exitCode, output });
    changed();
    const state = ended === 'timeout' ? `Stopped after ${limit} seconds` : ended ? 'Stopped' : `Exit code ${exitCode}`;
    return `${state}\n${output || '(no output)'}`;
  }

  /** A selected passage of one of these messages. */
  #validAnchor(messages, { messageId, start, end, quote }) {
    if (!messages.some((m) => m.id === messageId && m.role === 'assistant')) throw new HttpError(404, 'not_found', 'Answer not found');
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start
      || typeof quote !== 'string' || !quote.trim() || quote.length > 20000) {
      throw new HttpError(400, 'bad_selection', 'Invalid selection');
    }
    return { messageId, start, end, quote };
  }

  #validAsk({ text, provider, model, effort = '' }) {
    if (typeof text !== 'string' || !text.trim()) throw new HttpError(400, 'empty', 'The question is empty');
    if (text.length > 200000) throw new HttpError(413, 'too_long', 'The question is too long');
    if (!Object.hasOwn(this.providers, provider)) throw new HttpError(400, 'bad_model', 'Unknown provider');
    if (typeof model !== 'string' || !/^[\w.:[\]-]{0,80}$/.test(model) || model.startsWith('-')) throw new HttpError(400, 'bad_model', 'Invalid model');
    if (!['', 'low', 'medium', 'high', 'xhigh', 'max'].includes(effort)) throw new HttpError(400, 'bad_request', 'Invalid effort');
    return { text: text.trim(), provider, model, effort };
  }

  async #ask(session, thread, { text, provider, model, effort }) {
    const now = Date.now();
    const answer = {
      id: randomUUID(), role: 'assistant', text: '', status: 'streaming',
      provider, model, effort, modelName: null, ref: null, error: null, files: [], searches: [], commands: [], createdAt: now,
    };
    thread.messages.push({ id: randomUUID(), role: 'user', text, createdAt: now }, answer);
    session.updatedAt = now;
    await this.#save(session);
    this.#run(session, thread, answer);
  }

  async #save(session) {
    await this.store.save(session);
    this.emit({ type: 'sessions' });
  }

  /** Everything a thread can see from the root down, as the model receives it. */
  #lineage(session, thread, upTo) {
    const before = [];
    if (thread.parent) {
      const parent = session.threads[thread.parent];
      const at = parent.messages.findIndex((m) => m.id === thread.anchor.messageId);
      before.push(...this.#lineage(session, parent, at + 1));
    }
    const own = thread.messages.slice(0, upTo).map((m, i) => ({
      role: m.role, text: m.role === 'user' ? askText(m, i === 0 ? thread.anchor?.quote : null) : m.text,
    }));
    return [...before, ...own].filter((t) => t.text);
  }

  #run(session, thread, answer) {
    const run = this.#answer(session, thread, answer).finally(() => this.#pending.delete(run));
    this.#pending.add(run);
  }

  async #answer(session, thread, answer) {
    const index = thread.messages.indexOf(answer);
    const previous = index >= 2
      ? thread.messages[index - 2]
      : thread.parent && session.threads[thread.parent].messages.find((m) => m.id === thread.anchor.messageId);
    // The saved context belongs to one folder: the CLIs look it up there, and its tools stay with it
    const folder = answer.folder = session.folder ?? null;
    const web = !!session.web;
    const usable = previous && previous.status === 'done' && previous.provider === answer.provider
      && (previous.folder ?? null) === folder && previous.ref;

    const turns = this.#lineage(session, thread, index);
    this.#readPlan(session);
    // Side questions leave the outline alone: it follows the main chat
    const outline = thread.id === 'main' && session.progress?.on ? structuredClone(session.progress) : null;
    const prompt = turns.pop().text + (outline ? progressNote(outline) : '');
    let steps = outline?.steps;
    let blocks; // hidden everywhere, because a side question can imitate the ones it sees in the history
    const controller = new AbortController();
    this.#runs.set(answer.id, controller);

    const emit = (event) => this.emit({ sessionId: session.id, threadId: thread.id, messageId: answer.id, ...event });
    const changed = () => emit({ type: 'activity', files: answer.files, searches: answer.searches, commands: answer.commands });
    const terminal = !!folder && (session.terminal ?? 'off') !== 'off';
    const write = (text) => {
      if (!text) return;
      emit({ type: 'delta', at: answer.text.length, text });
      answer.text += text;
    };
    // The first outline comes ahead of the text, so it shows while the answer is still being written
    const report = () => {
      const reports = outline ? blocks?.reports() ?? [] : [];
      if (!reports.length) return;
      this.#readPlan(session); // the file may have been edited since the question
      for (const r of reports) steps = applyReport(session.progress, steps, r, answer.id);
      if (session.progress.file) this.#writePlan(session);
      emit({ type: 'progress', progress: session.progress });
    };
    const attempt = async (ref) => this.providers[answer.provider].run({
      ref,
      folder,
      web,
      terminal,
      system: systemPrompt({ folder, web, terminal, progress: !!outline, guide: folder && await folderGuide(folder) }),
      prompt: ref ? prompt : withTranscript(turns, prompt),
      model: answer.model,
      effort: answer.effort || null, // null: whatever the tool itself uses
      onLimits: (windows) => this.onLimits(answer.provider, windows),
      signal: controller.signal,
      onDelta: (text) => {
        if (controller.signal.aborted) return;
        write((blocks ??= hideBlocks()).push(text));
        report();
      },
      onFile: ({ action, path }) => {
        const known = answer.files.find((f) => f.path === path);
        if (!known) answer.files.push({ action, path });
        else if (known.action === 'read') known.action = action;
        changed();
      },
      onCommand: (args) => this.#command({ session, answer, folder, signal: controller.signal, changed }, args),
      onSearch: (query) => {
        if (answer.searches.includes(query)) return;
        answer.searches.push(query);
        changed();
      },
    });

    try {
      if (folder) await openFolder(folder); // it may have been moved or deleted
      const result = await attempt(usable || null).catch((err) => {
        if (usable && err instanceof MissingContextError) return attempt(null);
        throw err;
      });
      Object.assign(answer, { status: 'done', ref: result.ref, modelName: result.model });
    } catch (err) {
      if (controller.signal.aborted) answer.status = 'stopped';
      else Object.assign(answer, { status: 'error', error: err.message });
    } finally {
      this.#runs.delete(answer.id);
    }
    if (blocks) write(blocks.end());
    emit({ type: 'message', message: answer, progress: session.progress ?? null });
    await this.#save(session).catch((err) => console.error('Could not save:', err));
  }
}
