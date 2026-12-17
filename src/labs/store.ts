// Labs (D53–D56): Dexie reads and writes, the import (one transaction, with Undo), change event.
import { useEffect, useState } from 'react';
import type { HealthDB, LabMarker, LabPanel, LabResult, LabSettings, PrepItem } from '../db';
import { isoWithOffset } from '../util/time';
import { findMarker, type ImportPlan, type LabsState } from './import';
import { DEFAULT_PREP_ITEMS, markerKey, parseRangeText, parseValue } from './labs';

const EVENT = 'phred:labs-changed';
export const LABS_EVENT = EVENT;
const notify = () => typeof window !== 'undefined' && window.dispatchEvent(new Event(EVENT));

const SETTINGS_ID = 'main';

const labTables = (db: HealthDB) => [db.labMarkers, db.labPanels, db.labResults];

export async function loadLabSettings(db: HealthDB): Promise<LabSettings> {
  const row = await db.labSettings.get(SETTINGS_ID);
  return row ?? { id: SETTINGS_ID, nextDrawDate: null, prepItems: DEFAULT_PREP_ITEMS.map((i) => ({ ...i })), updatedAt: '' };
}

export interface LabsData extends LabsState {
  settings: LabSettings;
}

export async function loadLabs(db: HealthDB): Promise<LabsData> {
  const [markers, panels, results, settings] = await Promise.all([
    db.labMarkers.toArray(),
    db.labPanels.toArray(),
    db.labResults.toArray(),
    loadLabSettings(db),
  ]);
  return { markers, panels, results, settings };
}

/** Labs data, reloaded when it changes. */
export function useLabs(db: HealthDB, version = 0): LabsData | null {
  const [data, setData] = useState<LabsData | null>(null);
  useEffect(() => {
    const load = () => loadLabs(db).then(setData);
    load();
    window.addEventListener(EVENT, load);
    return () => window.removeEventListener(EVENT, load);
  }, [db, version]);
  return data;
}

// ---- import
export interface ImportUndo {
  markerIds: number[];
  panelIds: number[];
  resultIds: number[];
  /** Results the import replaced (put back on Undo). */
  replaced: LabResult[];
  /** Existing panels as they were before the import filled in blank fields. */
  panelsBefore: LabPanel[];
}

const nextSortOrder = (markers: LabMarker[]) => markers.reduce((m, x) => Math.max(m, x.sortOrder), 0) + 1;

/** Runs the plan in ONE transaction: markers, panels, results (replacing same panel + marker). */
export async function applyImport(db: HealthDB, plan: ImportPlan, now = new Date()): Promise<ImportUndo> {
  const stamp = isoWithOffset(now);
  const undo: ImportUndo = { markerIds: [], panelIds: [], resultIds: [], replaced: [], panelsBefore: [] };
  await db.transaction('rw', labTables(db), async () => {
    const markers = await db.labMarkers.toArray();
    let order = nextSortOrder(markers);
    for (const p of plan.panels) {
      let panelId = p.existingId;
      const existing = panelId != null ? await db.labPanels.get(panelId) : undefined;
      if (existing) {
        undo.panelsBefore.push({ ...existing });
        await db.labPanels.put({
          ...existing,
          orderedBy: existing.orderedBy || p.orderedBy,
          fasting: existing.fasting ?? p.fasting,
          updatedAt: stamp,
        });
      } else {
        panelId = (await db.labPanels.add({
          date: p.date,
          lab: p.lab,
          orderedBy: p.orderedBy,
          fasting: p.fasting,
          notes: '',
          source: 'import',
          createdAt: stamp,
          updatedAt: stamp,
        })) as number;
        undo.panelIds.push(panelId);
      }
      for (const row of p.rows) {
        let marker = findMarker(markers, row.marker);
        if (!marker) {
          marker = {
            key: markerKey(row.marker),
            name: row.marker,
            category: row.category,
            unit: row.unit,
            tracked: row.tracked === true,
            sortOrder: order++,
            createdAt: stamp,
            updatedAt: stamp,
          };
          marker.id = (await db.labMarkers.add(marker)) as number;
          markers.push(marker);
          undo.markerIds.push(marker.id);
        }
        const old = await db.labResults.where('[panelId+markerId]').equals([panelId!, marker.id!]).first();
        const result: LabResult = {
          panelId: panelId!,
          markerId: marker.id!,
          value: row.value.value,
          valueText: row.value.valueText,
          comparator: row.value.comparator,
          unit: row.unit || marker.unit,
          refLow: row.refLow,
          refHigh: row.refHigh,
          refText: row.refText,
          optimalLow: row.optimalLow,
          optimalHigh: row.optimalHigh,
          source: 'import',
          createdAt: old?.createdAt ?? stamp,
          updatedAt: stamp,
        };
        if (old) {
          undo.replaced.push({ ...old });
          await db.labResults.put({ ...result, id: old.id });
        } else undo.resultIds.push((await db.labResults.add(result)) as number);
      }
    }
  });
  notify();
  return undo;
}

