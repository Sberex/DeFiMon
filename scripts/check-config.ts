import { readFileSync } from 'node:fs';

// Validate server configuration before producing a deployable build. TypeScript
// alone does not parse JSON files loaded with readFileSync at runtime.
const files = ['token-matches.json', 'evm-chains.json', 'config.json'];
try {
  for (const file of files) {
    try {
      const value = JSON.parse(readFileSync(new URL(`../config/${file}`, import.meta.url), 'utf8'));
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a JSON object.');
    } catch (error) {
      throw new Error(`Invalid config/${file}: ${error instanceof Error ? error.message : 'Unable to read JSON.'}`);
    }
  }
  const { configProblems, withoutCategory } = await import('../server/config-check.js');
  const settings = JSON.parse(readFileSync(new URL('../config/config.json', import.meta.url), 'utf8'));
  const problems = [...configProblems(settings), ...withoutCategory(settings).map(name => `${name} stands under no category`)];
  if (problems.length) throw new Error(`Invalid config/config.json: ${problems.join('. ')}`);
  await import('../src/app-config.js');
  const { configuredTokenRegistry } = await import('../server/token-registry.js');
  // Reading them checks every protocol description (config/protocols/*.json) and stops at the first invalid one.
  const { protocolDescriptions } = await import('../server/protocol-descriptions.js');
  console.log(`Configuration valid: ${Object.keys(configuredTokenRegistry).length} token groups; ${protocolDescriptions.length} protocol descriptions; EVM networks and contract identities checked.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Configuration validation failed.');
  process.exitCode = 1;
}
