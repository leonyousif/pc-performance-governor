import { RollbackSnapshotSchema, type RollbackSnapshot } from "@governor/contracts";
import type { TelemetryDatabase } from "./database";

const SNAPSHOT_SELECT_COLUMNS = `
  snapshot_id,
  session_id,
  profile_id,
  captured_at_ms,
  reverted_at_ms,
  status,
  original_state_json
`;

interface RollbackSnapshotRow {
  readonly snapshot_id: string;
  readonly session_id: string;
  readonly profile_id: string;
  readonly captured_at_ms: number;
  readonly reverted_at_ms: number | null;
  readonly status: string;
  readonly original_state_json: string;
}

type InsertRollbackSnapshotParams = {
  readonly $snapshot_id: string;
  readonly $session_id: string;
  readonly $profile_id: string;
  readonly $captured_at_ms: number;
  readonly $reverted_at_ms: number | null;
  readonly $status: string;
  readonly $original_state_json: string;
};

type MarkRevertedParams = {
  readonly $snapshot_id: string;
  readonly $reverted_at_ms: number;
};

export interface RollbackSnapshotsRepository {
  createSnapshot(snapshot: RollbackSnapshot): RollbackSnapshot;
  getSnapshotById(snapshotId: string): RollbackSnapshot | null;
  listActiveSnapshots(): RollbackSnapshot[];
  listSnapshotsBySession(sessionId: string): RollbackSnapshot[];
  markReverted(snapshotId: string, revertedAtMs: number): RollbackSnapshot;
  markFailed(snapshotId: string): RollbackSnapshot;
}

function parseOriginalStateJson(raw: string, snapshotId: string): unknown {
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `Invalid JSON in rollback_snapshots.original_state_json for snapshot "${snapshotId}"`,
      { cause: error },
    );
  }
}

function snapshotToInsertParams(snapshot: RollbackSnapshot): InsertRollbackSnapshotParams {
  return {
    $snapshot_id: snapshot.snapshotId,
    $session_id: snapshot.sessionId,
    $profile_id: snapshot.profileId,
    $captured_at_ms: snapshot.capturedAtMs,
    $reverted_at_ms: snapshot.revertedAtMs,
    $status: snapshot.status,
    $original_state_json: JSON.stringify(snapshot.originalState),
  };
}

function rowToSnapshot(row: RollbackSnapshotRow): RollbackSnapshot {
  return RollbackSnapshotSchema.parse({
    snapshotId: row.snapshot_id,
    sessionId: row.session_id,
    profileId: row.profile_id,
    capturedAtMs: row.captured_at_ms,
    revertedAtMs: row.reverted_at_ms,
    status: row.status,
    originalState: parseOriginalStateJson(row.original_state_json, row.snapshot_id),
  });
}

