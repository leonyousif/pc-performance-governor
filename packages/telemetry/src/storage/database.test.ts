import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_BUSY_TIMEOUT_MS, openTelemetryDatabase, type TelemetryDatabase } from "./database";
import { LATEST_SCHEMA_VERSION } from "./schema";

const openedHandles: TelemetryDatabase[] = [];
const tempDirs: string[] = [];

function trackDb(handle: TelemetryDatabase): TelemetryDatabase {
  openedHandles.push(handle);
  return handle;
}

function createTempDbPath(fileName = "telemetry.db"): string {
  const dir = mkdtempSync(join(tmpdir(), "governor-telemetry-db-"));
  tempDirs.push(dir);
  return join(dir, "nested", fileName);
}

afterEach(() => {
  // Always close SQLite handles BEFORE removing temp files on Windows to avoid EBUSY locks.
  while (openedHandles.length > 0) {
    openedHandles.pop()?.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("openTelemetryDatabase", () => {
  test("opens an in-memory database, applies PRAGMAs, and migrates to latest schema version", () => {
    const handle = trackDb(openTelemetryDatabase(":memory:"));

    expect(handle.isInMemory).toBe(true);
    expect(handle.isReadonly).toBe(false);
    expect(handle.getSchemaVersion()).toBe(LATEST_SCHEMA_VERSION);
    expect(handle.migrationResult).toEqual({
      previousVersion: 0,
      currentVersion: LATEST_SCHEMA_VERSION,
      appliedVersions: [1],
    });

    const pragmas = handle.getPragmas();
    // SQLite keeps :memory: databases in "memory" journal mode.
    expect(pragmas.journalMode).toBe("memory");
    expect(pragmas.synchronous).toBe(1); // NORMAL
    expect(pragmas.foreignKeys).toBe(true);
    expect(pragmas.busyTimeoutMs).toBe(DEFAULT_BUSY_TIMEOUT_MS);
    expect(pragmas.tempStore).toBe(2); // MEMORY
  });

  test("creates parent directories and enables real WAL mode on a file-backed database", () => {
    const dbPath = createTempDbPath();
    const handle = trackDb(openTelemetryDatabase(dbPath, { busyTimeoutMs: 2500 }));

    expect(existsSync(dbPath)).toBe(true);
    expect(handle.isInMemory).toBe(false);
    expect(handle.getSchemaVersion()).toBe(LATEST_SCHEMA_VERSION);

    const pragmas = handle.getPragmas();
    expect(pragmas.journalMode).toBe("wal");
    expect(pragmas.synchronous).toBe(1); // NORMAL
    expect(pragmas.foreignKeys).toBe(true);
    expect(pragmas.busyTimeoutMs).toBe(2500);
    expect(pragmas.tempStore).toBe(2); // MEMORY

    handle.db.run(
      `INSERT INTO sessions (session_id, executable_name, profile_id, profile_label, started_at_ms)
       VALUES ('sess_wal_1', 'Hades2.exe', NULL, 'Stock', 1700000010000)`,
    );

    const checkpointResult = handle.checkpoint("PASSIVE");
    expect(checkpointResult.busy).toBe(0);
    expect(checkpointResult.log).toBeGreaterThanOrEqual(0);
    expect(checkpointResult.checkpointed).toBeGreaterThanOrEqual(0);

    handle.close();
    // Closing twice must be safely idempotent.
    expect(() => handle.close()).not.toThrow();

    // Reopening preserves WAL mode, skips already-applied migrations, and keeps written rows.
    const reopened = trackDb(openTelemetryDatabase(dbPath));
    expect(reopened.migrationResult).toEqual({
      previousVersion: 1,
      currentVersion: 1,
      appliedVersions: [],
    });
    expect(reopened.getPragmas().journalMode).toBe("wal");

    const persisted = reopened.db
      .query<{ session_id: string; executable_name: string }, []>(
        "SELECT session_id, executable_name FROM sessions WHERE session_id = 'sess_wal_1'",
      )
      .get();
    expect(persisted).toEqual({ session_id: "sess_wal_1", executable_name: "Hades2.exe" });
  });

  test("supports concurrent read-only connection while writer holds WAL database open", () => {
    const dbPath = createTempDbPath();
    const writer = trackDb(openTelemetryDatabase(dbPath));

    writer.db.run(
      `INSERT INTO sessions (session_id, executable_name, profile_id, profile_label, started_at_ms)
       VALUES ('sess_ro_1', 'ApexLegends.exe', NULL, 'Stock', 1700000020000)`,
    );

    const reader = trackDb(openTelemetryDatabase(dbPath, { readonly: true }));
    expect(reader.isReadonly).toBe(true);
    expect(reader.migrationResult).toBeNull();
    expect(reader.getSchemaVersion()).toBe(LATEST_SCHEMA_VERSION);
    expect(reader.getPragmas().foreignKeys).toBe(true);

    const row = reader.db
      .query<{ executable_name: string }, []>(
        "SELECT executable_name FROM sessions WHERE session_id = 'sess_ro_1'",
      )
      .get();
    expect(row).toEqual({ executable_name: "ApexLegends.exe" });

    expect(() => reader.checkpoint()).toThrow(/read-only/i);
    expect(() =>
      reader.db.run(
        `INSERT INTO sessions (session_id, executable_name, profile_id, profile_label, started_at_ms)
         VALUES ('sess_ro_fail', 'ApexLegends.exe', NULL, 'Stock', 1700000025000)`,
      ),
    ).toThrow();
  });

  test("closes the underlying SQLite handle if initialization or migrations fail (no handle leak)", () => {
    const dbPath = createTempDbPath();

    expect(() =>
      openTelemetryDatabase(dbPath, {
        migrations: [
          {
            version: 1,
            name: "always_fails",
            up() {
              throw new Error("Init failure");
            },
          },
        ],
      }),
    ).toThrow("Init failure");

    // If the file handle leaked on Windows, removing the temp directory would fail with EBUSY.
    // Reopening cleanly with default migrations also proves the DB is unlocked and intact.
    const recovered = trackDb(openTelemetryDatabase(dbPath));
    expect(recovered.getSchemaVersion()).toBe(LATEST_SCHEMA_VERSION);
  });

  test("validates path, busyTimeoutMs, readonly-memory combinations, and checkpoint modes", () => {
    expect(() => openTelemetryDatabase("   ")).toThrow(/non-empty/i);
    expect(() => openTelemetryDatabase(":memory:", { busyTimeoutMs: -1 })).toThrow(
      /non-negative integer/i,
    );
    expect(() => openTelemetryDatabase(":memory:", { busyTimeoutMs: 12.5 })).toThrow(
      /non-negative integer/i,
    );
    expect(() => openTelemetryDatabase(":memory:", { readonly: true })).toThrow(/readonly/i);

    const handle = trackDb(openTelemetryDatabase(":memory:"));
    expect(() => handle.checkpoint("INVALID" as never)).toThrow(/invalid wal checkpoint mode/i);
  });
});
