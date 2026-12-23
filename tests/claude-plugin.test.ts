import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { networkNames, networkOrder } from '../src/networks.js';

const skill = readFileSync(new URL('../claude-plugin/skills/defimon/SKILL.md', import.meta.url), 'utf8');

test('the plugin instructions for Claude name every network DeFiMon reads', () => {
  expect(skill).toContain(`network (${networkOrder.join(', ')}), contract`);
  for (const id of networkOrder) expect(skill.split('DeFiMon reads')[1].split('\n')[0]).toContain(networkNames[id]);
});

// The directory refuses a text change next to anything that looks like a command, a link or a setting.
test('the plugin instructions stay plain text', () => {
  expect(skill).not.toMatch(/https?:|`|\$[A-Z]|\b(?:install|download|npm)\b/i);
});
