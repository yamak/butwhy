import { spawn } from 'node:child_process';
import { childEnv } from './providers/env.js';
import { spec, string } from './files.js';

const MAX_OUTPUT = 24000, DEFAULT_SECONDS = 120, MAX_SECONDS = 600;

export const COMMAND_TOOL = spec('run_command', `Run a shell command in the attached folder and get its output. No input can be typed into it. It is stopped after ${DEFAULT_SECONDS} seconds unless you ask for more.`, {
  command: string('The command'), reason: string("What it is for, in a few words in the learner's language. They see it next to the command."),
  timeout_seconds: { type: 'integer', description: `At most ${MAX_SECONDS}` },
}, ['command', 'reason']);

/** Runs a command with the learner's own permissions. Resolves when it ends; stopping it also stops what it started. */
export function runCommand(command, { cwd, signal, seconds }) {
  const limit = Math.min(Math.max(Number(seconds) || DEFAULT_SECONDS, 1), MAX_SECONDS);
  return new Promise((resolve) => {
    let head = '', tail = '', dropped = false, ended = null;
    const child = spawn(process.env.SHELL || '/bin/sh', ['-c', command], {
      cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...childEnv(), NO_COLOR: '1', PAGER: 'cat', GIT_PAGER: 'cat', GIT_TERMINAL_PROMPT: '0' },
    });
    const kill = (sig) => { try { process.kill(-child.pid, sig); } catch { /* already gone */ } };
    let force;
    const stop = (why) => { ended ??= why; kill('SIGTERM'); force ??= setTimeout(() => kill('SIGKILL'), 2000); };
    const onAbort = () => stop('stopped');
    const timer = setTimeout(() => stop('timeout'), limit * 1000);
    // Keeps the start and the end: errors are usually last
    const add = (text) => {
      const room = MAX_OUTPUT / 2 - head.length;
      if (room > 0) { head += text.slice(0, room); text = text.slice(room); }
      if (tail.length + text.length > MAX_OUTPUT / 2) dropped = true;
      tail = (tail + text).slice(-MAX_OUTPUT / 2);
    };
    child.stdout.setEncoding('utf8').on('data', add);
    child.stderr.setEncoding('utf8').on('data', add);
    let done = false;
    const finish = (exitCode) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(force);
      signal.removeEventListener('abort', onAbort);
      const output = (head + (dropped ? '\n[… middle left out …]\n' : '') + tail).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').trimEnd();
      resolve({ exitCode, output, ended, limit });
    };
    child.on('error', (err) => { add(err.message); finish(null); });
    child.on('close', finish);
    signal.addEventListener('abort', onAbort);
    if (signal.aborted) onAbort();
  });
}
