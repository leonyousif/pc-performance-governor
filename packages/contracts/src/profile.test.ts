import { describe, expect, test } from "bun:test";
import { CpuAffinityConfigSchema, GameProfileSchema, RollbackSnapshotSchema } from "./profile";

const validProfile = {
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
  gpuPowerLimitWatts: 220,
  throttledProcesses: ["chrome.exe", "Discord.exe"],
};

const validRollbackSnapshot = {
  snapshotId: "rb_772",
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
};

describe("CpuAffinityConfigSchema", () => {
  test("accepts standard presets and non-empty custom coreIndices", () => {
    expect(CpuAffinityConfigSchema.safeParse({ preset: "auto" }).success).toBe(true);
    expect(CpuAffinityConfigSchema.safeParse({ preset: "p_cores" }).success).toBe(true);
    expect(CpuAffinityConfigSchema.safeParse({ preset: "ccd0" }).success).toBe(true);
    expect(
      CpuAffinityConfigSchema.safeParse({ preset: "custom", coreIndices: [0, 1, 2, 3] }).success,
    ).toBe(true);
  });

  test("rejects custom preset with missing, empty, or negative coreIndices", () => {
    expect(CpuAffinityConfigSchema.safeParse({ preset: "custom" }).success).toBe(false);
    expect(CpuAffinityConfigSchema.safeParse({ preset: "custom", coreIndices: [] }).success).toBe(
      false,
    );
    expect(
      CpuAffinityConfigSchema.safeParse({ preset: "custom", coreIndices: [0, -1] }).success,
    ).toBe(false);
  });
});

describe("GameProfileSchema", () => {
  test("accepts a minimal profile and defaults throttledProcesses to empty array", () => {
    const result = GameProfileSchema.safeParse({
      id: "prof_minimal",
      name: "Observe Only",
      executableName: "valorant.exe",
      enabled: true,
      governorMode: "off",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toMatchObject({ throttledProcesses: [] });
    }
  });

  test("accepts a full target_fps_efficiency profile", () => {
    const result = GameProfileSchema.safeParse(validProfile);
    expect(result.success).toBe(true);
  });

  test("rejects target_fps_efficiency mode when targetFps is omitted", () => {
    const { targetFps: _omitted, ...withoutTarget } = validProfile;
    const result = GameProfileSchema.safeParse(withoutTarget);
    expect(result.success).toBe(false);
  });

  test("rejects out-of-range targetFps, refreshRateHz, and gpuPowerLimitWatts", () => {
    expect(GameProfileSchema.safeParse({ ...validProfile, targetFps: 15 }).success).toBe(false);
    expect(GameProfileSchema.safeParse({ ...validProfile, refreshRateHz: 1000 }).success).toBe(
      false,
    );
    expect(GameProfileSchema.safeParse({ ...validProfile, gpuPowerLimitWatts: 0 }).success).toBe(
      false,
    );
  });
});

describe("RollbackSnapshotSchema", () => {
  test("accepts active and properly reverted snapshots", () => {
    expect(RollbackSnapshotSchema.safeParse(validRollbackSnapshot).success).toBe(true);
    expect(
      RollbackSnapshotSchema.safeParse({
        ...validRollbackSnapshot,
        status: "reverted",
        revertedAtMs: validRollbackSnapshot.capturedAtMs + 3600000,
      }).success,
    ).toBe(true);
  });

  test("rejects reverted snapshot with null or earlier revertedAtMs", () => {
    expect(
      RollbackSnapshotSchema.safeParse({
        ...validRollbackSnapshot,
        status: "reverted",
        revertedAtMs: null,
      }).success,
    ).toBe(false);

    expect(
      RollbackSnapshotSchema.safeParse({
        ...validRollbackSnapshot,
        status: "reverted",
        revertedAtMs: validRollbackSnapshot.capturedAtMs - 1000,
      }).success,
    ).toBe(false);
  });
});
