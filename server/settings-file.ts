import running from '../config/config.json' with { type: 'json' };
import { parseAppConfig } from '../src/app-config.js';
import { sameSetting, settingAt, settingGroups, settingText, type AdminSettings, type SettingChange, type SettingValue } from '../src/admin.js';
import { configProblems, withoutCategory } from './config-check.js';
/**
 * config/config.json on GitHub, read and changed from the admin page (docs/website/admin.md). Only the value of a setting that exists can
 * change, and only to a value of the same kind that passes the checks of the build. Every other character of the file stays. A change is an
 * ordinary commit on `main`: the tests run, and the website and the server are published with it only when they pass.
 */
export class SettingsError extends Error { constructor(message: string, readonly status: 400 | 409 | 503) { super(message); } }
const MOST_CHANGES = 50, PATH = 'config/config.json';

/** Where each value stands in a valid JSON text. */
function places(text: string): Map<string, [from: number, to: number]> {
  const found = new Map<string, [number, number]>(); let i = 0;
  const space = () => { while (/\s/.test(text[i] ?? '')) i++; };
  const word = () => { const from = i++; while (text[i] !== '"') i += text[i] === '\\' ? 2 : 1; i++; return JSON.parse(text.slice(from, i)) as string; };
  const value = (path: string[] | null) => {
    space(); const from = i, open = text[i];
    if (open === '{' || open === '[') {
      const end = open === '{' ? '}' : ']'; i++; space();
      while (text[i] !== end) { let name: string | null = null; if (open === '{') { name = word(); space(); i++; } value(path && name !== null ? [...path, name] : null); space(); if (text[i] === ',') { i++; space(); } }
      i++;
    } else if (open === '"') word(); else while (/[^\s,}\]]/.test(text[i] ?? '}')) i++;
    if (path) found.set(JSON.stringify(path), [from, i]);
  };
  value([]); return found;
}
const kind = (v: unknown) => Array.isArray(v) ? `list of ${typeof v[0]}` : v === null ? 'null' : typeof v;
function checked(change: unknown, settings: unknown): SettingChange {
  const { path, value } = (change ?? {}) as SettingChange, wrong = (why: string) => new SettingsError(why, 400);
  if (!Array.isArray(path) || !path.length || path.some(p => typeof p !== 'string' || p.startsWith('//'))) throw wrong('Choose a setting to change.');
  const before = settingAt(settings, path), name = path.join('.'); if (before === undefined || kind(before) === 'object') throw wrong(`There is no setting ${name}.`);
  const list = Array.isArray(value) ? value : [value];
  if (kind(value) !== kind(before) || !list.length || list.length > 50 || list.some(v => typeof v !== typeof list[0] || (typeof v === 'number' ? !Number.isFinite(v) : typeof v === 'string' && !/^[\w .:+/-]{1,40}$/.test(v)))) throw wrong(`${name} needs a ${kind(before)}, like ${settingText(before)}.`);
  return { path, value };
}
/** The new text of the file. Throws a SettingsError that says what does not fit. */
export function changeSettings(text: string, input: unknown): { text: string; changes: { path: string[]; before: SettingValue; value: SettingValue }[] } {
  const settings = JSON.parse(text) as Record<string, unknown>; if (!Array.isArray(input) || !input.length || input.length > MOST_CHANGES) throw new SettingsError(`Change between 1 and ${MOST_CHANGES} settings at once.`, 400);
  const changes = input.map(c => checked(c, settings)).filter(c => !sameSetting(settingAt(settings, c.path), c.value)).map(c => ({ ...c, before: settingAt(settings, c.path) as SettingValue }));
  if (new Set(changes.map(c => JSON.stringify(c.path))).size !== changes.length) throw new SettingsError('One setting stands there twice.', 400);
  if (!changes.length) throw new SettingsError('These values are saved already.', 400);
  const at = places(text), written = (v: SettingValue) => Array.isArray(v) ? `[${v.map(x => JSON.stringify(x)).join(', ')}]` : JSON.stringify(v);
  let next = text; for (const c of [...changes].sort((a, b) => at.get(JSON.stringify(b.path))![0] - at.get(JSON.stringify(a.path))![0])) { const [from, to] = at.get(JSON.stringify(c.path))!; next = next.slice(0, from) + written(c.value) + next.slice(to); }
  const after = JSON.parse(next) as Record<string, unknown>; if (changes.some(c => !sameSetting(settingAt(after, c.path), c.value))) throw new SettingsError('The file could not be changed safely. Nothing was saved.', 503);
  const problems = [...configProblems(after), ...withoutCategory(after)]; try { parseAppConfig(after); } catch (e) { problems.push(e instanceof Error ? e.message.replace('config/config.json: ', '') : 'A value does not fit.'); }
  if (problems.length) throw new SettingsError(`Nothing was saved. ${problems.slice(0, 3).join('. ')}.`, 400);
  return { text: next, changes };
}
/** Settings that differ between the file on GitHub and the running server. */
export function waitingSettings(saved: Record<string, unknown>, now: Record<string, unknown> = running): AdminSettings['waiting'] {
  const rows = (s: Record<string, unknown>) => new Map(settingGroups(s).flatMap(g => g.rows.map(r => [JSON.stringify(r.path), r] as const))), a = rows(now), b = rows(saved);
  return [...new Set([...a.keys(), ...b.keys()])].filter(k => !sameSetting(a.get(k)?.value, b.get(k)?.value)).map(k => ({ path: JSON.parse(k) as string[], running: a.get(k)?.value ?? null, saved: b.get(k)?.value ?? null }));
}

