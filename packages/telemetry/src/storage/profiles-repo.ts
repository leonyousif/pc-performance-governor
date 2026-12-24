import { GameProfileSchema, type GameProfile, type GameProfileInput } from "@governor/contracts";
import type { TelemetryDatabase } from "./database";

const ACTIVE_ROLLBACK_TRIGGER_FRAGMENT = "active rollback_snapshot";

const PROFILE_SELECT_COLUMNS = `
  id,
  name,
  executable_name,
  enabled,
  governor_mode,
  target_fps,
  cpu_affinity_json,
  refresh_rate_hz,
  audio_output_device_id,
  windows_power_plan_guid,
  gpu_power_limit_watts,
  throttled_processes_json
`;

interface GameProfileRow {
  readonly id: string;
  readonly name: string;
  readonly executable_name: string;
  readonly enabled: number;
  readonly governor_mode: string;
  readonly target_fps: number | null;
  readonly cpu_affinity_json: string | null;
  readonly refresh_rate_hz: number | null;
  readonly audio_output_device_id: string | null;
  readonly windows_power_plan_guid: string | null;
  readonly gpu_power_limit_watts: number | null;
  readonly throttled_processes_json: string;
}

type UpsertGameProfileParams = {
  readonly $id: string;
  readonly $name: string;
  readonly $executable_name: string;
  readonly $enabled: number;
  readonly $governor_mode: string;
  readonly $target_fps: number | null;
  readonly $cpu_affinity_json: string | null;
  readonly $refresh_rate_hz: number | null;
  readonly $audio_output_device_id: string | null;
  readonly $windows_power_plan_guid: string | null;
  readonly $gpu_power_limit_watts: number | null;
  readonly $throttled_processes_json: string;
};

export class ActiveRollbackConstraintError extends Error {
  readonly profileId: string;

  constructor(profileId: string, options?: ErrorOptions) {
    super(
      `Cannot delete game profile "${profileId}" while an active rollback snapshot references it`,
      options,
    );
    this.name = "ActiveRollbackConstraintError";
    this.profileId = profileId;
  }
}

export interface FindProfilesOptions {
  readonly enabledOnly?: boolean;
}

export interface GameProfilesRepository {
  upsertProfile(input: GameProfileInput): GameProfile;
  getProfileById(id: string): GameProfile | null;
  findProfilesByExecutable(executableName: string, options?: FindProfilesOptions): GameProfile[];
  listProfiles(): GameProfile[];
  deleteProfile(id: string): boolean;
}

function parseJsonColumn(raw: string, columnName: string, profileId: string): unknown {
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`Invalid JSON in game_profiles.${columnName} for profile "${profileId}"`, {
      cause: error,
    });
  }
}

function profileToParams(profile: GameProfile): UpsertGameProfileParams {
  return {
    $id: profile.id,
    $name: profile.name,
    $executable_name: profile.executableName,
    $enabled: profile.enabled ? 1 : 0,
    $governor_mode: profile.governorMode,
    $target_fps: profile.targetFps ?? null,
    $cpu_affinity_json: profile.cpuAffinity ? JSON.stringify(profile.cpuAffinity) : null,
    $refresh_rate_hz: profile.refreshRateHz ?? null,
    $audio_output_device_id: profile.audioOutputDeviceId ?? null,
    $windows_power_plan_guid: profile.windowsPowerPlanGuid ?? null,
    $gpu_power_limit_watts: profile.gpuPowerLimitWatts ?? null,
    $throttled_processes_json: JSON.stringify(profile.throttledProcesses),
  };
}

function rowToProfile(row: GameProfileRow): GameProfile {
  const candidate: Record<string, unknown> = {
    id: row.id,
    name: row.name,
    executableName: row.executable_name,
    enabled: row.enabled === 1,
    governorMode: row.governor_mode,
    throttledProcesses: parseJsonColumn(
      row.throttled_processes_json,
      "throttled_processes_json",
      row.id,
    ),
  };

  if (row.target_fps !== null) {
    candidate.targetFps = row.target_fps;
  }
  if (row.cpu_affinity_json !== null) {
    candidate.cpuAffinity = parseJsonColumn(row.cpu_affinity_json, "cpu_affinity_json", row.id);
  }
  if (row.refresh_rate_hz !== null) {
    candidate.refreshRateHz = row.refresh_rate_hz;
  }
  if (row.audio_output_device_id !== null) {
    candidate.audioOutputDeviceId = row.audio_output_device_id;
  }
  if (row.windows_power_plan_guid !== null) {
    candidate.windowsPowerPlanGuid = row.windows_power_plan_guid;
  }
  if (row.gpu_power_limit_watts !== null) {
    candidate.gpuPowerLimitWatts = row.gpu_power_limit_watts;
  }

  return GameProfileSchema.parse(candidate);
}

