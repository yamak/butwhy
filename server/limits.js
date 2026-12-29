// How much of a subscription is used up, as { minutes, scope, used, resetsAt }: the length of the
// window, the model it is for (null: all), percent used, and when it starts over.

const MINUTES = { session: 300, week: 10080, five_hour: 300, seven_day: 10080 };
const percent = (n) => Math.max(0, Math.min(100, Math.round(n)));

/** From the rate_limit_event Claude Code sends with an answer. */
export function claudeEventWindows(info) {
  return Object.entries(info?.unifiedWindows ?? {}).flatMap(([key, w]) => {
    const [, span, scope] = /^(five_hour|seven_day)(?:_(\w+))?$/.exec(key) ?? [];
    if (!span || typeof w?.utilization !== 'number') return [];
    return [{ minutes: MINUTES[span], scope: scope ? scope[0].toUpperCase() + scope.slice(1) : null, used: percent(w.utilization * 100), resetsAt: w.resetsAt ? w.resetsAt * 1000 : null }];
  });
}

/** "Dec 29, 11pm" or "Jan 3, 2027, 8:30am", in this computer's time zone. */
function resetTime(text, now) {
  const m = /resets (\w{3}) (\d+)(?:, (\d{4}))?(?:,| at) (\d+)(?::(\d+))?\s*(am|pm)/i.exec(text);
  if (!m) return null;
  const [, month, day, year, hour, minute = '0', half] = m;
  const at = new Date(`${month} ${day}, ${year ?? new Date(now).getFullYear()} ${hour}:${minute.padStart(2, '0')} ${half}`).getTime();
  return Number.isNaN(at) ? null : at;
}

/** From what `claude -p /usage` prints. It asks no model, so it uses nothing up. */
export function claudeUsageWindows(text, now = Date.now()) {
  return [...text.matchAll(/^Current (session|week)(?: \(([^)]+)\))?: (\d+(?:\.\d+)?)% used(.*)$/gm)].map(([, span, scope, used, rest]) => ({
    minutes: MINUTES[span], scope: !scope || scope === 'all models' ? null : scope.replace(/ only$/, ''), used: percent(+used), resetsAt: resetTime(rest, now),
  }));
}

/** From Codex's account/rateLimits/read. */
export function codexWindows({ rateLimits, rateLimitsByLimitId }) {
  const all = rateLimitsByLimitId ? Object.values(rateLimitsByLimitId) : [rateLimits];
  return all.filter(Boolean).flatMap((limit) => [limit.primary, limit.secondary].filter((w) => w?.windowDurationMins).map((w) => ({
    minutes: w.windowDurationMins, scope: limit.limitName ?? null, used: percent(w.usedPercent), resetsAt: w.resetsAt ? w.resetsAt * 1000 : null,
  })));
}

const keyOf = (w) => `${w.minutes} ${w.scope?.toLowerCase() ?? ''}`;

/** Remembers the latest numbers of each provider and tells the page when they change. */
export class Limits {
  #known = {};
  #asking = {};

  constructor({ providers, emit }) {
    this.providers = providers;
    this.emit = emit;
  }

  /** Numbers that came along with an answer; windows it doesn't mention keep their last value. */
  note(id, windows) {
    if (!windows.length) return;
    const merged = new Map([...(this.#known[id]?.windows ?? []), ...windows].map((w) => [keyOf(w), w]));
    this.#known[id] = { windows: [...merged.values()], at: Date.now() };
    this.emit({ type: 'limits', limits: this.#known });
  }

  async all() {
    await Promise.all(Object.values(this.providers).map((p) => {
      if (!p.limits || Date.now() - (this.#known[p.id]?.at ?? 0) < 30000) return null;
      return this.#asking[p.id] ??= Promise.resolve(p.limits())
        .then((windows) => { this.#known[p.id] = { windows, at: Date.now() }; }, () => {}) // keep the last numbers
        .finally(() => { delete this.#asking[p.id]; });
    }));
    return this.#known;
  }
}
