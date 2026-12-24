import type { RollbackSnapshot } from "@governor/contracts";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openTelemetryDatabase, type TelemetryDatabase } from "./database";
import { ActiveRollbackConstraintError, createGameProfilesRepository } from "./profiles-repo";
import { createRollbackSnapshotsRepository } from "./rollback-repo";

const openedHandles: TelemetryDatabase[] = [];
const tempDirs: string[] = [];

function createTestDb(): TelemetryDatabase {
  const handle = openTelemetryDatabase(":memory:");
  openedHandles.push(handle);
  return handle;
}

function createTempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "governor-rollback-repo-"));
  tempDirs.push(dir);
  return join(dir, "telemetry.db");
}

function seedSession(
  telemetryDb: TelemetryDatabase,
  sessionId: string,
  startedAtMs = 1700000000000,
): void {
  telemetryDb.db
    .query<void, { readonly $session_id: string; readonly $started_at_ms: number }>(
      `INSERT INTO sessions (session_id, executable_name, profile_id, profile_label, started_at_ms)
       VALUES ($session_id, 'eldenring.exe', NULL, 'Elden Ring', $started_at_ms)`,
    )
    .run({ $session_id: sessionId, $started_at_ms: startedAtMs });
}

function makeSnapshot(overrides: Partial<RollbackSnapshot> = {}): RollbackSnapshot {
  return {
    snapshotId: "rb_001",
    sessionId: "sess_01",
    profileId: "prof_eldenring",
    capturedAtMs: 1765980000000,
    revertedAtMs: null,
    status: "active",
    originalState: {
      refreshRateHz: 60,
      audioOutputDeviceId: "speakers-realtek-01",
      windowsPowerPlanGuid: "381b4222-f694-41f0-9685-ff5bb260df2e",
      gpuPowerLimitWatts: 300,
      throttledPids: [9210, 11402],
    },
    ...overrides,
  };
}

