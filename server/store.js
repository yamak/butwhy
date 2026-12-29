import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

/** Each chat is one JSON file. */
export class Store {
  #sessions = new Map();
  #writes = new Map();

  constructor(dir) { this.dir = dir; }

  async load() {
    await mkdir(this.dir, { recursive: true });
    for (const name of await readdir(this.dir)) {
      if (!name.endsWith('.json')) continue;
      try {
        const session = JSON.parse(await readFile(join(this.dir, name), 'utf8'));
        if (session.progress) session.progress.working = false;
        // The app closed while this answer was being written
        for (const m of Object.values(session.threads).flatMap((t) => t.messages)) {
          if (m.status === 'streaming') m.status = 'stopped';
          for (const c of m.commands ?? []) if (c.status === 'waiting' || c.status === 'running') c.status = 'stopped';
        }
        this.#sessions.set(session.id, session);
      } catch (err) {
        console.error(`Skipped unreadable chat ${name} (${err.message})`);
      }
    }
  }

  list() {
    return [...this.#sessions.values()]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((s) => ({
        id: s.id, title: s.title, updatedAt: s.updatedAt, provider: s.provider, folder: s.folder ?? null, group: s.group ?? null,
        sideCount: Object.keys(s.threads).length - 1,
      }));
  }

  get(id) { return this.#sessions.get(id); }

  create({ title, provider, model, effort = '', folder = null, web = false, terminal = 'off', progress = null }) {
    const now = Date.now();
    const session = {
      version: 1, id: randomUUID(), title, provider, model, effort, folder, web, terminal, progress, createdAt: now, updatedAt: now,
      threads: { main: { id: 'main', parent: null, anchor: null, messages: [] } },
    };
    this.#sessions.set(session.id, session);
    return session;
  }

  add(session) { this.#sessions.set(session.id, session); }

  /** Writes to one file are queued, and the rename means a half-written file never remains. */
  save(session) {
    const next = (this.#writes.get(session.id) ?? Promise.resolve()).then(async () => {
      if (!this.#sessions.has(session.id)) return;
      const file = join(this.dir, `${session.id}.json`);
      await writeFile(`${file}.tmp`, JSON.stringify(session, null, 1));
      await rename(`${file}.tmp`, file);
    });
    this.#writes.set(session.id, next.catch(() => {}));
    return next;
  }

  async remove(id) {
    this.#sessions.delete(id);
    await this.#writes.get(id);
    this.#writes.delete(id);
    await rm(join(this.dir, `${id}.json`), { force: true });
  }
}
