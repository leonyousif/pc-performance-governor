import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import {
  getUserVersion,
  runMigrations,
  TELEMETRY_MIGRATIONS,
  type SqliteMigration,
} from "./migrations";
import { LATEST_SCHEMA_VERSION } from "./schema";

const openDatabases: Database[] = [];

function createMemoryDb(): Database {
  const db = new Database(":memory:");
  db.run("PRAGMA foreign_keys = ON");
  openDatabases.push(db);
  return db;
}

afterEach(() => {
  while (openDatabases.length > 0) {
    openDatabases.pop()?.close();
  }
});

describe("runMigrations", () => {
  test("migrates a fresh database to v1 and creates all tables, indexes, and triggers", () => {
    const db = createMemoryDb();
    expect(getUserVersion(db)).toBe(0);

    const result = runMigrations(db);
    expect(result).toEqual({
      previousVersion: 0,
      currentVersion: LATEST_SCHEMA_VERSION,
      appliedVersions: [1],
    });
    expect(getUserVersion(db)).toBe(1);

    const tables = db
      .query<{ name: string }, []>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all()
      .map((row) => row.name);
    expect(tables).toEqual([
      "frame_samples",
      "game_profiles",
      "hardware_samples",
      "rollback_snapshots",
      "sessions",
    ]);

    const indexes = db
      .query<{ name: string }, []>(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all()
      .map((row) => row.name);
    expect(indexes).toEqual([
      "idx_frame_samples_session_ts",
      "idx_game_profiles_executable_name",
      "idx_hardware_samples_session_ts",
      "idx_rollback_snapshots_profile_status",
      "idx_rollback_snapshots_status_captured",
      "idx_sessions_executable_started_at",
      "idx_sessions_started_at",
    ]);

    const triggers = db
      .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'trigger'")
      .all()
      .map((row) => row.name);
    expect(triggers).toEqual(["trg_prevent_delete_profile_with_active_rollback"]);
  });

  test("is idempotent when run repeatedly on an up-to-date database", () => {
    const db = createMemoryDb();
    runMigrations(db);

    const secondRun = runMigrations(db);
    expect(secondRun).toEqual({
      previousVersion: 1,
      currentVersion: 1,
      appliedVersions: [],
    });
  });

  test("applies sequential migrations and skips already-applied versions", () => {
    const db = createMemoryDb();
    runMigrations(db);

    const extendedMigrations: SqliteMigration[] = [
      ...TELEMETRY_MIGRATIONS,
      {
        version: 2,
        name: "add_test_notes_table",
        up(targetDb) {
          targetDb.run("CREATE TABLE test_notes (id INTEGER PRIMARY KEY, note TEXT NOT NULL)");
        },
      },
      {
        version: 3,
        name: "add_test_tags_table",
        up(targetDb) {
          targetDb.run("CREATE TABLE test_tags (id INTEGER PRIMARY KEY, tag TEXT NOT NULL)");
        },
      },
    ];

    const result = runMigrations(db, extendedMigrations);
    expect(result).toEqual({
      previousVersion: 1,
      currentVersion: 3,
      appliedVersions: [2, 3],
    });
    expect(getUserVersion(db)).toBe(3);
  });

  test("rolls back DDL and user_version atomically when a migration fails mid-way", () => {
    const db = createMemoryDb();
    runMigrations(db);

    const failingMigrations: SqliteMigration[] = [
      ...TELEMETRY_MIGRATIONS,
      {
        version: 2,
        name: "failing_v2_migration",
        up(targetDb) {
          targetDb.run("CREATE TABLE should_roll_back (id INTEGER PRIMARY KEY)");
          throw new Error("Simulated migration crash");
        },
      },
    ];

    expect(() => runMigrations(db, failingMigrations)).toThrow("Simulated migration crash");
    expect(getUserVersion(db)).toBe(1);

    const leakedTable = db
      .query<{ name: string }, []>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'should_roll_back'",
      )
      .get();
    expect(leakedTable).toBeNull();
  });

  test("rejects invalid, duplicate, or out-of-order migration versions", () => {
    const db = createMemoryDb();

    expect(() => runMigrations(db, [{ version: 0, name: "zero", up: () => undefined }])).toThrow(
      /positive integer/i,
    );

    expect(() => runMigrations(db, [{ version: 1.5, name: "float", up: () => undefined }])).toThrow(
      /positive integer/i,
    );

    expect(() =>
      runMigrations(db, [
        { version: 2, name: "v2", up: () => undefined },
        { version: 2, name: "v2_dup", up: () => undefined },
      ]),
    ).toThrow(/strictly ordered/i);

    expect(() =>
      runMigrations(db, [
        { version: 2, name: "v2", up: () => undefined },
        { version: 1, name: "v1_late", up: () => undefined },
      ]),
    ).toThrow(/strictly ordered/i);
  });

  test("refuses to downgrade a database with a newer user_version", () => {
    const db = createMemoryDb();
    db.run("PRAGMA user_version = 99");

    expect(() => runMigrations(db)).toThrow(/newer than supported version/i);
  });
});