afterEach(() => {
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

describe("createRollbackSnapshotsRepository", () => {
  test("creates and retrieves snapshots, rejects duplicates, invalid schemas, and missing sessions", () => {
    const telemetryDb = createTestDb();
    seedSession(telemetryDb, "sess_01");
    const repo = createRollbackSnapshotsRepository(telemetryDb);

    expect(repo.getSnapshotById("missing")).toBeNull();

    const snapshot = makeSnapshot();
    const created = repo.createSnapshot(snapshot);
    expect(created).toEqual(snapshot);
    expect(repo.getSnapshotById("rb_001")).toEqual(snapshot);

    // Nullable originalState fields and empty throttledPids round-trip cleanly.
    const minimalStateSnapshot = makeSnapshot({
      snapshotId: "rb_002",
      capturedAtMs: 1765980001000,
      originalState: {
        refreshRateHz: null,
        audioOutputDeviceId: null,
        windowsPowerPlanGuid: null,
        gpuPowerLimitWatts: null,
        throttledPids: [],
      },
    });
    repo.createSnapshot(minimalStateSnapshot);
    expect(repo.getSnapshotById("rb_002")).toEqual(minimalStateSnapshot);

    // Duplicate snapshotId is rejected (never silently overwrites original OS state).
    expect(() => repo.createSnapshot(snapshot)).toThrow();

    // Missing parent session violates FK ON DELETE RESTRICT / REFERENCES.
    expect(() =>
      repo.createSnapshot(makeSnapshot({ snapshotId: "rb_orphan", sessionId: "sess_missing" })),
    ).toThrow();

    // Invalid contract state (reverted with null revertedAtMs) fails Zod validation.
    expect(() =>
      repo.createSnapshot(
        makeSnapshot({ snapshotId: "rb_bad", status: "reverted", revertedAtMs: null }),
      ),
    ).toThrow();
  });

  test("enforces strict state machine transitions for markReverted and markFailed", () => {
    const telemetryDb = createTestDb();
    seedSession(telemetryDb, "sess_01");
    const repo = createRollbackSnapshotsRepository(telemetryDb);

    // Path 1: active -> reverted
    const snap1 = repo.createSnapshot(makeSnapshot({ snapshotId: "rb_normal" }));
    const reverted1 = repo.markReverted("rb_normal", snap1.capturedAtMs + 60_000);
    expect(reverted1.status).toBe("reverted");
    expect(reverted1.revertedAtMs).toBe(snap1.capturedAtMs + 60_000);
    expect(repo.getSnapshotById("rb_normal")).toEqual(reverted1);

    // Cannot overwrite or un-revert an already-reverted snapshot.
    expect(() => repo.markReverted("rb_normal", snap1.capturedAtMs + 120_000)).toThrow(
      /already reverted/i,
    );
    expect(() => repo.markFailed("rb_normal")).toThrow(/already-reverted/i);

    // Path 2: active -> failed -> failed (idempotent) -> reverted (FORCE_ROLLBACK retry)
    const snap2 = repo.createSnapshot(makeSnapshot({ snapshotId: "rb_retry" }));
    const failed = repo.markFailed("rb_retry");
    expect(failed.status).toBe("failed");
    expect(failed.revertedAtMs).toBeNull();
    expect(repo.markFailed("rb_retry")).toEqual(failed);

    const recovered = repo.markReverted("rb_retry", snap2.capturedAtMs + 90_000);
    expect(recovered.status).toBe("reverted");
    expect(recovered.revertedAtMs).toBe(snap2.capturedAtMs + 90_000);

    // Rejects invalid timestamps and unknown snapshot IDs.
    const snap3 = repo.createSnapshot(makeSnapshot({ snapshotId: "rb_ts_check" }));
    expect(() => repo.markReverted("rb_ts_check", snap3.capturedAtMs - 1)).toThrow();
    expect(() => repo.markReverted("rb_ts_check", 0)).toThrow(/positive integer/i);
    expect(() => repo.markReverted("rb_ts_check", 123.45)).toThrow(/positive integer/i);
    expect(() => repo.markReverted("rb_missing", snap3.capturedAtMs + 1)).toThrow(/not found/i);
    expect(() => repo.markFailed("rb_missing")).toThrow(/not found/i);
  });

  test("lists only active snapshots newest-first and lists snapshots scoped by session", () => {
    const telemetryDb = createTestDb();
    seedSession(telemetryDb, "sess_01", 1700000001000);
    seedSession(telemetryDb, "sess_02", 1700000002000);
    const repo = createRollbackSnapshotsRepository(telemetryDb);

    repo.createSnapshot(
      makeSnapshot({
        snapshotId: "rb_old_active",
        sessionId: "sess_01",
        capturedAtMs: 1765980001000,
      }),
    );
    repo.createSnapshot(
      makeSnapshot({
        snapshotId: "rb_new_active",
        sessionId: "sess_02",
        capturedAtMs: 1765980005000,
      }),
    );
    repo.createSnapshot(
      makeSnapshot({
        snapshotId: "rb_reverted",
        sessionId: "sess_01",
        capturedAtMs: 1765980003000,
        status: "reverted",
        revertedAtMs: 1765980004000,
      }),
    );
    repo.createSnapshot(
      makeSnapshot({
        snapshotId: "rb_failed",
        sessionId: "sess_01",
        capturedAtMs: 1765980002000,
        status: "failed",
      }),
    );

    expect(repo.listActiveSnapshots().map((s) => s.snapshotId)).toEqual([
      "rb_new_active",
      "rb_old_active",
    ]);

    expect(repo.listSnapshotsBySession("sess_01").map((s) => s.snapshotId)).toEqual([
      "rb_reverted",
      "rb_failed",
      "rb_old_active",
    ]);
    expect(repo.listSnapshotsBySession("sess_02").map((s) => s.snapshotId)).toEqual([
      "rb_new_active",
    ]);
  });

  test("blocks deleting a referenced game profile while active and unblocks after markReverted", () => {
    const telemetryDb = createTestDb();
    const profilesRepo = createGameProfilesRepository(telemetryDb);
    const rollbackRepo = createRollbackSnapshotsRepository(telemetryDb);

    profilesRepo.upsertProfile({
      id: "prof_eldenring",
      name: "Elden Ring",
      executableName: "eldenring.exe",
      enabled: true,
      governorMode: "off",
    });
    seedSession(telemetryDb, "sess_01");

    const active = rollbackRepo.createSnapshot(makeSnapshot());
    expect(() => profilesRepo.deleteProfile("prof_eldenring")).toThrow(
      ActiveRollbackConstraintError,
    );

    rollbackRepo.markReverted(active.snapshotId, active.capturedAtMs + 5000);
    expect(profilesRepo.deleteProfile("prof_eldenring")).toBe(true);
    expect(rollbackRepo.getSnapshotById(active.snapshotId)?.status).toBe("reverted");
  });

  test("checkpoints active snapshots on a file-backed WAL database and guards readonly connections", () => {
    const dbPath = createTempDbPath();
    const writerDb = openTelemetryDatabase(dbPath);
    openedHandles.push(writerDb);
    seedSession(writerDb, "sess_wal");

    const writerRepo = createRollbackSnapshotsRepository(writerDb);
    const snapshot = makeSnapshot({ snapshotId: "rb_wal_1", sessionId: "sess_wal" });
    writerRepo.createSnapshot(snapshot);

    // Concurrent readonly connection can inspect active recovery snapshots but cannot mutate them.
    const readerDb = openTelemetryDatabase(dbPath, { readonly: true });
    openedHandles.push(readerDb);
    const readerRepo = createRollbackSnapshotsRepository(readerDb);

    expect(readerRepo.getSnapshotById("rb_wal_1")).toEqual(snapshot);
    expect(readerRepo.listActiveSnapshots().map((s) => s.snapshotId)).toEqual(["rb_wal_1"]);
    expect(readerRepo.listSnapshotsBySession("sess_wal")).toHaveLength(1);

    expect(() => readerRepo.createSnapshot(makeSnapshot({ snapshotId: "rb_ro" }))).toThrow(
      /read-only/i,
    );
    expect(() => readerRepo.markReverted("rb_wal_1", snapshot.capturedAtMs + 1000)).toThrow(
      /read-only/i,
    );
    expect(() => readerRepo.markFailed("rb_wal_1")).toThrow(/read-only/i);

    readerDb.close();
    writerDb.close();

    // Reopening persists the active crash-recovery snapshot.
    const reopenedDb = openTelemetryDatabase(dbPath);
    openedHandles.push(reopenedDb);
    const reopenedRepo = createRollbackSnapshotsRepository(reopenedDb);
    expect(reopenedRepo.listActiveSnapshots()).toEqual([snapshot]);
  });

  test("rejects corrupted original_state_json on read", () => {
    const telemetryDb = createTestDb();
    seedSession(telemetryDb, "sess_01");
    const repo = createRollbackSnapshotsRepository(telemetryDb);

    telemetryDb.db.run(
      `INSERT INTO rollback_snapshots (
         snapshot_id, session_id, profile_id, captured_at_ms, reverted_at_ms, status, original_state_json
       ) VALUES ('rb_corrupt', 'sess_01', 'prof_1', 1765980000000, NULL, 'active', '{bad-json')`,
    );

    expect(() => repo.getSnapshotById("rb_corrupt")).toThrow(/Invalid JSON/i);
  });
});
