import { useState } from 'react';

/** A collapsible box showing raw JSON, with a Copy button. */
export function JsonBox({ title, data, ok = true }: { title: string; data: unknown; ok?: boolean }) {
  const [copied, setCopied] = useState('');
  const text = JSON.stringify(data, null, 2);

  function copy() {
    navigator.clipboard.writeText(text).then(
      () => setCopied('Copied!'),
      (err) => setCopied(`Copy failed: ${String(err)}`),
    );
    setTimeout(() => setCopied(''), 2500);
  }

  return (
    <details className={`card json${ok ? '' : ' danger'}`}>
      <summary>
        {ok ? '' : '⚠️ '}
        {title}
      </summary>
      <button className="button secondary small" onClick={copy}>
        {copied || 'Copy'}
      </button>
      <pre className="mono">{text}</pre>
    </details>
  );
}
