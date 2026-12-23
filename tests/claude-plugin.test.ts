import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { networkNames, networkOrder } from '../src/networks.js';
import { routines } from '../server/chatgpt/routines.js';

const skill = readFileSync(new URL('../claude-plugin/skills/defimon/SKILL.md', import.meta.url), 'utf8');

test('the plugin instructions for Claude name every network DeFiMon reads', () => {
  expect(skill).toContain(`network (${networkOrder.join(', ')}), contract`);
  for (const id of networkOrder) expect(skill.split('DeFiMon reads')[1].split('\n')[0]).toContain(networkNames[id]);
});

// The directory refuses a text change next to anything that looks like a command, a link or a setting.
const skills = new URL('../claude-plugin/skills/', import.meta.url), names = readdirSync(skills);
test.each(names)('the plugin instructions stay plain text: %s', name => {
  const text = readFileSync(new URL(`${name}/SKILL.md`, skills), 'utf8');
  expect(text).not.toMatch(/https?:|`|\$|\b(?:install|download|npm)\b/i);
  expect(text).toMatch(new RegExp(`^---\nname: ${name}\ndescription: .{40,1024}\n---\n`));
});

// The directory refuses a plugin that speaks about someone's own loans without this line.
test.each(names)('the plugin says it is not financial advice: %s', name => {
  const text = readFileSync(new URL(`${name}/SKILL.md`, skills), 'utf8');
  expect(text).toMatch(/\n# .+\n\n\*\*Not financial advice\.\*\* DeFiMon gives general information/);
  expect(text.match(/Not financial advice/g)!.length).toBeGreaterThan(1);
});

test('the connector offers every routine of the plugin, with the same text', () => {
  expect(['defimon', ...routines.map(r => r.name)].sort()).toEqual([...names].sort());
  for (const r of routines) { expect(r.description).toMatch(/^[A-Z].+\.$/); expect(r.description).not.toContain('Use when'); expect(r.text).toMatch(/^# /); }
});

test('the instructions explain every tool', () => {
  for (const tool of ['get_portfolio', 'get_better_rates', 'try_step', 'find_markets', 'get_rewards', 'get_safety_score', 'get_best_positions']) expect(skill).toContain(`| ${tool} |`);
});
