import { useState, type ReactNode } from 'react';

/** A long table shows its first rows, and the rest on one press. A table a few rows longer is shown whole. */
export function useFirstRows<T>(rows: T[], columns: number, first = 10): { shown: T[]; more: ReactNode } {
  const [all, setAll] = useState(false);
  if (all || rows.length <= first + 3) return { shown: rows, more: null };
  return { shown: rows.slice(0, first), more: <tr className="position-more"><td colSpan={columns}><button type="button" className="secondary" onClick={() => setAll(true)}>Show {(rows.length - first).toLocaleString('en-US')} more</button></td></tr> };
}
