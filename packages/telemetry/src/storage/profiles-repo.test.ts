import type { CpuAffinityConfig, GameProfileInput } from "@governor/contracts";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openTelemetryDatabase, type TelemetryDatabase } from "./database";
import { ActiveRollbackConstraintError, createGameProfilesRepository } from "./profiles-repo";

const openedHandles: TelemetryDatabase[] = [];
const tempDirs: string[] = [];

function createTestDb(): TelemetryDatabase {
  const handle = openTelemetryDatabase(":memory:");
  openedHandles.push(handle);
  return handle;
}

function createTempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "governor-profiles-repo-"));
  tempDirs.push(dir);
  return join(dir, "telemetry.db");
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

const fullProfileInput: GameProfileInput = {
  id: "prof_eldenring",
  name: "Elden Ring — Quiet 120 FPS",
  executableName: "eldenring.exe",
  enabled: true,
  governorMode: "target_fps_efficiency",
  targetFps: 120,
  cpuAffinity: { preset: "p_cores" },
  refreshRateHz: 144,
  audioOutputDeviceId: "headset-usb-01",
  windowsPowerPlanGuid: "381b4222-f694-41f0-9685-ff5bb260df2e",
  gpuPowerLimitWatts: 220.5,
  throttledProcesses: ["chrome.exe", "Discord.exe"],
};

