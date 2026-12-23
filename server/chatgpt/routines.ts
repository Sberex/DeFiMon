import { readFileSync } from 'node:fs';
/**
 * Ready-made routines, such as "Morning check". Their text is written once, as skills of the Claude plugin. The server offers the
 * same text as prompts, so people who added only the connector have them too.
 */
export interface Routine { name: string; title: string; description: string; text: string }
const titles = { 'morning-check': 'Morning check', 'monthly-review': 'Monthly review', 'before-you-borrow': 'Before you borrow' };
export const routines: Routine[] = Object.entries(titles).map(([name, title]) => {
  const [, head, body] = /^---\n([\s\S]+?)\n---\n([\s\S]+)$/.exec(readFileSync(new URL(`../../claude-plugin/skills/${name}/SKILL.md`, import.meta.url), 'utf8')) ?? [];
  const description = /^description: (.+)$/m.exec(head ?? '')?.[1];
  if (!body || !description) throw Error(`The routine ${name} has no text.`);
  return { name, title, description: description.split('. Use when')[0] + '.', text: body.trim() };
});
