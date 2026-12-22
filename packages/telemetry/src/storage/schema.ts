export const LATEST_SCHEMA_VERSION = 1 as const;

export const SCHEMA_V1_STATEMENTS: readonly string[] = [
  `CREATE TABLE game_profiles (
    id TEXT PRIMARY KEY CHECK (length(id) > 0),
    name TEXT NOT NULL CHECK (length(name) > 0),
    executable_name TEXT NOT NULL CHECK (length(executable_name) > 0),
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    governor_mode TEXT NOT NULL CHECK (
      governor_mode IN ('off', 'target_fps_efficiency', 'max_smoothness')
    ),
    target_fps INTEGER CHECK (
      target_fps IS NULL OR (target_fps >= 30 AND target_fps <= 1000)
    ),
    cpu_affinity_json TEXT,
    refresh_rate_hz INTEGER CHECK (
      refresh_rate_hz IS NULL OR (refresh_rate_hz >= 30 AND refresh_rate_hz <= 600)
    ),
    audio_output_device_id TEXT CHECK (
      audio_output_device_id IS NULL OR length(audio_output_device_id) > 0
    ),
    windows_power_plan_guid TEXT CHECK (
      windows_power_plan_guid IS NULL OR length(windows_power_plan_guid) > 0
    ),
    gpu_power_limit_watts REAL CHECK (
      gpu_power_limit_watts IS NULL
      OR (gpu_power_limit_watts > 0 AND gpu_power_limit_watts <= 1000)
    ),
    throttled_processes_json TEXT NOT NULL DEFAULT '[]',
    CHECK (governor_mode != 'target_fps_efficiency' OR target_fps IS NOT NULL)
  )`,

  `CREATE INDEX idx_game_profiles_executable_name
    ON game_profiles(executable_name COLLATE NOCASE)`,

  `CREATE TABLE sessions (
    session_id TEXT PRIMARY KEY CHECK (length(session_id) > 0),
    executable_name TEXT NOT NULL CHECK (length(executable_name) > 0),
    profile_id TEXT REFERENCES game_profiles(id) ON DELETE SET NULL,
    profile_label TEXT NOT NULL CHECK (length(profile_label) > 0),
    started_at_ms INTEGER NOT NULL CHECK (started_at_ms > 0),
    ended_at_ms INTEGER CHECK (ended_at_ms IS NULL OR ended_at_ms >= started_at_ms),
    duration_sec REAL CHECK (duration_sec IS NULL OR duration_sec >= 0),
    frame_count INTEGER NOT NULL DEFAULT 0 CHECK (frame_count >= 0),
    avg_fps REAL CHECK (avg_fps IS NULL OR avg_fps >= 0),
    one_percent_low_fps REAL CHECK (
      one_percent_low_fps IS NULL OR one_percent_low_fps >= 0
    ),
    zero_point_one_percent_low_fps REAL CHECK (
      zero_point_one_percent_low_fps IS NULL OR zero_point_one_percent_low_fps >= 0
    ),
    avg_frame_time_ms REAL CHECK (avg_frame_time_ms IS NULL OR avg_frame_time_ms > 0),
    frametime_p99_ms REAL CHECK (frametime_p99_ms IS NULL OR frametime_p99_ms > 0),
    stutter_count INTEGER CHECK (stutter_count IS NULL OR stutter_count >= 0),
    avg_cpu_temp_c REAL,
    avg_gpu_temp_c REAL,
    avg_gpu_power_watts REAL CHECK (
      avg_gpu_power_watts IS NULL OR avg_gpu_power_watts >= 0
    ),
    gpu_bound_ratio REAL CHECK (
      gpu_bound_ratio IS NULL OR (gpu_bound_ratio >= 0 AND gpu_bound_ratio <= 1)
    ),
    raw_pruned_at_ms INTEGER CHECK (raw_pruned_at_ms IS NULL OR raw_pruned_at_ms > 0)
  )`,

  `CREATE INDEX idx_sessions_started_at
    ON sessions(started_at_ms DESC)`,

  `CREATE INDEX idx_sessions_executable_started_at
    ON sessions(executable_name COLLATE NOCASE, started_at_ms DESC)`,

  `CREATE TABLE frame_samples (
    id INTEGER PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
    timestamp_ms REAL NOT NULL CHECK (timestamp_ms >= 0),
    process_id INTEGER NOT NULL CHECK (process_id > 0),
    process_name TEXT NOT NULL CHECK (length(process_name) > 0),
    frame_time_ms REAL NOT NULL CHECK (frame_time_ms > 0),
    gpu_busy_ms REAL CHECK (gpu_busy_ms IS NULL OR gpu_busy_ms >= 0),
    display_latency_ms REAL CHECK (display_latency_ms IS NULL OR display_latency_ms >= 0)
  )`,

  `CREATE INDEX idx_frame_samples_session_ts
    ON frame_samples(session_id, timestamp_ms)`,

  `CREATE TABLE hardware_samples (
    id INTEGER PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
    timestamp_ms REAL NOT NULL CHECK (timestamp_ms >= 0),
    cpu_temp_c REAL CHECK (
      cpu_temp_c IS NULL OR (cpu_temp_c >= -20 AND cpu_temp_c <= 150)
    ),
    cpu_clock_mhz REAL CHECK (cpu_clock_mhz IS NULL OR cpu_clock_mhz >= 0),
    cpu_power_watts REAL CHECK (cpu_power_watts IS NULL OR cpu_power_watts >= 0),
    gpu_temp_c REAL CHECK (
      gpu_temp_c IS NULL OR (gpu_temp_c >= -20 AND gpu_temp_c <= 150)
    ),
    gpu_clock_mhz REAL CHECK (gpu_clock_mhz IS NULL OR gpu_clock_mhz >= 0),
    gpu_power_watts REAL CHECK (gpu_power_watts IS NULL OR gpu_power_watts >= 0),
    vram_used_mb REAL CHECK (vram_used_mb IS NULL OR vram_used_mb >= 0),
    vram_total_mb REAL CHECK (vram_total_mb IS NULL OR vram_total_mb > 0),
    is_thermal_throttling INTEGER CHECK (
      is_thermal_throttling IS NULL OR is_thermal_throttling IN (0, 1)
    ),
    is_power_throttling INTEGER CHECK (
      is_power_throttling IS NULL OR is_power_throttling IN (0, 1)
    ),
    top_process_spikes_json TEXT NOT NULL DEFAULT '[]'
  )`,

  `CREATE INDEX idx_hardware_samples_session_ts
    ON hardware_samples(session_id, timestamp_ms)`,

  `CREATE TABLE rollback_snapshots (
    snapshot_id TEXT PRIMARY KEY CHECK (length(snapshot_id) > 0),
    session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE RESTRICT,
    profile_id TEXT NOT NULL CHECK (length(profile_id) > 0),
    captured_at_ms INTEGER NOT NULL CHECK (captured_at_ms > 0),
    reverted_at_ms INTEGER CHECK (
      reverted_at_ms IS NULL OR reverted_at_ms >= captured_at_ms
    ),
    status TEXT NOT NULL CHECK (status IN ('active', 'reverted', 'failed')),
    original_state_json TEXT NOT NULL,
    CHECK (
      status != 'reverted'
      OR (reverted_at_ms IS NOT NULL AND reverted_at_ms >= captured_at_ms)
    )
  )`,

  `CREATE INDEX idx_rollback_snapshots_status_captured
    ON rollback_snapshots(status, captured_at_ms DESC)`,

  `CREATE INDEX idx_rollback_snapshots_profile_status
    ON rollback_snapshots(profile_id, status)`,

  `CREATE TRIGGER trg_prevent_delete_profile_with_active_rollback
  BEFORE DELETE ON game_profiles
  FOR EACH ROW
  WHEN EXISTS (
    SELECT 1
    FROM rollback_snapshots
    WHERE profile_id = OLD.id AND status = 'active'
  )
  BEGIN
    SELECT RAISE(
      ABORT,
      'Cannot delete game_profile while an active rollback_snapshot references it'
    );
  END`,
];