/** Undo an import, in one transaction: everything it added goes, everything it replaced comes back. */
export async function undoImport(db: HealthDB, undo: ImportUndo): Promise<void> {
  await db.transaction('rw', labTables(db), async () => {
    await db.labResults.bulkDelete(undo.resultIds);
    if (undo.replaced.length) await db.labResults.bulkPut(undo.replaced);
    if (undo.panelsBefore.length) await db.labPanels.bulkPut(undo.panelsBefore);
    await db.labPanels.bulkDelete(undo.panelIds);
    await db.labMarkers.bulkDelete(undo.markerIds);
  });
  notify();
}

// ---- panels
export type PanelInput = Pick<LabPanel, 'date' | 'lab' | 'orderedBy' | 'fasting' | 'notes'>;

export async function savePanel(db: HealthDB, id: number | null, input: PanelInput, now = new Date()): Promise<number> {
  const stamp = isoWithOffset(now);
  let out: number;
  if (id != null) {
    const row = await db.labPanels.get(id);
    if (!row) throw new Error('That panel no longer exists.');
    await db.labPanels.put({ ...row, ...input, updatedAt: stamp });
    out = id;
  } else out = (await db.labPanels.add({ ...input, source: 'manual', createdAt: stamp, updatedAt: stamp })) as number;
  notify();
  return out;
}

export interface DeletedPanel {
  panel: LabPanel;
  results: LabResult[];
}

/** Deletes a panel and its results (one transaction). Returns them for Undo. */
export async function deletePanel(db: HealthDB, id: number): Promise<DeletedPanel | null> {
  let out: DeletedPanel | null = null;
  await db.transaction('rw', labTables(db), async () => {
    const panel = await db.labPanels.get(id);
    if (!panel) return;
    const results = await db.labResults.where('panelId').equals(id).toArray();
    await db.labResults.bulkDelete(results.map((r) => r.id!));
    await db.labPanels.delete(id);
    out = { panel, results };
  });
  notify();
  return out;
}

export async function restorePanel(db: HealthDB, d: DeletedPanel): Promise<void> {
  await db.transaction('rw', labTables(db), async () => {
    await db.labPanels.put(d.panel);
    if (d.results.length) await db.labResults.bulkPut(d.results);
  });
  notify();
}

// ---- results
export interface ResultInput {
  /** An existing marker, or a new one by name. */
  markerId: number | null;
  newMarker?: { name: string; category: string };
  valueText: string;
  unit: string;
  refLow: number | null;
  refHigh: number | null;
  refText: string;
  optimalLow: number | null;
  optimalHigh: number | null;
}

/**
 * Saves a result (add, or edit with `id`). A new marker name that matches an
 * existing marker (by key or name) uses that marker. If the panel already has
 * a result for the marker, that one is replaced (the screen asks first).
 * Returns what was replaced (for Undo) and the saved id.
 */
export async function saveResult(
  db: HealthDB,
  panelId: number,
  id: number | null,
  input: ResultInput,
  now = new Date(),
): Promise<{ id: number; before: LabResult | null; replaced: LabResult | null; newMarkerId: number | null }> {
  const stamp = isoWithOffset(now);
  let out = { id: 0, before: null as LabResult | null, replaced: null as LabResult | null, newMarkerId: null as number | null };
  await db.transaction('rw', labTables(db), async () => {
    let markerId = input.markerId;
    if (markerId == null) {
      const name = input.newMarker?.name.trim().replace(/\s+/g, ' ') ?? '';
      if (!markerKey(name)) throw new Error('Type a marker name.');
      const markers = await db.labMarkers.toArray();
      const found = findMarker(markers, name);
      if (found) markerId = found.id!;
      else {
        markerId = (await db.labMarkers.add({
          key: markerKey(name),
          name,
          category: input.newMarker?.category.trim() ?? '',
          unit: input.unit.trim(),
          tracked: false,
          sortOrder: nextSortOrder(markers),
          createdAt: stamp,
          updatedAt: stamp,
        })) as number;
        out.newMarkerId = markerId;
      }
    }
    const before = id != null ? ((await db.labResults.get(id)) ?? null) : null;
    const clash = await db.labResults.where('[panelId+markerId]').equals([panelId, markerId]).first();
    const replaced = clash && clash.id !== id ? clash : null;
    if (replaced) await db.labResults.delete(replaced.id!);
    const v = parseValue(input.valueText);
    let { refLow, refHigh } = input;
    const printed = parseRangeText(input.refText);
    if (printed && refLow == null && refHigh == null) {
      refLow = printed.low?.v ?? null;
      refHigh = printed.high?.v ?? null;
    }
    const row: LabResult = {
      panelId,
      markerId,
      value: v.value,
      valueText: v.valueText,
      comparator: v.comparator,
      unit: input.unit.trim(),
      refLow,
      refHigh,
      refText: input.refText.trim(),
      optimalLow: input.optimalLow,
      optimalHigh: input.optimalHigh,
      source: before?.source ?? 'manual',
      createdAt: before?.createdAt ?? stamp,
      updatedAt: stamp,
    };
    let savedId: number;
    if (before) {
      await db.labResults.put({ ...row, id: before.id });
      savedId = before.id!;
    } else savedId = (await db.labResults.add(row)) as number;
    out = { ...out, id: savedId, before, replaced };
  });
  notify();
  return out;
}

