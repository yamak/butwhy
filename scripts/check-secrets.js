#!/usr/bin/env node
// Looks for keys and private files before they become public.
//   node scripts/check-secrets.js            every tracked file
//   node scripts/check-secrets.js --staged   what is about to be committed, also for your own personal details
//   node scripts/check-secrets.js --history  every version of every file git still has
// A false alarm can be silenced by putting "not-a-secret" on the same line.
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { basename } from 'node:path';

const git = (...args) => execFileSync('git', args, { maxBuffer: 1 << 29, stdio: ['ignore', 'pipe', 'inherit'] });
const list = (...args) => git(...args).toString().split('\0').filter(Boolean);

const PRIVATE_FILES = /(^|\/)(\.env(?!\.example$)(\..+)?|\.npmrc|\.netrc|\.pgpass|id_(rsa|dsa|ecdsa|ed25519)|auth\.json|\.?credentials(\.json)?|.+\.(pem|key|p12|pfx|jks|keystore))$|^data\//i;
const RULES = {
  'private key': /-----BEGIN [A-Z ]*PRIVATE KEY/,
  'Anthropic key': /sk-ant-[\w-]{20,}/,
  'OpenAI key': /\bsk-(?!ant-)[\w-]{32,}/,
  'GitHub token': /\b(gh[pousr]_[A-Za-z0-9]{36}|github_pat_\w{50,})/,
  'npm token': /\bnpm_[A-Za-z0-9]{36}|_authToken\s*=\s*[^\s$]/,
  'AWS key': /\b(AKIA|ASIA)[A-Z0-9]{16}\b/,
  'Google key': /\bAIza[\w-]{35}|\bGOCSPX-[\w-]{20,}/,
  'Slack token': /\bxox[abeoprs]-[\w-]{10,}/,
  'Stripe key': /\b[rs]k_live_[A-Za-z0-9]{16,}/,
  'signed token': /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/,
  'password in a URL': /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@"'`$<>{}]+:[^\s/@"'`$<>{}]{3,}@/i,
  'hard-coded secret': /(api_?key|secret|token|passw(or)?d)["']?\s*[:=]\s*["'][^\s"'$<>{}]{16,}["']/i,
};

/** Your home folder, user name and Git email, read from this computer so they are never written down here. */
function personalRules() {
  const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const home = homedir(), user = basename(home);
  let email = '';
  try { email = execFileSync('git', ['config', 'user.email'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* not set */ }
  const rules = {};
  if (home.length > 1) rules['your home folder'] = new RegExp(`${literal(home)}(?![\\w-])`);
  if (user.length > 3 && !/^(root|user|users|admin|home|node|runner|test|ubuntu|guest|claude|codex)$/i.test(user)) rules['your user name'] = new RegExp(`(?<![\\w-])${literal(user)}(?![\\w-])`, 'i');
  if (email && !email.endsWith('@users.noreply.github.com')) rules['your email'] = new RegExp(literal(email), 'i');
  return rules;
}
// Files where the author's name belongs
const SIGNED = /^(LICENSE|package\.json)$/;
const personal = process.argv[2] === '--staged' ? personalRules() : {};

function* sources(mode) {
  if (mode === '--staged') {
    for (const path of list('diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z')) yield [path, git('show', `:${path}`)];
  } else if (mode === '--history') {
    const seen = new Set();
    const commits = git('rev-list', '--all', '--reflog').toString().split('\n').filter(Boolean);
    for (const commit of commits) {
      for (const entry of list('ls-tree', '-r', '-z', commit)) {
        const [info, path] = entry.split('\t');
        const [, type, id] = info.split(' ');
        if (type !== 'blob' || seen.has(id + path)) continue;
        seen.add(id + path);
        yield [path, git('cat-file', 'blob', id), commit.slice(0, 7)];
      }
    }
  } else {
    for (const path of list('ls-files', '-z')) yield [path, git('show', `:${path}`)];
  }
}

const found = [];
let count = 0;
for (const [path, content, commit] of sources(process.argv[2])) {
  count++;
  const where = commit ? `${commit}:${path}` : path;
  if (PRIVATE_FILES.test(path)) found.push(`${where}  private file`);
  content.toString('latin1').split('\n').forEach((line, i) => {
    if (line.includes('not-a-secret')) return;
    // The value itself is never printed: it would end up in public CI logs
    const rules = SIGNED.test(path) ? RULES : { ...RULES, ...personal };
    for (const [name, rule] of Object.entries(rules)) if (rule.test(line)) found.push(`${where}:${i + 1}  ${name}`);
  });
}

if (found.length) {
  console.error(`Possible secrets or personal details found:\n  ${found.join('\n  ')}\n\nRemove them. If one is a false alarm, add "not-a-secret" to that line.`);
  process.exit(1);
}
console.log(`No secrets found (${count} files checked).`);
