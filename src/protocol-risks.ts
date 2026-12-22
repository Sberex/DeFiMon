import type { ProtocolRisk } from '../server/protocol-descriptions.js';
/**
 * The three risk facts of every protocol description (config/protocols/*.json), by the names the app shows. Only the
 * name and the facts are loaded, not the addresses.
 */
const names = import.meta.glob<string>('../config/protocols/*.json', { eager: true, import: 'name' }), risks = import.meta.glob<ProtocolRisk>('../config/protocols/*.json', { eager: true, import: 'risk' });
const byName = new Map(Object.entries(risks).flatMap(([file, risk]) => [names[file]!, ...(risk.alsoNamed ?? [])].map(name => [name.toLowerCase(), risk] as const)));
/** Null when the protocol or issuer has no description. */
export const protocolRisk = (name: string): ProtocolRisk | null => byName.get(name.toLowerCase()) ?? null;
