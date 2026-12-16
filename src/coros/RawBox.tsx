import { useState } from 'react';

/** A collapsible box showing raw text (or JSON), with a Copy button. */
export function RawBox({ title, text }: { title: string; text: string }) {
  const [copied, setCopied] = useState('');

  function copy() {
    navigator.clipboard.writeText(text).then(
      () => setCopied('Copied!'),
      (err) => setCopied(`Copy failed: ${String(err)}`),
    );
    setTimeout(() => setCopied(''), 2500);
  }

  return (
    <details className="card json">
      <summary>{title}</summary>
      <button className="button secondary small" onClick={copy}>
        {copied || 'Copy'}
      </button>
      <pre className="mono">{text}</pre>
    </details>
  );
}
