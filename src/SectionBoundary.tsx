import React from 'react';
import { isStaleChunkError } from './wallet-route';

/**
 * Keeps one section's loading failure inside that section. Without it a missing section
 * file (after a new deploy) unmounts the whole app and the loaded wallet disappears.
 */
export class SectionBoundary extends React.Component<{ name: string; children: React.ReactNode }, { error: unknown }> {
  state: { error: unknown } = { error: null };
  static getDerivedStateFromError(error: unknown) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    const updated = isStaleChunkError(this.state.error);
    return <div className="notice section-error" role="alert">
      <strong>{updated ? `${this.props.name} could not open because DeFiMon was updated.` : `${this.props.name} could not be displayed.`}</strong>
      <p>{updated ? 'Reload to get the new version. The loaded wallet and this section are kept in the page address and are checked again after reloading.' : 'Other sections still work. Reload to try again; the loaded wallet is kept in the page address.'}</p>
      <button type="button" className="secondary" onClick={() => window.location.reload()}>Reload page</button>
    </div>;
  }
}
