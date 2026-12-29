import { randomUUID } from 'node:crypto';
import { HttpError } from './errors.js';

// The model reports where the learner is in a fenced `progress` block in its answer.
// The learner sees the outline it describes, never the block itself.

const BLOCK = /(^|\n)```progress[ \t]*\n([\s\S]*?)(\n```[ \t]*(?=\n|$)|$)/g;
const OPENING = '\n```progress\n';
const MAX_STEPS = 60;

/** Leaves the blocks out of a growing answer. Returns the new visible text for every piece that comes in. */
export function hideBlocks() {
  let raw = '', shown = 0, read = 0;
  const visible = (final) => {
    let next = raw.replace(BLOCK, '');
    if (!final) {
      // Hold back an ending that may turn out to be the start of a block
      const start = `\n${next}`;
      for (let n = Math.min(OPENING.length - 1, start.length); n > 0; n--) {
        if (start.endsWith(OPENING.slice(0, n))) { next = next.slice(0, Math.max(0, next.length - n)); break; }
      }
    }
    const added = next.slice(shown);
    shown = Math.max(shown, next.length);
    return added;
  };
  return {
    push(text) { raw += text; return visible(false); },
    end: () => visible(true),
    /** What the finished blocks say, each one once. */
    reports() {
      const all = [...raw.matchAll(BLOCK)].filter((m) => m[3]);
      return all.slice(read, read = all.length).flatMap((m) => {
        try { return [JSON.parse(m[2])]; } catch { return []; }
      });
    },
  };
}

const cleanTitle = (title) => (typeof title === 'string' ? title.trim().replace(/\s+/g, ' ').slice(0, 80).trim() : '');

/** The steps of a report. A title that starts with "- " is a part of the step above it. */
function readSteps(list) {
  const steps = new Map();
  for (const item of Array.isArray(list) ? list : []) {
    const raw = cleanTitle(item?.title ?? item), title = raw.replace(/^[-–•]\s+/, '');
    if (title && !steps.has(title.toLowerCase())) steps.set(title.toLowerCase(), { title, sub: title !== raw && steps.size > 0 });
  }
  return [...steps.values()].slice(0, MAX_STEPS);
}

/** What the model reads with a question: the outline as the learner sees it now. */
export function progressNote({ steps, current, file }) {
  if (!steps.length) return '\n\n[Progress view: no outline yet. If the learner wants to learn a topic, begin your answer with a fenced `progress` block:\n{"steps": ["short title", "short title"], "covered": [1], "current": 1}\nFor a single question leave it out.]';
  const lines = steps.map((s, i) => `${i + 1}. ${s.sub ? '- ' : ''}${s.title}${s.id === current ? ' (here now)' : s.seen ? ' (covered)' : ''}`);
  return `\n\n[Progress view, the current outline:
${lines.join('\n')}
End your answer with a fenced \`progress\` block: {"covered": [step numbers], "current": step number}. ${file
    ? 'This is the plan of the whole folder, kept in .butwhy/progress.md. The app writes that file, so leave it alone. Never replace the plan; a question beside it leaves "current" as it is.'
    : 'If the learner is leaving this topic to learn another one, the block starts a new outline: {"new": true, "steps": [...], "covered": [...], "current": 1}.'}]`;
}

/** Works a report into the outline. `sent` are the steps the model saw, which its numbers refer to. Returns the steps later numbers refer to. */
export function applyReport(progress, sent, report, messageId, created = !progress.steps.length) {
  if (!report || typeof report !== 'object') return sent;
  const titles = readSteps(report.steps);
  let numbered = sent;
  if (titles.length) {
    const known = new Map(progress.steps.map((s) => [s.title.toLowerCase(), s]));
    numbered = titles.map(({ title, sub }) => {
      const old = known.get(title.toLowerCase());
      return old ? Object.assign(old, { sub }) : { id: randomUUID(), title, sub, seen: false, messageId: null };
    });
    // Where the learner has been stays on the list, even if the model leaves it out; the parts of a step may go.
    // In the plan of a folder the steps still ahead stay too.
    const kept = report.new === true && !progress.file ? [] : progress.steps.filter((s) => !s.sub && (s.seen || progress.file) && !numbered.includes(s));
    const ahead = kept.filter((s) => !s.seen);
    progress.steps = [...kept.filter((s) => s.seen), ...numbered, ...ahead].slice(0, MAX_STEPS);
  }
  const at = (n) => progress.steps.find((s) => s.id === numbered[n - 1]?.id);
  const current = at(report.current);
  for (const step of new Set([...(Array.isArray(report.covered) ? report.covered.map(at) : []), current])) {
    if (!step) continue;
    step.seen = true;
    // A first outline also lists what earlier answers covered; those were not explained here
    if (!created || step === current) step.messageId ??= messageId;
  }
  if (current) progress.current = current.id;
  else if (!progress.steps.some((s) => s.id === progress.current)) progress.current = null;
  return numbered;
}

/** The outline as edited by the learner: titles, order and which steps there are. */
export function editSteps(progress, steps) {
  if (!Array.isArray(steps) || steps.length > MAX_STEPS) throw new HttpError(400, 'bad_request', 'Invalid steps');
  const known = new Map(progress.steps.map((s) => [s.id, s]));
  progress.steps = steps.map((step) => {
    const title = cleanTitle(step?.title);
    if (!title) throw new HttpError(400, 'empty', 'A step needs a name');
    const old = known.get(step.id);
    known.delete(step.id);
    return old ? { ...old, title } : { id: randomUUID(), title, seen: false, messageId: null };
  });
  if (!progress.steps.some((s) => s.id === progress.current)) progress.current = null;
}
