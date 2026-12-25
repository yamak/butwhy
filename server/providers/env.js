const API_KEYS = /^(ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|OPENAI_API_KEY|CODEX_API_KEY)$/;
const PARENT_SESSION = /^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT)$/;

/**
 * Environment for the CLIs. API keys are dropped unless opted in, so a key left in the shell
 * never causes surprise charges. Variables of a surrounding Claude Code session don't leak in.
 */
export function childEnv(source = process.env) {
  const keepKeys = source.BUTWHY_USE_API_KEY === '1';
  return Object.fromEntries(Object.entries(source).filter(([key]) => {
    if (API_KEYS.test(key)) return keepKeys;
    if (PARENT_SESSION.test(key)) return false;
    return !key.startsWith('CLAUDE_CODE_') || key === 'CLAUDE_CODE_OAUTH_TOKEN';
  }));
}