export type SettingsFile = ReturnType<typeof createSettingsFile>;
export function createSettingsFile({ token = () => process.env.COOKBOOK_GITHUB_TOKEN, fetcher = fetch, repository = 'Sberex/DeFiMon', branch = 'main' }: { token?: () => string | undefined; fetcher?: typeof fetch; repository?: string; branch?: string } = {}) {
  const root = `https://api.github.com/repos/${repository}`, away = () => new SettingsError('GitHub did not answer. Nothing was changed. Try again in a few minutes.', 503);
  const ask = (path: string, init: RequestInit = {}) => fetcher(root + path, { ...init, headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(token() ? { Authorization: `Bearer ${token()}` } : {}), ...(init.body ? { 'Content-Type': 'application/json' } : {}) }, cache: 'no-store', signal: AbortSignal.timeout(10_000) }).catch(() => { throw away(); });
  async function file() {
    const r = await ask(`/contents/${PATH}?ref=${encodeURIComponent(branch)}`); if (!r.ok) throw away();
    const body = await r.json() as { sha?: unknown; encoding?: unknown; content?: unknown }; if (typeof body.sha !== 'string' || body.encoding !== 'base64' || typeof body.content !== 'string') throw away();
    return { version: body.sha, text: Buffer.from(body.content, 'base64').toString('utf8') };
  }
  async function log(): Promise<AdminSettings['log']> {
    const r = await ask(`/commits?path=${PATH}&sha=${encodeURIComponent(branch)}&per_page=8`).catch(() => null); if (!r?.ok) return [];
    return (await r.json() as { html_url: string; commit: { message: string; committer: { date: string } } }[]).map(c => ({ at: c.commit.committer.date, text: c.commit.message.split('\n')[0]!.slice(0, 200), url: c.html_url }));
  }
  const shown = (text: string, version: string, entries: AdminSettings['log']): AdminSettings => { const settings = JSON.parse(text) as Record<string, unknown>; return { settings, version, waiting: waitingSettings(settings), log: entries, canSave: !!token() }; };
  return {
    async read(): Promise<AdminSettings> { const [f, entries] = await Promise.all([file(), log()]); return shown(f.text, f.version, entries); },
    /** `version`: the one the person saw. When somebody changed the file since, nothing is saved. */
    async save(version: unknown, input: unknown): Promise<AdminSettings> {
      if (!token()) throw new SettingsError('This server can’t save settings: COOKBOOK_GITHUB_TOKEN is not set.', 503);
      const old = await file(), changedSince = () => new SettingsError('The settings were changed somewhere else in the meantime. Load them again.', 409); if (old.version !== version) throw changedSince();
      const { text, changes } = changeSettings(old.text, input), names = changes.map(c => c.path.join('.'));
      const message = `Settings: ${changes.length > 2 ? `${names.slice(0, 2).join(', ')} and ${changes.length - 2} more` : names.join(', ')}\n\n${changes.map(c => `${c.path.join('.')}: ${settingText(c.before)} -> ${settingText(c.value)}`).join('\n')}\n\nSaved on the admin page.`;
      const r = await ask(`/contents/${PATH}`, { method: 'PUT', body: JSON.stringify({ branch, message, sha: old.version, content: Buffer.from(text).toString('base64') }) });
      if ([409, 422].includes(r.status)) throw changedSince(); if (!r.ok) throw r.status === 401 || r.status === 403 || r.status === 404 ? new SettingsError('GitHub refused the change: the server’s key may not write to the repository. Nothing was saved.', 503) : away();
      const body = await r.json() as { content?: { sha?: string } }; if (!body.content?.sha) throw away();
      return shown(text, body.content.sha, await log());
    },
  };
}
