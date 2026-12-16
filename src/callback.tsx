// The page COROS sends you back to after signing in: /phred/coros-callback/
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { db } from './db';
import { errorText, finishSignIn, getPending } from './coros/oauth';
import './styles.css';

type View =
  | { kind: 'working' }
  | { kind: 'done' }
  | { kind: 'copy'; code: string }
  | { kind: 'error'; message: string; code?: string };

function Callback() {
  const [view, setView] = useState<View>({ kind: 'working' });
  const [copied, setCopied] = useState('');
  const home = import.meta.env.BASE_URL;

  useEffect(() => {
    (async () => {
      const params = new URLSearchParams(location.search);
      const code = params.get('code');
      const state = params.get('state');
      const err = params.get('error');
      if (err) {
        setView({ kind: 'error', message: `COROS said: ${err}${params.get('error_description') ? ' – ' + params.get('error_description') : ''}` });
        return;
      }
      if (!code) {
        setView({ kind: 'error', message: 'No authorization code in the address.' });
        return;
      }
      const pending = await getPending(db).catch(() => null);
      if (!pending || pending.state !== state) {
        // Opened in Safari (separate storage from the home-screen app).
        setView({ kind: 'copy', code });
        return;
      }
      try {
        await finishSignIn(db, code, state);
        history.replaceState(null, '', location.pathname); // hide the used code
        setView({ kind: 'done' });
      } catch (e) {
        setView({ kind: 'error', message: errorText(e), code });
      }
    })();
  }, []);

  function copy(code: string) {
    navigator.clipboard.writeText(code).then(
      () => setCopied('Copied! Now open Phred.'),
      (e) => setCopied(`Copy failed: ${String(e)}. Select the code and copy it.`),
    );
  }

  return (
    <main>
      <h1>COROS sign-in</h1>
      {view.kind === 'working' && <p>Finishing sign-in…</p>}
      {view.kind === 'done' && (
        <section className="card">
          <p>
            <strong>Connected to COROS.</strong>
          </p>
          <a className="button primary" href={`${home}#/settings`}>
            Back to Phred
          </a>
        </section>
      )}
      {view.kind === 'copy' && (
        <section className="card">
          <p>
            This page opened outside the Phred app, so it can't finish sign-in here. Copy the code, open{' '}
            <strong>Phred</strong> from your home screen, and tap the gear icon, then <strong>Paste code</strong>.
          </p>
          <p className="mono code">{view.code}</p>
          <button className="button primary big" onClick={() => copy(view.code)}>
            {copied || 'Copy code'}
          </button>
          <p className="muted">The code expires in a few minutes.</p>
        </section>
      )}
      {view.kind === 'error' && (
        <section className="card danger">
          <p className="error mono">{view.message}</p>
          {view.code && (
            <button className="button secondary" onClick={() => copy(view.code!)}>
              {copied || 'Copy code'}
            </button>
          )}
          <a className="button secondary" href={`${home}#/settings`}>
            Back to Phred
          </a>
        </section>
      )}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Callback />
  </StrictMode>,
);
