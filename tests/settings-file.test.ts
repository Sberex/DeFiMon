import { describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { changeSettings, createSettingsFile, waitingSettings } from '../server/settings-file.js';
import { parseSetting, sameSetting, settingAt, settingGroups, settingText, type SettingRow, type SettingValue } from '../src/admin.js';
// Changing config/config.json from /admin (docs/website/admin.md). No test depends on a value that the file has today.
const text = await readFile(new URL('../config/config.json', import.meta.url), 'utf8'), settings = JSON.parse(text) as Record<string, unknown>, groups = settingGroups(settings), rows = groups.flatMap(g => g.rows);
const first = (fits: (v: SettingValue) => boolean) => rows.find(r => fits(r.value))!, number = first(v => typeof v === 'number' && Number.isInteger(v) && v > 1), flag = first(v => typeof v === 'boolean'), list = first(v => Array.isArray(v) && typeof v[0] === 'number');
/** Another value that still passes the checks: found by trying, because some settings depend on each other. */
const other = (r: SettingRow): SettingValue => { for (const v of [(r.value as number) + 1, (r.value as number) - 1]) { try { changeSettings(text, [{ path: r.path, value: v }]); return v; } catch { /* The next one. */ } } throw new Error('No value fits.'); };
const lines = (t: string) => t.split('\n');

describe('the settings as the page shows them', () => {
  it('have every value of the file, each with its explanation and in a category', () => {
    const leaves = (v: unknown): number => v && typeof v === 'object' && !Array.isArray(v) ? Object.entries(v).filter(([k]) => !k.startsWith('//')).reduce((n, [, x]) => n + leaves(x), 0) : 1;
    expect(rows).toHaveLength(leaves(settings)); expect(groups.every(g => g.category && g.about)).toBe(true); expect(rows.filter(r => r.path.length > 1 && !r.about)).toEqual([]); for (const r of rows) expect(settingAt(settings, r.path)).toEqual(r.value);
  });
  it('can be typed again without a change, and nonsense is refused', () => {
    for (const r of rows) if (typeof r.value !== 'boolean') expect(parseSetting(settingText(r.value), r.value), r.path.join('.')).toEqual(r.value);
    for (const t of ['', 'ten', '1,5', '1e5', '--1', 'Infinity']) expect(parseSetting(t, 5)).toBeNull(); expect(parseSetting(' -0.5 ', 5)).toBe(-0.5); expect(parseSetting('1, 2.5,3', [1])).toEqual([1, 2.5, 3]); expect(parseSetting('1, x', [1])).toBeNull(); expect(parseSetting(' , ', ['a'])).toBeNull(); expect(parseSetting('a,b', ['a'])).toEqual(['a', 'b']); expect(parseSetting(' ', 'a')).toBeNull();
  });
});
describe('a change', () => {
  it('touches only the line of each setting', () => {
    const value = other(number), made = changeSettings(text, [{ path: number.path, value }, { path: flag.path, value: !flag.value }]), before = lines(text), after = lines(made.text);
    expect(after).toHaveLength(before.length); expect(after.filter((l, i) => l !== before[i])).toHaveLength(2); const now = JSON.parse(made.text); expect(settingAt(now, number.path)).toBe(value); expect(settingAt(now, flag.path)).toBe(!flag.value);
    expect(made.changes.map(c => [c.before, c.value])).toEqual([[number.value, value], [flag.value, !flag.value]]); expect(waitingSettings(now, settings)).toHaveLength(2); expect(waitingSettings(settings, settings)).toEqual([]);
    // And back: not one character is different.
    expect(changeSettings(made.text, [{ path: number.path, value: number.value }, { path: flag.path, value: flag.value }]).text).toBe(text);
  });
  it('can’t add, remove or turn a setting into something else', () => {
    const bad = (input: unknown, why: RegExp) => expect(() => changeSettings(text, input)).toThrow(why), path = number.path;
    bad([], /between 1 and/); bad(null, /between 1 and/); bad([{}], /Choose a setting/); bad([{ path: [`// ${path[0]}`], value: 'x' }], /Choose a setting/); bad([{ path: [...path, 'more'], value: 1 }], /no setting/); bad([{ path: ['constructor'], value: 1 }], /no setting/); bad([{ path: ['__proto__', 'x'], value: 1 }], /no setting/); bad([{ path: path.slice(0, 1), value: 1 }], /no setting/);
    for (const value of ['5', true, null, [5], { a: 1 }, undefined]) bad([{ path, value }], /needs a number/); bad([{ path: list.path, value: [] }], /needs a list of number/); bad([{ path: list.path, value: [1, 'a'] }], /needs a list of number/); bad([{ path: list.path, value: 1 }], /needs a list/);
    bad([{ path, value: number.value }], /saved already/); const value = other(number); bad([{ path, value }, { path, value }], /twice/);
  });
  it('must pass the checks of the build', () => {
    const caught = rows.filter(r => typeof r.value === 'number').filter(r => { try { changeSettings(text, [{ path: r.path, value: -1_000_000 }]); return false; } catch (e) { expect(String(e)).toContain('Nothing was saved.'); return true; } }); expect(caught.length).toBeGreaterThan(5);
  });
});

describe('the file on GitHub', () => {
  function github(token: string | undefined = 'a-key') {
    const state = { text, sha: 'one', refuse: 0, race: false, puts: [] as { message: string; branch: string; sha: string }[] };
    const fetcher = vi.fn(async (url: string, init: RequestInit) => {
      if (url.includes('/commits?')) return Response.json([{ html_url: 'https://github.com/x', commit: { message: 'Settings: a\n\nmore', committer: { date: '2027-01-01T00:00:00Z' } } }]);
      if (init.method !== 'PUT') return Response.json({ sha: state.sha, encoding: 'base64', content: Buffer.from(state.text).toString('base64') });
      if (state.refuse) return Response.json({}, { status: state.refuse }); const body = JSON.parse(String(init.body)); if (state.race || body.sha !== state.sha) return Response.json({}, { status: 409 });
      state.puts.push(body); state.text = Buffer.from(body.content, 'base64').toString('utf8'); state.sha += '+'; return Response.json({ content: { sha: state.sha } });
    });
    return { state, fetcher, file: createSettingsFile({ token: () => token, fetcher: fetcher as never }) };
  }
  it('is read with its version and the latest changes', async () => { const { file } = github(), s = await file.read(); expect(s).toMatchObject({ version: 'one', canSave: true, log: [{ text: 'Settings: a' }] }); expect(s.settings).toEqual(settings); expect(await github('').file.read()).toMatchObject({ canSave: false }); });
  it('is saved as one commit on main that says what changed, and that starts the tests', async () => {
    const { file, state } = github(), value = other(number), name = number.path.join('.'), s = await file.save('one', [{ path: number.path, value }]);
    expect(state.puts).toHaveLength(1); expect(state.puts[0]).toMatchObject({ branch: 'main', sha: 'one' }); expect(state.puts[0]!.message).toBe(`Settings: ${name}\n\n${name}: ${number.value} -> ${value}\n\nSaved on the admin page.`); expect(state.puts[0]!.message).not.toMatch(/skip|no ci/i);
    expect(s.version).toBe('one+'); expect(s.waiting.some(w => sameSetting(w.path, number.path) && w.saved === value)).toBe(true);
  });
  it('is not saved over a newer one, without a key, or when GitHub refuses', async () => {
    const change = [{ path: number.path, value: other(number) }], g = github(); await expect(g.file.save('older', change)).rejects.toMatchObject({ status: 409 }); g.state.race = true; await expect(g.file.save('one', change)).rejects.toMatchObject({ status: 409 });
    g.state.refuse = 403; await expect(g.file.save('one', change)).rejects.toMatchObject({ status: 503, message: expect.stringContaining('may not write') }); g.state.refuse = 500; await expect(g.file.save('one', change)).rejects.toMatchObject({ status: 503 }); await expect(github('').file.save('one', change)).rejects.toMatchObject({ status: 503 }); expect(g.state.text).toBe(text);
    await expect(createSettingsFile({ token: () => 'k', fetcher: (async () => { throw new Error('network'); }) as never }).read()).rejects.toThrow('GitHub did not answer.');
  });
});
