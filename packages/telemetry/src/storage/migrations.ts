import type { Database } from "bun:sqlite";
import { LATEST_SCHEMA_VERSION, SCHEMA_V1_STATEMENTS } from "./schema";

export interface SqliteMigration {
  readonly version: number;
  readonly name: string;
  up(db: Database): void;
}

export interface MigrationRunResult {
  readonly previousVersion: number;
  readonly currentVersion: number;
  readonly appliedVersions: readonly number[];
}

export const TELEMETRY_MIGRATIONS: readonly SqliteMigration[] = [
  {
    version: LATEST_SCHEMA_VERSION,
    name: "initial_v1_schema",
    up(db: Database): void {
      for (const statement of SCHEMA_V1_STATEMENTS) {
        db.run(statement);
      }
    },
  },
];

function validateMigrations(migrations: readonly SqliteMigration[]): void {
  let previousVersion = 0;

  for (const migration of migrations) {
    if (!Number.isInteger(migration.version) || migration.version <= 0) {
      throw new Error(
        `Invalid migration version ${String(migration.version)} for "${migration.name}": version must be a positive integer`,
      );
    }

    if (migration.version <= previousVersion) {
      throw new Error(
        `Migrations must be strictly ordered by version (found ${migration.version} after ${previousVersion} for "${migration.name}")`,
      );
    }

    previousVersion = migration.version;
  }
}

export function getUserVersion(db: Database): number {
  const row = db.query<{ user_version: number }, []>("PRAGMA user_version").get();
  return row?.user_version ?? 0;
}

export function runMigrations(
  db: Database,
  migrations: readonly SqliteMigration[] = TELEMETRY_MIGRATIONS,
): MigrationRunResult {
  validateMigrations(migrations);

  const previousVersion = getUserVersion(db);
  const latestSupportedVersion = migrations.at(-1)?.version ?? 0;

  if (previousVersion > latestSupportedVersion) {
    throw new Error(
      `Database schema version ${previousVersion} is newer than supported version ${latestSupportedVersion}`,
    );
  }

  const pendingMigrations = migrations.filter((migration) => migration.version > previousVersion);
  if (pendingMigrations.length === 0) {
    return {
      previousVersion,
      currentVersion: previousVersion,
      appliedVersions: [],
    };
  }

  const applyMigration = db.transaction((migration: SqliteMigration) => {
    migration.up(db);
    // SQLite PRAGMA statements do not accept bound parameters; version is validated above.
    db.run(`PRAGMA user_version = ${migration.version}`);
  });

  const appliedVersions: number[] = [];
  for (const migration of pendingMigrations) {
    applyMigration.immediate(migration);
    appliedVersions.push(migration.version);
  }

  return {
    previousVersion,
    currentVersion: getUserVersion(db),
    appliedVersions,
  };
}
