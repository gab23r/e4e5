/**
 * Backup of everything this device holds for the app, in one file: every table of the app's
 * database (repertoires, chapters, moves, training cards and their history, games…) and the
 * settings kept in localStorage. Restored on another device or another address of the app (the
 * browser keeps the data per address: moving from gab23r.github.io to mansuba.app starts empty).
 * The statistics files are not in it (downloaded again in Paramètres).
 */
import { localDb } from './db';

// Storage names (this format, localStorage keys, databases) keep the app's former name e4e5:
// invisible, and backups made before the rename restore as they are.
const FORMAT = 'e4e5-backup';
const VERSION = 1;

interface Table {
  columns: string[];
  rows: unknown[][];
}
export interface Backup {
  format: typeof FORMAT;
  version: number;
  exportedAt: string;
  /** The migrations applied to the database exported (its schema). */
  migrations: string[];
  tables: Record<string, Table>;
  localStorage: Record<string, string>;
}

/** Blobs (none today) as base64, so that the file stays JSON. */
const encode = (v: unknown) => (v instanceof Uint8Array ? { $b64: btoa(String.fromCharCode(...v)) } : v);
const decode = (v: unknown) =>
  v && typeof v === 'object' && '$b64' in v ? Uint8Array.from(atob((v as { $b64: string }).$b64), (c) => c.charCodeAt(0)) : v;

async function tableNames(): Promise<string[]> {
  const { sql } = await localDb();
  const rows = (await sql("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> '__local_migrations' ORDER BY name", [], 'all')) as [string][];
  return rows.map((r) => r[0]);
}

async function columnsOf(table: string): Promise<string[]> {
  const { sql } = await localDb();
  // PRAGMA table_info: cid, name, type, notnull, dflt_value, pk.
  return ((await sql(`PRAGMA table_info("${table}")`, [], 'all')) as unknown[][]).map((r) => String(r[1]));
}

export async function exportBackup(): Promise<Backup> {
  const { sql } = await localDb();
  const migrations = ((await sql('SELECT tag FROM __local_migrations ORDER BY tag', [], 'all')) as [string][]).map((r) => r[0]);
  const tables: Record<string, Table> = {};
  for (const name of await tableNames()) {
    const columns = await columnsOf(name);
    const rows = (await sql(`SELECT ${columns.map((c) => `"${c}"`).join(', ')} FROM "${name}"`, [], 'all')) as unknown[][];
    tables[name] = { columns, rows: rows.map((r) => r.map(encode)) };
  }
  const storage: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)!;
    storage[key] = localStorage.getItem(key)!;
  }
  return { format: FORMAT, version: VERSION, exportedAt: new Date().toISOString(), migrations, tables, localStorage: storage };
}

/** The backup as a file downloaded by the browser (mansuba-sauvegarde-2026-12-12.json). */
export async function downloadBackup(): Promise<void> {
  const backup = await exportBackup();
  const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `mansuba-sauvegarde-${backup.exportedAt.slice(0, 10)}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Reads a backup file; throws a French message when it is not one this version can restore. */
export function parseBackup(text: string): Backup {
  let data: Backup;
  try {
    data = JSON.parse(text) as Backup;
  } catch {
    throw new Error('Ce fichier n’est pas une sauvegarde mansuba.');
  }
  if (data?.format !== FORMAT || typeof data.tables !== 'object') throw new Error('Ce fichier n’est pas une sauvegarde mansuba.');
  if (data.version > VERSION) throw new Error('Sauvegarde faite par une version plus récente de l’app : mettez l’app à jour.');
  return data;
}

/**
 * Replaces everything on this device by the backup (in one transaction: on an error nothing is
 * changed), then the settings. The columns are matched by name: a backup made before a
 * migration leaves the new columns at their default.
 */
export async function restoreBackup(backup: Backup): Promise<void> {
  const { sql } = await localDb();
  const applied = new Set(((await sql('SELECT tag FROM __local_migrations', [], 'all')) as [string][]).map((r) => r[0]));
  if (backup.migrations.some((tag) => !applied.has(tag))) throw new Error('Sauvegarde faite par une version plus récente de l’app : mettez l’app à jour.');

  const names = await tableNames();
  await sql('PRAGMA foreign_keys = OFF', [], 'run');
  await sql('BEGIN', [], 'run');
  try {
    for (const name of names) await sql(`DELETE FROM "${name}"`, [], 'run');
    for (const name of names) {
      const table = backup.tables[name];
      if (!table?.rows.length) continue;
      const here = new Set(await columnsOf(name));
      const keep = table.columns.map((c, i) => [c, i] as const).filter(([c]) => here.has(c));
      if (!keep.length) continue;
      const cols = keep.map(([c]) => `"${c}"`).join(', ');
      const one = `(${keep.map(() => '?').join(', ')})`;
      // Several rows per statement, under SQLite's limit of bound parameters.
      const per = Math.max(1, Math.min(500, Math.floor(30_000 / keep.length)));
      for (let i = 0; i < table.rows.length; i += per) {
        const chunk = table.rows.slice(i, i + per);
        await sql(
          `INSERT INTO "${name}" (${cols}) VALUES ${chunk.map(() => one).join(', ')}`,
          chunk.flatMap((row) => keep.map(([, k]) => decode(row[k]))),
          'run',
        );
      }
    }
    await sql('COMMIT', [], 'run');
  } catch (e) {
    await sql('ROLLBACK', [], 'run').catch(() => {});
    throw e;
  } finally {
    await sql('PRAGMA foreign_keys = ON', [], 'run');
  }
  localStorage.clear();
  for (const [key, value] of Object.entries(backup.localStorage ?? {})) localStorage.setItem(key, value);
}
