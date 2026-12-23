/**
 * Names the assistant that runs a script, so wallet history marks its checks `claude-test-script` or
 * `chatgpt-test-script`. Claude Code sets CLAUDECODE and Codex sets CODEX_… variables for the commands they run.
 * Anywhere else no name is sent and the check is marked `other`.
 */
export function testScriptHeaders(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  if (env.CLAUDECODE) return { 'User-Agent': 'Claude-test-script' };
  if (Object.keys(env).some(key => key.startsWith('CODEX_'))) return { 'User-Agent': 'ChatGPT-test-script' };
  return {};
}
