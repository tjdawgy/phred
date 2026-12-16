import { useCallback, useEffect, useState } from 'react';
import { db } from '../db';
import { JsonBox } from './JsonBox';
import { errorText, fetchSamples, listTools, resetConnection, type SampleResult } from './mcp';
import { disconnect, finishSignIn, getPending, startSignIn } from './oauth';
import { parseCodeInput } from './pkce';
import type { ToolInfo } from './samples';
import { loadTokens, type StoredTokens } from './tokens';

export default function CorosSection() {
  const [tokens, setTokens] = useState<StoredTokens | null>(null);
  const [hasPending, setHasPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [codeText, setCodeText] = useState('');
  const [tools, setTools] = useState<ToolInfo[] | null>(null);
  const [samples, setSamples] = useState<SampleResult[]>([]);

  const refresh = useCallback(async () => {
    setTokens(await loadTokens(db));
    setHasPending((await getPending(db)) !== null);
  }, []);

  useEffect(() => {
    refresh();
    // The callback page may have finished sign-in in another tab.
    const onVisible = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refresh]);

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy('');
      await refresh();
    }
  }

  const onConnect = () =>
    run('Opening COROS sign-in…', async () => {
      const url = await startSignIn(db);
      location.href = url;
    });

  const onPasteCode = () => {
    navigator.clipboard.readText().then(
      (t) => setCodeText(t.trim()),
      (err) => setError(`Couldn't read the clipboard: ${String(err)}. Long-press the field and choose Paste.`),
    );
  };

  const onFinish = () =>
    run('Finishing sign-in…', async () => {
      const parsed = parseCodeInput(codeText);
      if (!parsed) throw new Error('Paste the code first.');
      await finishSignIn(db, parsed.code, parsed.state);
      setCodeText('');
    });

  const onDisconnect = () =>
    run('Disconnecting…', async () => {
      await resetConnection();
      await disconnect(db);
      setTools(null);
      setSamples([]);
    });

  const onListTools = () =>
    run('Listing tools…', async () => {
      setTools(await listTools(db));
    });

  const onFetchSamples = () =>
    run('Fetching samples…', async () => {
      setSamples([]);
      await fetchSamples(db, (r) => setSamples((prev) => [...prev, r]));
    });

  const status = error ? 'Error' : tokens ? 'Connected' : 'Not connected';

  return (
    <>
      <h2>COROS Connection Test</h2>
      <section className={`card${error ? ' danger' : ''}`}>
        <dl>
          <dt>Status</dt>
          <dd>
            <strong>{status}</strong>
          </dd>
          {tokens && (
            <>
              <dt>Token expires</dt>
              <dd>{tokens.expiresAt ? new Date(tokens.expiresAt).toLocaleString() : 'unknown'}</dd>
              <dt>Refresh token</dt>
              <dd>{tokens.refreshToken ? 'saved' : 'none'}</dd>
            </>
          )}
        </dl>
        {error && <p className="error mono">{error}</p>}
        {busy && <p className="muted">{busy}</p>}
      </section>

      {!tokens && (
        <button className="button primary" onClick={onConnect} disabled={!!busy}>
          Connect COROS
        </button>
      )}

      {!tokens && hasPending && (
        <section className="card">
          <label htmlFor="coros-code">
            Signed in but ended up in Safari? Copy the code there, then paste it here:
          </label>
          <input
            id="coros-code"
            className="text"
            value={codeText}
            onChange={(e) => setCodeText(e.target.value)}
            placeholder="Authorization code"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
          <button className="button secondary" onClick={onPasteCode} disabled={!!busy}>
            Paste code
          </button>
          <button className="button primary" onClick={onFinish} disabled={!!busy || codeText.trim() === ''}>
            Finish sign-in
          </button>
        </section>
      )}

      {tokens && (
        <>
          <button className="button primary" onClick={onListTools} disabled={!!busy}>
            List COROS tools
          </button>
          <button className="button primary" onClick={onFetchSamples} disabled={!!busy}>
            Fetch samples
          </button>
        </>
      )}

      {tools && (
        <>
          <h3>COROS tools ({tools.length})</h3>
          <JsonBox title="All tools as JSON (with parameters)" data={tools} />
          {tools.map((t) => (
            <section className="card small" key={t.name}>
              <strong className="mono">{t.name}</strong>
              <div className="muted">{t.description || '(no description)'}</div>
            </section>
          ))}
        </>
      )}

      {samples.length > 0 && (
        <>
          <h3>Samples</h3>
          <JsonBox title="All samples as JSON" data={samples} />
          {samples.map((s, i) => (
            <JsonBox key={i} title={`${s.label} · ${s.tool}`} data={{ tool: s.tool, arguments: s.args, result: s.data }} ok={s.ok} />
          ))}
        </>
      )}

      {tokens && (
        <button className="button destructive-outline" onClick={onDisconnect} disabled={!!busy}>
          Disconnect
        </button>
      )}
    </>
  );
}
