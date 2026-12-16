// Settings → "USDA API key" (D49): paste, show/hide, Test. Stored on this
// phone only, never in a backup.
import { useEffect, useState } from 'react';
import { db } from '../db';
import { getUsdaKey, setUsdaKey } from '../food/store';
import { testUsdaKey, USDA_SIGNUP_URL } from '../food/usda';

export function UsdaKeySection() {
  const [key, setKey] = useState('');
  const [saved, setSaved] = useState('');
  const [show, setShow] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    getUsdaKey(db).then((k) => {
      setKey(k);
      setSaved(k);
    });
  }, []);

  const save = async (value = key) => {
    await setUsdaKey(db, value);
    setSaved(value.trim());
  };

  const paste = () => {
    // Must run inside the tap (iOS).
    navigator.clipboard.readText().then(
      async (t) => {
        const v = t.trim();
        setKey(v);
        await save(v);
        setStatus(null);
      },
      () => setStatus({ ok: false, text: 'Couldn’t read the clipboard. Long-press the field and choose Paste.' }),
    );
  };

  const test = async () => {
    setTesting(true);
    setStatus(null);
    if (key.trim() !== saved) await save();
    const err = await testUsdaKey(key);
    setStatus(err ? { ok: false, text: err } : { ok: true, text: 'Key works.' });
    setTesting(false);
  };

  return (
    <>
      <h2>USDA API key</h2>
      <section className="card">
        <p className="muted small-text">
          Food search uses USDA FoodData Central. Get a free key at{' '}
          <a className="text-link" href={USDA_SIGNUP_URL} target="_blank" rel="noreferrer">
            fdc.nal.usda.gov/api-key-signup
          </a>{' '}
          (it arrives by email), then paste it here. It stays on this phone and is never put in a backup.
        </p>
        <div className="key-row">
          <input
            className="text mono"
            type={show ? 'text' : 'password'}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder="Paste your key"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            onBlur={() => key.trim() !== saved && save()}
            aria-label="USDA API key"
          />
          <button className="button secondary small" onClick={() => setShow(!show)}>
            {show ? 'Hide' : 'Show'}
          </button>
        </div>
        <div className="button-row">
          <button className="button secondary small" onClick={paste}>
            Paste
          </button>
          <button className="button primary small" onClick={test} disabled={testing || !key.trim()}>
            {testing ? 'Testing…' : 'Test'}
          </button>
          {saved && (
            <button
              className="button danger-text small"
              onClick={async () => {
                setKey('');
                await save('');
                setStatus(null);
              }}
            >
              Remove
            </button>
          )}
        </div>
        {status && <p className={status.ok ? 'success' : 'error'}>{status.text}</p>}
      </section>
    </>
  );
}
