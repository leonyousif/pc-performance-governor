import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  getUserVersion,
  runMigrations,
  TELEMETRY_MIGRATIONS,
  type MigrationRunResult,
  type SqliteMigration,
} from "./migrations";

export const DEFAULT_BUSY_TIMEOUT_MS = 5000;

export type WalCheckpointMode = "PASSIVE" | "FULL" | "RESTART" | "TRUNCATE";

const ALLOWED_CHECKPOINT_MODES: ReadonlySet<WalCheckpointMode> = new Set([
  "PASSIVE",
  "FULL",
  "RESTART",
  "TRUNCATE",
]);

export interface OpenTelemetryDatabaseOptions {
  readonly busyTimeoutMs?: number;
  readonly readonly?: boolean;
  readonly migrations?: readonly SqliteMigration[];
}

export interface DatabasePragmas {
  readonly journalMode: string;
  readonly synchronous: number;
  readonly foreignKeys: boolean;
  readonly busyTimeoutMs: number;
  readonly tempStore: number;
}

export interface WalCheckpointResult {
  readonly busy: number;
  readonly log: number;
  readonly checkpointed: number;
}

export interface TelemetryDatabase {
  readonly db: Database;
  readonly dbPath: string;
  readonly isInMemory: boolean;
  readonly isReadonly: boolean;
  readonly migrationResult: MigrationRunResult | null;
  getSchemaVersion(): number;
  getPragmas(): DatabasePragmas;
  checkpoint(mode?: WalCheckpointMode): WalCheckpointResult;
  close(): void;
  [Symbol.dispose](): void;
}

function readSinglePragmaValue<T extends string | number>(db: Database, pragmaSql: string): T {
  const row = db.query<Record<string, T>, []>(pragmaSql).get();
  if (!row) {
    throw new Error(`SQLite returned no result for "${pragmaSql}"`);
  }
  const value = Object.values(row)[0];
  if (value === undefined) {
    throw new Error(`SQLite returned an empty row for "${pragmaSql}"`);
  }
  return value;
}

export function openTelemetryDatabase(
  dbPath: string,
  options: OpenTelemetryDatabaseOptions = {},
): TelemetryDatabase {
  const trimmedPath = dbPath.trim();
  if (trimmedPath.length === 0) {
    throw new Error("dbPath must be a non-empty file path or ':memory:'");
  }

  const busyTimeoutMs = options.busyTimeoutMs ?? DEFAULT_BUSY_TIMEOUT_MS;
  if (!Number.isInteger(busyTimeoutMs) || busyTimeoutMs < 0) {
    throw new Error(`busyTimeoutMs must be a non-negative integer, got ${String(busyTimeoutMs)}`);
  }

  const isInMemory = trimmedPath === ":memory:";
  const isReadonly = options.readonly ?? false;

  if (isInMemory && isReadonly) {
    throw new Error("Cannot open an ':memory:' SQLite database in readonly mode");
  }

  if (!isInMemory && !isReadonly) {
    const parentDir = dirname(trimmedPath);
    if (parentDir.length > 0 && parentDir !== ".") {
      mkdirSync(parentDir, { recursive: true });
    }
  }

  const db = isReadonly
    ? new Database(trimmedPath, { readonly: true })
    : new Database(trimmedPath, { create: true });

  let migrationResult: MigrationRunResult | null = null;

  try {
    // Set busy_timeout FIRST so concurrent opens wait instead of throwing SQLITE_BUSY
    // before journal_mode or migrations can run.
    db.run(`PRAGMA busy_timeout = ${busyTimeoutMs}`);

    if (!isReadonly) {
      const journalMode = readSinglePragmaValue<string>(db, "PRAGMA journal_mode = WAL");
      if (!isInMemory && journalMode.toLowerCase() !== "wal") {
        throw new Error(`Expected SQLite journal_mode "wal", got "${journalMode}"`);
      }

      db.run("PRAGMA synchronous = NORMAL");
    }

    db.run("PRAGMA foreign_keys = ON");
    db.run("PRAGMA temp_store = MEMORY");

    if (!isReadonly) {
      migrationResult = runMigrations(db, options.migrations ?? TELEMETRY_MIGRATIONS);
    }
  } catch (error) {
    // Never leak an open SQLite handle on Windows if PRAGMA setup or migrations fail.
    db.close();
    throw error;
  }

  let closed = false;

  const close = (): void => {
    if (closed) {
      return;
    }
    closed = true;
    db.close();
  };

  return {
    db,
    dbPath: trimmedPath,
    isInMemory,
    isReadonly,
    migrationResult,
    getSchemaVersion(): number {
      return getUserVersion(db);
    },
    getPragmas(): DatabasePragmas {
      return {
        journalMode: readSinglePragmaValue<string>(db, "PRAGMA journal_mode").toLowerCase(),
        synchronous: readSinglePragmaValue<number>(db, "PRAGMA synchronous"),
        foreignKeys: readSinglePragmaValue<number>(db, "PRAGMA foreign_keys") === 1,
        busyTimeoutMs: readSinglePragmaValue<number>(db, "PRAGMA busy_timeout"),
        tempStore: readSinglePragmaValue<number>(db, "PRAGMA temp_store"),
      };
    },
    checkpoint(mode: WalCheckpointMode = "PASSIVE"): WalCheckpointResult {
      if (isReadonly) {
        throw new Error("Cannot run WAL checkpoint on a read-only database connection");
      }
      if (!ALLOWED_CHECKPOINT_MODES.has(mode)) {
        throw new Error(`Invalid WAL checkpoint mode: ${String(mode)}`);
      }

      const row = db
        .query<{ busy: number; log: number; checkpointed: number }, []>(
          `PRAGMA wal_checkpoint(${mode})`,
        )
        .get();

      if (!row) {
        throw new Error(`SQLite returned no result for PRAGMA wal_checkpoint(${mode})`);
      }

      return {
        busy: row.busy,
        log: row.log,
        checkpointed: row.checkpointed,
      };
    },
    close,
    [Symbol.dispose](): void {
      close();
    },
  };
}
