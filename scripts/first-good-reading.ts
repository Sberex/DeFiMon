/**
 * Reads through the first server, and asks the next one only when that reading failed as a whole or for one position.
 * When none is without errors, the reading with the fewest is kept. No other server is asked once `late` says so.
 */
export async function firstGoodReading<T extends { status: string }>(origins: string[], read: (origin: string) => Promise<T[]>, failed: (error: unknown) => T[], late: () => boolean = () => false): Promise<T[]> {
  const errors = (rows: T[]) => rows.filter(r => r.status === 'error').length;
  let best: T[] | undefined;
  for (const origin of origins) {
    if (best && late()) break;
    const rows = await read(origin).catch(failed);
    if (!best || errors(rows) < errors(best)) best = rows;
    if (!errors(best)) break;
  }
  return best ?? failed(new Error('No server is set'));
}