describe("v1 schema constraints and triggers", () => {
  test("enforces game_profiles target_fps rule for target_fps_efficiency mode", () => {
    const db = createMemoryDb();
    runMigrations(db);

    expect(() =>
      db.run(
        `INSERT INTO game_profiles (id, name, executable_name, enabled, governor_mode, target_fps)
         VALUES ('prof_bad', 'Broken', 'Game.exe', 1, 'target_fps_efficiency', NULL)`,
      ),
    ).toThrow();

    db.run(
      `INSERT INTO game_profiles (id, name, executable_name, enabled, governor_mode, target_fps)
       VALUES ('prof_ok', 'Quiet 120', 'Game.exe', 1, 'target_fps_efficiency', 120)`,
    );

    const row = db
      .query<{ id: string; throttled_processes_json: string }, []>(
        "SELECT id, throttled_processes_json FROM game_profiles WHERE id = 'prof_ok'",
      )
      .get();
    expect(row).toEqual({ id: "prof_ok", throttled_processes_json: "[]" });
  });

  test("supports nullable active session metrics, ON DELETE SET NULL for profiles, and ON DELETE CASCADE for samples", () => {
    const db = createMemoryDb();
    runMigrations(db);

    db.run(
      `INSERT INTO game_profiles (id, name, executable_name, enabled, governor_mode)
       VALUES ('prof_1', 'Stock-ish', 'Cyberpunk2077.exe', 1, 'off')`,
    );

    db.run(
      `INSERT INTO sessions (session_id, executable_name, profile_id, profile_label, started_at_ms)
       VALUES ('sess_1', 'Cyberpunk2077.exe', 'prof_1', 'Stock-ish', 1700000000000)`,
    );

    db.run(
      `INSERT INTO frame_samples (session_id, timestamp_ms, process_id, process_name, frame_time_ms, gpu_busy_ms, display_latency_ms)
       VALUES ('sess_1', 0.0, 1234, 'Cyberpunk2077.exe', 8.33, 7.1, NULL)`,
    );

    db.run(
      `INSERT INTO hardware_samples (session_id, timestamp_ms, vram_used_mb, vram_total_mb, is_thermal_throttling)
       VALUES ('sess_1', 0.0, 12800, 12288, 0)`,
    );

    // Deleting an idle profile preserves session history and nulls profile_id.
    db.run("DELETE FROM game_profiles WHERE id = 'prof_1'");
    const sessionAfterProfileDelete = db
      .query<{ profile_id: string | null; ended_at_ms: number | null; avg_fps: number | null }, []>(
        "SELECT profile_id, ended_at_ms, avg_fps FROM sessions WHERE session_id = 'sess_1'",
      )
      .get();
    expect(sessionAfterProfileDelete).toEqual({
      profile_id: null,
      ended_at_ms: null,
      avg_fps: null,
    });

    // Rejects ended_at_ms earlier than started_at_ms.
    expect(() =>
      db.run("UPDATE sessions SET ended_at_ms = 1699999999999 WHERE session_id = 'sess_1'"),
    ).toThrow();

    // Deleting the session cascades to raw frame_samples and hardware_samples.
    db.run("DELETE FROM sessions WHERE session_id = 'sess_1'");
    const frameCount = db.query<{ c: number }, []>("SELECT COUNT(*) AS c FROM frame_samples").get();
    const hwCount = db.query<{ c: number }, []>("SELECT COUNT(*) AS c FROM hardware_samples").get();
    expect(frameCount?.c).toBe(0);
    expect(hwCount?.c).toBe(0);
  });

  test("protects active rollback_snapshots from profile and session deletion, while allowing profile delete after revert", () => {
    const db = createMemoryDb();
    runMigrations(db);

    db.run(
      `INSERT INTO game_profiles (id, name, executable_name, enabled, governor_mode)
       VALUES ('prof_active', 'Competitive', 'Valorant.exe', 1, 'max_smoothness')`,
    );
    db.run(
      `INSERT INTO sessions (session_id, executable_name, profile_id, profile_label, started_at_ms)
       VALUES ('sess_active', 'Valorant.exe', 'prof_active', 'Competitive', 1700000001000)`,
    );
    db.run(
      `INSERT INTO rollback_snapshots (snapshot_id, session_id, profile_id, captured_at_ms, reverted_at_ms, status, original_state_json)
       VALUES ('snap_1', 'sess_active', 'prof_active', 1700000001000, NULL, 'active', '{"refreshRateHz":144,"audioOutputDeviceId":null,"windowsPowerPlanGuid":null,"gpuPowerLimitWatts":null,"throttledPids":[]}')`,
    );

    // Reverted status without reverted_at_ms is rejected.
    expect(() =>
      db.run(
        "UPDATE rollback_snapshots SET status = 'reverted', reverted_at_ms = NULL WHERE snapshot_id = 'snap_1'",
      ),
    ).toThrow();

    // Active rollback blocks deleting both its game_profile (trigger) and its session (ON DELETE RESTRICT).
    expect(() => db.run("DELETE FROM game_profiles WHERE id = 'prof_active'")).toThrow(
      /active rollback_snapshot/i,
    );
    expect(() => db.run("DELETE FROM sessions WHERE session_id = 'sess_active'")).toThrow();

    // Once reverted, deleting the game_profile succeeds while keeping the audit snapshot intact.
    db.run(
      "UPDATE rollback_snapshots SET status = 'reverted', reverted_at_ms = 1700000005000 WHERE snapshot_id = 'snap_1'",
    );
    db.run("DELETE FROM game_profiles WHERE id = 'prof_active'");

    const snapshot = db
      .query<{ profile_id: string; status: string }, []>(
        "SELECT profile_id, status FROM rollback_snapshots WHERE snapshot_id = 'snap_1'",
      )
      .get();
    expect(snapshot).toEqual({ profile_id: "prof_active", status: "reverted" });
  });
});
