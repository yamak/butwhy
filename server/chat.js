import { randomUUID } from 'node:crypto';
import { HttpError, MissingContextError } from './errors.js';
import { askText, withTranscript } from './prompts.js';

const titleFrom = (text) => {
  const line = text.trim().replace(/\s+/g, ' ');
  return line.length > 60 ? `${line.slice(0, 58).trimEnd()}…` : line;
};

export class Chat {
  #runs = new Map(); // messageId -> AbortController
  #pending = new Set(); // runs that may still have to save their answer

  constructor({ store, providers, emit }) {
    this.store = store;
    this.providers = providers;
    this.emit = emit;
  }

  session(id) {
    const session = this.store.get(id);
    if (!session) throw new HttpError(404, 'not_found', 'Chat not found');
    return session;
  }

  thread(session, id) {
    const thread = Object.hasOwn(session.threads, id) && session.threads[id];
    if (!thread) throw new HttpError(404, 'not_found', 'Side question not found');
    return thread;
  }

  async start(input) {
    const ask = this.#validAsk(input);
    const session = this.store.create({ title: titleFrom(ask.text), provider: ask.provider, model: ask.model });
    await this.#ask(session, session.threads.main, ask);
    return session;
  }

  async send(sessionId, threadId, input) {
    const session = this.session(sessionId);
    const thread = this.thread(session, threadId);
    const ask = this.#validAsk(input);
    if (thread.messages.at(-1)?.status === 'streaming') throw new HttpError(409, 'busy', 'The previous answer is still being written');
    if (threadId === 'main') Object.assign(session, { provider: ask.provider, model: ask.model });
    await this.#ask(session, thread, ask);
    return session;
  }

  async branch(sessionId, input) {
    const session = this.session(sessionId);
    const parent = this.thread(session, input.parent);
    const target = parent.messages.find((m) => m.id === input.messageId && m.role === 'assistant');
    if (!target) throw new HttpError(404, 'not_found', 'Answer not found');
    const { start, end, quote } = input;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start
      || typeof quote !== 'string' || !quote.trim() || quote.length > 20000) {
      throw new HttpError(400, 'bad_selection', 'Invalid selection');
    }
    const ask = this.#validAsk(input);
    const color = (Math.max(-1, ...Object.values(session.threads).map((t) => t.color ?? -1)) + 1) % 5;
    const thread = {
      id: randomUUID(), parent: parent.id, color, createdAt: Date.now(),
      anchor: { messageId: target.id, start, end, quote }, messages: [],
    };
    session.threads[thread.id] = thread;
    await this.#ask(session, thread, ask);
    return { session, threadId: thread.id };
  }

  async retry(sessionId, messageId) {
    const session = this.session(sessionId);
    const thread = Object.values(session.threads).find((t) => t.messages.at(-1)?.id === messageId);
    const message = thread?.messages.at(-1);
    if (message?.role !== 'assistant' || message.status === 'streaming') throw new HttpError(409, 'bad_request', 'Only the last answer can be retried');
    if (Object.values(session.threads).some((t) => t.anchor?.messageId === messageId)) {
      throw new HttpError(409, 'has_side_questions', 'This answer has side questions');
    }
    Object.assign(message, { text: '', status: 'streaming', error: null, ref: null });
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
    await this.#save(session);
    return session;
  }

  async removeSession(sessionId) {
    const session = this.session(sessionId);
    Object.values(session.threads).forEach((t) => this.#abortAll(t));
    await this.store.remove(sessionId);
    this.emit({ type: 'sessions' });
  }

  /** Stops every answer and waits until what was written so far is on disk. */
  async close() {
    for (const run of this.#runs.values()) run.abort();
    await Promise.all(this.#pending);
  }

  #abortAll(thread) { for (const m of thread.messages) this.#runs.get(m.id)?.abort(); }

  #validAsk({ text, provider, model }) {
    if (typeof text !== 'string' || !text.trim()) throw new HttpError(400, 'empty', 'The question is empty');
    if (text.length > 200000) throw new HttpError(413, 'too_long', 'The question is too long');
    if (!Object.hasOwn(this.providers, provider)) throw new HttpError(400, 'bad_model', 'Unknown provider');
    if (typeof model !== 'string' || !/^[\w.:[\]-]{0,80}$/.test(model) || model.startsWith('-')) throw new HttpError(400, 'bad_model', 'Invalid model');
    return { text: text.trim(), provider, model };
  }

  async #ask(session, thread, { text, provider, model }) {
    const now = Date.now();
    const answer = {
      id: randomUUID(), role: 'assistant', text: '', status: 'streaming',
      provider, model, modelName: null, ref: null, error: null, createdAt: now,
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
    const usable = previous && previous.status === 'done' && previous.provider === answer.provider && previous.ref;

    const turns = this.#lineage(session, thread, index);
    const prompt = turns.pop().text;
    const controller = new AbortController();
    this.#runs.set(answer.id, controller);

    const emit = (event) => this.emit({ sessionId: session.id, threadId: thread.id, messageId: answer.id, ...event });
    const attempt = (ref) => this.providers[answer.provider].run({
      ref,
      prompt: ref ? prompt : withTranscript(turns, prompt),
      model: answer.model,
      signal: controller.signal,
      onDelta: (text) => {
        if (controller.signal.aborted) return;
        emit({ type: 'delta', at: answer.text.length, text });
        answer.text += text;
      },
    });

    try {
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
    emit({ type: 'message', message: answer });
    await this.#save(session).catch((err) => console.error('Could not save:', err));
  }
}