describe("createGameProfilesRepository", () => {
  test("inserts, reads, updates, and clears optional fields via upsertProfile", () => {
    const telemetryDb = createTestDb();
    const repo = createGameProfilesRepository(telemetryDb);

    expect(repo.getProfileById("missing")).toBeNull();

    const minimal = repo.upsertProfile({
      id: "prof_minimal",
      name: "Observe Only",
      executableName: "valorant.exe",
      enabled: true,
      governorMode: "off",
    });

    expect(minimal).toEqual({
      id: "prof_minimal",
      name: "Observe Only",
      executableName: "valorant.exe",
      enabled: true,
      governorMode: "off",
      throttledProcesses: [],
    });
    expect(repo.getProfileById("prof_minimal")).toEqual(minimal);

    const createdFull = repo.upsertProfile(fullProfileInput);
    expect(repo.getProfileById("prof_eldenring")).toEqual(createdFull);

    // Updating the same id replaces all fields and clears removed optionals.
    const downgraded = repo.upsertProfile({
      id: "prof_eldenring",
      name: "Elden Ring — Stock Observe",
      executableName: "eldenring.exe",
      enabled: false,
      governorMode: "off",
    });

    expect(repo.getProfileById("prof_eldenring")).toEqual({
      id: "prof_eldenring",
      name: "Elden Ring — Stock Observe",
      executableName: "eldenring.exe",
      enabled: false,
      governorMode: "off",
      throttledProcesses: [],
    });
    expect(downgraded.targetFps).toBeUndefined();
    expect(downgraded.cpuAffinity).toBeUndefined();
  });

  test("round-trips every CpuAffinityConfig discriminated union variant", () => {
    const telemetryDb = createTestDb();
    const repo = createGameProfilesRepository(telemetryDb);

    const variants: readonly CpuAffinityConfig[] = [
      { preset: "auto" },
      { preset: "p_cores" },
      { preset: "ccd0" },
      { preset: "custom", coreIndices: [0, 2, 4, 6] },
    ];

    for (const [index, cpuAffinity] of variants.entries()) {
      const id = `prof_aff_${index}`;
      repo.upsertProfile({
        id,
        name: `Affinity ${index}`,
        executableName: "Cyberpunk2077.exe",
        enabled: true,
        governorMode: "max_smoothness",
        cpuAffinity,
      });

      expect(repo.getProfileById(id)?.cpuAffinity).toEqual(cpuAffinity);
    }
  });

  test("finds profiles case-insensitively by executableName and respects enabledOnly", () => {
    const telemetryDb = createTestDb();
    const repo = createGameProfilesRepository(telemetryDb);

    repo.upsertProfile({
      id: "prof_val_quiet",
      name: "Valorant Quiet",
      executableName: "VALORANT-Win64-Shipping.exe",
      enabled: false,
      governorMode: "target_fps_efficiency",
      targetFps: 144,
    });
    repo.upsertProfile({
      id: "prof_val_comp",
      name: "Valorant Competitive",
      executableName: "valorant-win64-shipping.exe",
      enabled: true,
      governorMode: "max_smoothness",
      refreshRateHz: 240,
    });
    repo.upsertProfile({
      id: "prof_other",
      name: "Apex Default",
      executableName: "r5apex.exe",
      enabled: true,
      governorMode: "off",
    });

    const allValorant = repo.findProfilesByExecutable("Valorant-Win64-Shipping.EXE");
    expect(allValorant.map((p) => p.id)).toEqual(["prof_val_comp", "prof_val_quiet"]);

    const enabledOnly = repo.findProfilesByExecutable("VALORANT-WIN64-SHIPPING.EXE", {
      enabledOnly: true,
    });
    expect(enabledOnly.map((p) => p.id)).toEqual(["prof_val_comp"]);

    const allProfiles = repo.listProfiles();
    expect(allProfiles.map((p) => p.name)).toEqual([
      "Apex Default",
      "Valorant Competitive",
      "Valorant Quiet",
    ]);
  });

  test("rejects invalid profiles on write and corrupted JSON on read", () => {
    const telemetryDb = createTestDb();
    const repo = createGameProfilesRepository(telemetryDb);

    expect(() =>
      repo.upsertProfile({
        id: "prof_invalid",
        name: "Missing Target FPS",
        executableName: "game.exe",
        enabled: true,
        governorMode: "target_fps_efficiency",
      }),
    ).toThrow();

    expect(() =>
      repo.upsertProfile({
        id: "prof_bad_cores",
        name: "Empty Custom Cores",
        executableName: "game.exe",
        enabled: true,
        governorMode: "off",
        cpuAffinity: { preset: "custom", coreIndices: [] },
      }),
    ).toThrow();

    // Inject malformed JSON directly into SQLite to verify read-side protection.
    telemetryDb.db.run(
      `INSERT INTO game_profiles (
         id, name, executable_name, enabled, governor_mode, throttled_processes_json
       ) VALUES ('prof_corrupt', 'Corrupt', 'game.exe', 1, 'off', '{not-json')`,
    );

    expect(() => repo.getProfileById("prof_corrupt")).toThrow(/Invalid JSON/i);
  });

  test("deleteProfile returns boolean and throws ActiveRollbackConstraintError when blocked by trigger", () => {
    const telemetryDb = createTestDb();
    const repo = createGameProfilesRepository(telemetryDb);

    repo.upsertProfile(fullProfileInput);
    expect(repo.deleteProfile("does_not_exist")).toBe(false);

    // Seed an active rollback snapshot referencing this profile.
    telemetryDb.db.run(
      `INSERT INTO sessions (session_id, executable_name, profile_id, profile_label, started_at_ms)
       VALUES ('sess_1', 'eldenring.exe', 'prof_eldenring', 'Elden Ring', 1700000000000)`,
    );
    telemetryDb.db.run(
      `INSERT INTO rollback_snapshots (
         snapshot_id, session_id, profile_id, captured_at_ms, reverted_at_ms, status, original_state_json
       ) VALUES (
         'rb_1', 'sess_1', 'prof_eldenring', 1700000000000, NULL, 'active',
         '{"refreshRateHz":60,"audioOutputDeviceId":null,"windowsPowerPlanGuid":null,"gpuPowerLimitWatts":null,"throttledPids":[]}'
       )`,
    );

    let caughtError: unknown;
    try {
      repo.deleteProfile("prof_eldenring");
    } catch (error) {
      caughtError = error;
    }

    expect(caughtError).toBeInstanceOf(ActiveRollbackConstraintError);
    expect((caughtError as ActiveRollbackConstraintError).profileId).toBe("prof_eldenring");

    // Once the snapshot is reverted, deletion succeeds.
    telemetryDb.db.run(
      "UPDATE rollback_snapshots SET status = 'reverted', reverted_at_ms = 1700000005000 WHERE snapshot_id = 'rb_1'",
    );
    expect(repo.deleteProfile("prof_eldenring")).toBe(true);
    expect(repo.getProfileById("prof_eldenring")).toBeNull();
  });

  test("allows read operations on a readonly connection while rejecting write methods", () => {
    const dbPath = createTempDbPath();
    const writerDb = openTelemetryDatabase(dbPath);
    openedHandles.push(writerDb);

    const writerRepo = createGameProfilesRepository(writerDb);
    writerRepo.upsertProfile(fullProfileInput);

    const readerDb = openTelemetryDatabase(dbPath, { readonly: true });
    openedHandles.push(readerDb);
    const readerRepo = createGameProfilesRepository(readerDb);

    expect(readerRepo.getProfileById("prof_eldenring")?.name).toBe(fullProfileInput.name);
    expect(readerRepo.listProfiles()).toHaveLength(1);
    expect(readerRepo.findProfilesByExecutable("ELDENRING.EXE")).toHaveLength(1);

    expect(() => readerRepo.upsertProfile(fullProfileInput)).toThrow(/read-only/i);
    expect(() => readerRepo.deleteProfile("prof_eldenring")).toThrow(/read-only/i);
  });
});