export function createRollbackSnapshotsRepository(
  telemetryDb: TelemetryDatabase,
): RollbackSnapshotsRepository {
  const { db } = telemetryDb;

  const insertStmt = db.query<void, InsertRollbackSnapshotParams>(`
    INSERT INTO rollback_snapshots (
      snapshot_id,
      session_id,
      profile_id,
      captured_at_ms,
      reverted_at_ms,
      status,
      original_state_json
    ) VALUES (
      $snapshot_id,
      $session_id,
      $profile_id,
      $captured_at_ms,
      $reverted_at_ms,
      $status,
      $original_state_json
    )
  `);

  const getByIdStmt = db.query<RollbackSnapshotRow, { readonly $snapshot_id: string }>(
    `SELECT ${SNAPSHOT_SELECT_COLUMNS} FROM rollback_snapshots WHERE snapshot_id = $snapshot_id`,
  );

  const listActiveStmt = db.query<RollbackSnapshotRow, []>(
    `SELECT ${SNAPSHOT_SELECT_COLUMNS}
     FROM rollback_snapshots
     WHERE status = 'active'
     ORDER BY captured_at_ms DESC, snapshot_id ASC`,
  );

  const listBySessionStmt = db.query<RollbackSnapshotRow, { readonly $session_id: string }>(
    `SELECT ${SNAPSHOT_SELECT_COLUMNS}
     FROM rollback_snapshots
     WHERE session_id = $session_id
     ORDER BY captured_at_ms DESC, snapshot_id ASC`,
  );

  const markRevertedStmt = db.query<void, MarkRevertedParams>(`
    UPDATE rollback_snapshots
    SET status = 'reverted', reverted_at_ms = $reverted_at_ms
    WHERE snapshot_id = $snapshot_id
  `);

  const markFailedStmt = db.query<void, { readonly $snapshot_id: string }>(`
    UPDATE rollback_snapshots
    SET status = 'failed', reverted_at_ms = NULL
    WHERE snapshot_id = $snapshot_id
  `);

  const insertTx = db.transaction((params: InsertRollbackSnapshotParams) => {
    insertStmt.run(params);
  });

  const markRevertedTx = db.transaction(
    (snapshotId: string, revertedAtMs: number): RollbackSnapshot => {
      const existingRow = getByIdStmt.get({ $snapshot_id: snapshotId });
      if (!existingRow) {
        throw new Error(`Rollback snapshot "${snapshotId}" not found`);
      }

      const current = rowToSnapshot(existingRow);
      if (current.status === "reverted") {
        throw new Error(`Rollback snapshot "${snapshotId}" is already reverted`);
      }

      const updated = RollbackSnapshotSchema.parse({
        ...current,
        status: "reverted",
        revertedAtMs,
      });

      markRevertedStmt.run({
        $snapshot_id: snapshotId,
        $reverted_at_ms: revertedAtMs,
      });

      return updated;
    },
  );

  const markFailedTx = db.transaction((snapshotId: string): RollbackSnapshot => {
    const existingRow = getByIdStmt.get({ $snapshot_id: snapshotId });
    if (!existingRow) {
      throw new Error(`Rollback snapshot "${snapshotId}" not found`);
    }

    const current = rowToSnapshot(existingRow);
    if (current.status === "reverted") {
      throw new Error(`Cannot mark already-reverted rollback snapshot "${snapshotId}" as failed`);
    }

    if (current.status === "failed") {
      return current;
    }

    const updated = RollbackSnapshotSchema.parse({
      ...current,
      status: "failed",
      revertedAtMs: null,
    });

    markFailedStmt.run({ $snapshot_id: snapshotId });

    return updated;
  });

  function assertWritable(operation: string): void {
    if (telemetryDb.isReadonly) {
      throw new Error(`Cannot ${operation} on a read-only database connection`);
    }
  }

  return {
    createSnapshot(snapshot: RollbackSnapshot): RollbackSnapshot {
      assertWritable("create rollback snapshot");
      const validated = RollbackSnapshotSchema.parse(snapshot);
      insertTx.immediate(snapshotToInsertParams(validated));

      // Flush active rollback snapshots out of the WAL before OS mutations begin so
      // persistent Windows settings (power plan, Hz, audio) stay recoverable after a BSOD.
      if (validated.status === "active" && !telemetryDb.isInMemory) {
        telemetryDb.checkpoint("PASSIVE");
      }

      return validated;
    },

    getSnapshotById(snapshotId: string): RollbackSnapshot | null {
      const row = getByIdStmt.get({ $snapshot_id: snapshotId });
      return row ? rowToSnapshot(row) : null;
    },

    listActiveSnapshots(): RollbackSnapshot[] {
      return listActiveStmt.all().map(rowToSnapshot);
    },

    listSnapshotsBySession(sessionId: string): RollbackSnapshot[] {
      return listBySessionStmt.all({ $session_id: sessionId }).map(rowToSnapshot);
    },

    markReverted(snapshotId: string, revertedAtMs: number): RollbackSnapshot {
      assertWritable("mark rollback snapshot as reverted");
      if (!Number.isInteger(revertedAtMs) || revertedAtMs <= 0) {
        throw new Error(`revertedAtMs must be a positive integer, got ${String(revertedAtMs)}`);
      }

      return markRevertedTx.immediate(snapshotId, revertedAtMs);
    },

    markFailed(snapshotId: string): RollbackSnapshot {
      assertWritable("mark rollback snapshot as failed");
      return markFailedTx.immediate(snapshotId);
    },
  };
}
