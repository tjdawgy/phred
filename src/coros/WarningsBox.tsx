import { useState } from 'react';
import type { SyncWarning } from './sync';
import { groupWarnings, warningsToText } from './warnings';

/** "Couldn't read" warnings from the last sync, grouped by type, with Copy all. */
export function WarningsBox({ warnings }: { warnings: SyncWarning[] }) {
  const [copied, setCopied] = useState('');
  if (warnings.length === 0) return null;

  function copyAll() {
    navigator.clipboard.writeText(warningsToText(warnings)).then(
      () => setCopied('Copied!'),
      (err) => setCopied(`Copy failed: ${String(err)}`),
    );
    setTimeout(() => setCopied(''), 2500);
  }

  return (
    <details className="card json danger">
      <summary>
        ⚠️ Couldn't read {warnings.length} item{warnings.length === 1 ? '' : 's'} in the last sync
      </summary>
      <button className="button secondary small" onClick={copyAll}>
        {copied || 'Copy all warnings'}
      </button>
      {groupWarnings(warnings).map((g) => (
        <details className="bad" key={g.label}>
          <summary>
            {g.label} ×{g.count}
          </summary>
          {g.items.map((w, i) => (
            <div key={i}>
              <div className="muted">{w.date ?? 'no date'}</div>
              <pre className="mono">{w.raw}</pre>
            </div>
          ))}
        </details>
      ))}
    </details>
  );
}
