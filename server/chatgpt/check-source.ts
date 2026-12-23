import type { IncomingHttpHeaders } from 'node:http';
import type { CheckSource } from '../../src/wallet-history.js';

type Fields = Record<string, unknown>;
const fields = (v: unknown): Fields => v && typeof v === 'object' && !Array.isArray(v) ? v as Fields : {};
const text = (v: unknown) => typeof v === 'string' ? v : '';

/** Our own scripts and tests name themselves in the User-Agent, on the API and on the MCP server alike. */
export function testScriptSource(headers: IncomingHttpHeaders): CheckSource | null {
  const name = /^(claude|chatgpt)-test-script\b/i.exec(text(headers['user-agent']))?.[1].toLowerCase();
  return name ? `${name as 'claude' | 'chatgpt'}-test-script` : null;
}

/**
 * Names the assistant behind an MCP request. Claude and ChatGPT call the same address, and the server keeps no
 * session, so every request is judged by what it says about itself. A usage label only, never proof of identity.
 */
export function checkSource(headers: IncomingHttpHeaders, body: unknown): CheckSource {
  const script = testScriptSource(headers);
  if (script) return script;
  const meta = fields(fields(fields(body).params)._meta);
  const names = `${text(headers['user-agent'])} ${text(fields(meta['io.modelcontextprotocol/clientInfo']).name)}`;
  // Claude apps send "Claude-User", Claude Code sends "claude-code/<version>".
  if (headers['x-anthropic-client'] || /claude|anthropic/i.test(names)) return 'claude';
  // ChatGPT adds "openai/…" keys to each tool call. Codex uses the same OpenAI plugin.
  if (headers.origin === 'https://chatgpt.com' || /openai|chatgpt|codex/i.test(names) || Object.keys(meta).some(k => k.startsWith('openai/'))) return 'chatgpt';
  return 'other';
}