export function createGameProfilesRepository(
  telemetryDb: TelemetryDatabase,
): GameProfilesRepository {
  const { db } = telemetryDb;

  const upsertStmt = db.query<void, UpsertGameProfileParams>(`
    INSERT INTO game_profiles (
      id,
      name,
      executable_name,
      enabled,
      governor_mode,
      target_fps,
      cpu_affinity_json,
      refresh_rate_hz,
      audio_output_device_id,
      windows_power_plan_guid,
      gpu_power_limit_watts,
      throttled_processes_json
    ) VALUES (
      $id,
      $name,
      $executable_name,
      $enabled,
      $governor_mode,
      $target_fps,
      $cpu_affinity_json,
      $refresh_rate_hz,
      $audio_output_device_id,
      $windows_power_plan_guid,
      $gpu_power_limit_watts,
      $throttled_processes_json
    )
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      executable_name = excluded.executable_name,
      enabled = excluded.enabled,
      governor_mode = excluded.governor_mode,
      target_fps = excluded.target_fps,
      cpu_affinity_json = excluded.cpu_affinity_json,
      refresh_rate_hz = excluded.refresh_rate_hz,
      audio_output_device_id = excluded.audio_output_device_id,
      windows_power_plan_guid = excluded.windows_power_plan_guid,
      gpu_power_limit_watts = excluded.gpu_power_limit_watts,
      throttled_processes_json = excluded.throttled_processes_json
  `);

  const getByIdStmt = db.query<GameProfileRow, { readonly $id: string }>(
    `SELECT ${PROFILE_SELECT_COLUMNS} FROM game_profiles WHERE id = $id`,
  );

  const findByExecutableAllStmt = db.query<GameProfileRow, { readonly $executable_name: string }>(
    `SELECT ${PROFILE_SELECT_COLUMNS}
     FROM game_profiles
     WHERE executable_name = $executable_name COLLATE NOCASE
     ORDER BY name ASC, id ASC`,
  );

  const findByExecutableEnabledStmt = db.query<
    GameProfileRow,
    { readonly $executable_name: string }
  >(
    `SELECT ${PROFILE_SELECT_COLUMNS}
     FROM game_profiles
     WHERE executable_name = $executable_name COLLATE NOCASE
       AND enabled = 1
     ORDER BY name ASC, id ASC`,
  );

  const listAllStmt = db.query<GameProfileRow, []>(
    `SELECT ${PROFILE_SELECT_COLUMNS} FROM game_profiles ORDER BY name ASC, id ASC`,
  );

  const deleteByIdStmt = db.query<void, { readonly $id: string }>(
    "DELETE FROM game_profiles WHERE id = $id",
  );

  const upsertTx = db.transaction((params: UpsertGameProfileParams) => {
    upsertStmt.run(params);
  });

  const deleteTx = db.transaction((id: string): boolean => {
    const result = deleteByIdStmt.run({ $id: id });
    return result.changes > 0;
  });

  function assertWritable(operation: string): void {
    if (telemetryDb.isReadonly) {
      throw new Error(`Cannot ${operation} on a read-only database connection`);
    }
  }

  return {
    upsertProfile(input: GameProfileInput): GameProfile {
      assertWritable("upsert game profile");
      const validated = GameProfileSchema.parse(input);
      upsertTx.immediate(profileToParams(validated));
      return validated;
    },

    getProfileById(id: string): GameProfile | null {
      const row = getByIdStmt.get({ $id: id });
      return row ? rowToProfile(row) : null;
    },

    findProfilesByExecutable(
      executableName: string,
      options: FindProfilesOptions = {},
    ): GameProfile[] {
      const stmt = options.enabledOnly ? findByExecutableEnabledStmt : findByExecutableAllStmt;
      return stmt.all({ $executable_name: executableName }).map(rowToProfile);
    },

    listProfiles(): GameProfile[] {
      return listAllStmt.all().map(rowToProfile);
    },

    deleteProfile(id: string): boolean {
      assertWritable("delete game profile");
      try {
        return deleteTx.immediate(id);
      } catch (error) {
        if (error instanceof Error && error.message.includes(ACTIVE_ROLLBACK_TRIGGER_FRAGMENT)) {
          throw new ActiveRollbackConstraintError(id, { cause: error });
        }
        throw error;
      }
    },
  };
}
