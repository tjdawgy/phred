import Dexie, { type EntityTable } from 'dexie';
import type { ParsedSample } from './parser';

export interface ImportRecord {
  id?: number;
  importedAt: string; // ISO 8601 with offset
  rawText: string;
  lineCount: number;
  addedCount: number;
  duplicateCount: number;
  errorCount: number;
}

export interface HealthSample extends ParsedSample {
  id?: number;
  importId: number;
  dedupeKey: string;
}

export class HealthDB extends Dexie {
  imports!: EntityTable<ImportRecord, 'id'>;
  healthSamples!: EntityTable<HealthSample, 'id'>;

  constructor(name = 'health') {
    super(name);
    // Version 1. Never edit this block once shipped: add db.version(2) instead.
    this.version(1).stores({
      imports: '++id, importedAt',
      healthSamples: '++id, type, start, end, source, importId, &dedupeKey',
    });
  }
}

export const db = new HealthDB();
