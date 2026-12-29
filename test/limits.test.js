import test from 'node:test';
import assert from 'node:assert/strict';
import { claudeEventWindows, claudeUsageWindows, codexWindows, Limits } from '../server/limits.js';

test('reads the limits both tools report', () => {
  const now = new Date(2026, 11, 29, 18).getTime();
  assert.deepEqual(claudeUsageWindows(`You are using your subscription

Current session: 2% used · 5m of 5h · resets Dec 29, 11pm (Europe/Istanbul)
Current week (all models): 6% used · day 3 of 7 · resets Jan 3, 2027, 8:30am (Europe/Istanbul)
Current week (Opus only): 40% used
  97%  Start fresh`, now), [
    { minutes: 300, scope: null, used: 2, resetsAt: new Date(2026, 11, 29, 23).getTime() },
    { minutes: 10080, scope: null, used: 6, resetsAt: new Date(2027, 0, 3, 8, 30).getTime() },
    { minutes: 10080, scope: 'Opus', used: 40, resetsAt: null },
  ]);
  assert.deepEqual(claudeUsageWindows('You are using an API key'), []);
  assert.deepEqual(claudeEventWindows({ unifiedWindows: { five_hour: { utilization: 0.825, resetsAt: 10 }, seven_day_opus: { utilization: 1.2 }, other: {} } }), [
    { minutes: 300, scope: null, used: 83, resetsAt: 10000 }, { minutes: 10080, scope: 'Opus', used: 100, resetsAt: null },
  ]);
  assert.deepEqual(claudeEventWindows(undefined), []);
  const rateLimits = { limitName: null, primary: { usedPercent: 9, windowDurationMins: 300, resetsAt: 5 }, secondary: null };
  assert.deepEqual(codexWindows({ rateLimits }), [{ minutes: 300, scope: null, used: 9, resetsAt: 5000 }]);
});

test('numbers from an answer update only the limits they mention', async () => {
  const w = (minutes, used) => ({ minutes, scope: null, used, resetsAt: null });
  const events = [];
  let asked = 0;
  const limits = new Limits({
    providers: { claude: { id: 'claude', limits: async () => { asked++; return [w(300, 1), w(10080, 2)]; } }, codex: { id: 'codex', limits: async () => { throw new Error('offline'); } } },
    emit: (e) => events.push(e),
  });
  const [all] = await Promise.all([limits.all(), limits.all()]);
  assert.equal(asked, 1);
  assert.equal(all.codex, undefined);
  limits.note('claude', [w(300, 90)]);
  assert.deepEqual(events[0].limits.claude.windows, [w(300, 90), w(10080, 2)]);
});
