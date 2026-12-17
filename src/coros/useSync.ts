// COROS connection + sync state, shared by every screen. Runs the auto-sync
// rule (on open / coming back to the front) whichever screen is showing.
import { useCallback, useEffect, useRef, useState } from 'react';
import { db } from '../db';
import { callCorosTool, callCorosToolContent, listCorosTools, resetConnection } from './mcp';
import { disconnect as clearConnection, errorText, finishSignIn, getPending, startSignIn } from './oauth';
import { parseCodeInput } from './pkce';
import { getSyncState, isNetworkError, reparseIfParsersChanged, runSync, shouldAutoSync, type SyncState } from './sync';
import { loadTokens, type StoredTokens } from './tokens';

export interface SyncController {
  tokens: StoredTokens | null;
  hasPending: boolean;
  sync: SyncState | null;
  progress: string;
  offline: boolean;
  error: string | null;
  /** Goes up whenever stored data may have changed; screens reload on it. */
  version: number;
  syncNow: () => Promise<void>;
  connect: () => Promise<void>;
  finishWithCode: (codeText: string) => Promise<void>;
  disconnect: () => Promise<void>;
  setError: (e: string | null) => void;
  /** Re-read connection and sync state (e.g. after a restore). */
  refresh: () => Promise<unknown>;
}

export function useSync(): SyncController {
  const [tokens, setTokens] = useState<StoredTokens | null>(null);
  const [hasPending, setHasPending] = useState(false);
  const [sync, setSync] = useState<SyncState | null>(null);
  const [progress, setProgress] = useState('');
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const syncing = useRef(false);

  const refresh = useCallback(async () => {
    const [t, pending, s] = await Promise.all([loadTokens(db), getPending(db), getSyncState(db)]);
    setTokens(t);
    setHasPending(pending !== null);
    setSync(s);
    setVersion((v) => v + 1);
    return { tokens: t, sync: s };
  }, []);

  const syncNow = useCallback(async () => {
    if (syncing.current) return;
    syncing.current = true;
    setError(null);
    setOffline(false);
    setProgress('Starting…');
    try {
      await runSync(db, (tool, args) => callCorosTool(db, tool, args), {
        onProgress: setProgress,
        listTools: () => listCorosTools(db),
        loadFit: async (w) => {
          const { browserFetchBytes, loadWorkoutFit } = await import('../training/fitLoad');
          return loadWorkoutFit(db, w, { call: (tool, args) => callCorosToolContent(db, tool, args), fetchBytes: browserFetchBytes });
        },
      });
    } catch (err) {
      if (!navigator.onLine || isNetworkError(err)) setOffline(true);
      else setError(errorText(err));
    } finally {
      syncing.current = false;
      setProgress('');
      await refresh();
    }
  }, [refresh]);

  /** On open (or coming back to the app): sync if it's been over an hour. */
  const maybeAutoSync = useCallback(async () => {
    const { tokens: t, sync: s } = await refresh();
    if (!t) return;
    if (!navigator.onLine) {
      setOffline(true);
      return;
    }
    if (shouldAutoSync(s, Date.now(), true)) syncNow();
  }, [refresh, syncNow]);

  useEffect(() => {
    navigator.storage?.persist?.().catch(() => {}); // ask iOS not to clear our data
    // After a parser update, re-read stored responses first (no network needed).
    reparseIfParsersChanged(db)
      .catch((err) => setError(`Re-reading stored COROS data failed: ${errorText(err)}`))
      .finally(() => maybeAutoSync());
    const onVisible = () => document.visibilityState === 'visible' && maybeAutoSync();
    const onOnline = () => setOffline(false);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, [maybeAutoSync]);

  const connect = useCallback(async () => {
    setError(null);
    try {
      location.href = await startSignIn(db);
    } catch (err) {
      setError(errorText(err));
    }
  }, []);

  const finishWithCode = useCallback(
    async (codeText: string) => {
      setError(null);
      try {
        const parsed = parseCodeInput(codeText);
        if (!parsed) throw new Error('Paste the code first.');
        await finishSignIn(db, parsed.code, parsed.state);
        await maybeAutoSync();
      } catch (err) {
        setError(errorText(err));
        await refresh();
        throw err;
      }
    },
    [maybeAutoSync, refresh],
  );

  const disconnect = useCallback(async () => {
    await resetConnection();
    await clearConnection(db);
    setError(null);
    await refresh();
  }, [refresh]);

  return { tokens, hasPending, sync, progress, offline, error, version, syncNow, connect, finishWithCode, disconnect, setError, refresh };
}

/** "just now", "5m ago", "3h ago", "2d ago". */
export function agoShort(iso: string | null, now = Date.now()): string {
  if (!iso) return 'never';
  const mins = Math.round((now - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  if (mins < 1440) return `${Math.round(mins / 60)}h ago`;
  return `${Math.round(mins / 1440)}d ago`;
}
