import { expect, it } from 'vitest';
import config from '../config/config.json' with { type: 'json' };
import { configProblems, withoutCategory } from '../server/config-check';

it('explains every setting of config.json and holds no number that would stop DeFiMon', () => {
  expect(configProblems(config)).toEqual([]);
});
it('puts every group under a category', () => {
  expect(withoutCategory(config)).toEqual([]);
  expect(withoutCategory({ early: {}, '// ===== 1. RISK =====': 'Text', late: {} })).toEqual(['early']);
});
it('names a setting without an explanation, and an explanation without its setting', () => {
  expect(configProblems({ '// a': 'Group', a: { b: 1 } })).toEqual(['a.b has no explanation. Add a line "// b" above it']);
  expect(configProblems({ '//': 'About the file', '// gone': 'Old text' })).toEqual(['// gone explains a setting that is not there']);
  expect(configProblems({ '// a': ' ', a: 1 })).toEqual(['// a must be a text that explains the setting']);
});
it('refuses numbers that would stop a part of DeFiMon', () => {
  const problem = (name: string, value: unknown) => configProblems({ [`// ${name}`]: 'Text', [name]: value });
  for (const [name, value] of [['searchesAtOnce', 0], ['searchesAtOnce', 1.5], ['cacheMinutes', 0], ['minimumUsd', -1], ['minimumUsd', '100'], ['healthFactorBelow', 1], ['requestsPerTenMinutes', 834], ['expiryHours', [48, 0]]] as const) expect(problem(name, value), name).toHaveLength(1);
  for (const [name, value] of [['reuseMinutes', 0], ['minimumUsd', 0], ['mostPassedOnTimes', 1.5], ['healthFactorBelow', 1.02], ['requestsPerTenMinutes', 833], ['ethereum', false]] as const) expect(problem(name, value), name).toEqual([]);
});
it('takes a real date for a day, and no other text', () => {
  const problem = (value: unknown) => configProblems({ '// crashDay': 'Text', crashDay: value });
  expect(problem('2025-10-10')).toEqual([]); for (const wrong of ['10 October 2025', '2025-13-10', '']) expect(problem(wrong)).toEqual(['crashDay must be a date such as 2025-10-10']);
});
