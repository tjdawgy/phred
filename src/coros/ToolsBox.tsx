// Settings: the tools the COROS server offered at the last sync (MCP tools/list).
import { useEffect, useState } from 'react';
import { db } from '../db';
import { ALLOWED_COROS_TOOLS } from './allowlist';
import { latestRawReport } from './rawReport';
import { RawBox } from './RawBox';
import { KEYS, getSetting, type CorosToolList } from './tokens';

/** The list as text: one tool per line, with its read-only hint and whether Phred may call it. */
export function toolListText(list: CorosToolList): string {
  const lines = list.tools.map((t) => {
    const hint = t.readOnly === true ? 'read-only' : t.readOnly === false ? 'changes data' : 'not marked';
    return `${t.name} · ${hint}${ALLOWED_COROS_TOOLS.has(t.name) ? ' · Phred may call' : ''}`;
  });
  return [`COROS tools/list, ${list.at} (${list.tools.length} tools)`, ...lines].join('\n');
}

export function ToolsBox({ version }: { version: number }) {
  const [list, setList] = useState<CorosToolList | null>(null);
  useEffect(() => {
    getSetting<CorosToolList>(db, KEYS.tools).then((l) => setList(l ?? null));
  }, [version]);
  if (!list) return null;
  return <RawBox title={`COROS tools (${list.tools.length})`} text={toolListText(list)} />;
}

/** Settings: the newest raw reply of each daily / account tool, with Copy. */
export function LatestRawBox({ version }: { version: number }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    db.corosRaw.toArray().then((rows) => setText(rows.length ? latestRawReport(rows) : null));
  }, [version]);
  if (!text) return null;
  return <RawBox title="Latest raw COROS replies (daily data, EvoLab…)" text={text} />;
}