/** Undo of saveResult: puts back what it changed. */
export async function undoSaveResult(db: HealthDB, saved: Awaited<ReturnType<typeof saveResult>>): Promise<void> {
  await db.transaction('rw', labTables(db), async () => {
    if (saved.before) await db.labResults.put(saved.before);
    else await db.labResults.delete(saved.id);
    if (saved.replaced) await db.labResults.put(saved.replaced);
    if (saved.newMarkerId != null && (await db.labResults.where('markerId').equals(saved.newMarkerId).count()) === 0)
      await db.labMarkers.delete(saved.newMarkerId);
  });
  notify();
}

export async function deleteResult(db: HealthDB, id: number): Promise<LabResult | undefined> {
  const row = await db.labResults.get(id);
  await db.labResults.delete(id);
  notify();
  return row;
}

export async function restoreResult(db: HealthDB, row: LabResult): Promise<void> {
  const clash = await db.labResults.where('[panelId+markerId]').equals([row.panelId, row.markerId]).first();
  if (clash) return; // filled again meanwhile
  await db.labResults.put(row);
  notify();
}

// ---- markers
export async function setTracked(db: HealthDB, markerId: number, tracked: boolean): Promise<void> {
  await db.labMarkers.update(markerId, { tracked, updatedAt: isoWithOffset() });
  notify();
}

/** Renames / recategorizes a marker. Refuses a name another marker already has. */
export async function updateMarker(db: HealthDB, markerId: number, patch: { name: string; category: string; unit: string }): Promise<void> {
  const name = patch.name.trim().replace(/\s+/g, ' ');
  const key = markerKey(name);
  if (!key) throw new Error('Type a marker name.');
  await db.transaction('rw', db.labMarkers, async () => {
    const other = await db.labMarkers.where('key').equals(key).first();
    if (other && other.id !== markerId) throw new Error(`There's already a marker called ${other.name}.`);
    await db.labMarkers.update(markerId, { name, key, category: patch.category.trim(), unit: patch.unit.trim(), updatedAt: isoWithOffset() });
  });
  notify();
}

/** Deletes a marker that has no results. */
export async function deleteMarker(db: HealthDB, markerId: number): Promise<LabMarker | undefined> {
  let row: LabMarker | undefined;
  await db.transaction('rw', db.labMarkers, db.labResults, async () => {
    if ((await db.labResults.where('markerId').equals(markerId).count()) > 0) throw new Error('This marker has results.');
    row = await db.labMarkers.get(markerId);
    await db.labMarkers.delete(markerId);
  });
  notify();
  return row;
}

export async function restoreMarker(db: HealthDB, row: LabMarker): Promise<void> {
  if (await db.labMarkers.where('key').equals(row.key).first()) return;
  await db.labMarkers.put(row);
  notify();
}

// ---- next labs and prep
export async function saveLabSettings(db: HealthDB, patch: Partial<Pick<LabSettings, 'nextDrawDate' | 'prepItems'>>): Promise<void> {
  const cur = await loadLabSettings(db);
  await db.labSettings.put({ ...cur, ...patch, id: SETTINGS_ID, updatedAt: isoWithOffset() });
  notify();
}

/** Checks or unchecks a prep item for this draw date. */
export async function setPrepDone(db: HealthDB, itemId: string, draw: string, done: boolean): Promise<void> {
  const cur = await loadLabSettings(db);
  const prepItems: PrepItem[] = cur.prepItems.map((i) => (i.id === itemId ? { ...i, doneFor: done ? draw : null } : i));
  await saveLabSettings(db, { prepItems });
}
