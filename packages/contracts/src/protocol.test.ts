import { describe, expect, test } from "bun:test";
import { DaemonEventSchema, ProtocolMessageSchema, UiCommandSchema } from "./protocol";
import { CONTRACTS_SCHEMA_VERSION } from "./version";

const baseEnvelope = {
  version: CONTRACTS_SCHEMA_VERSION,
  sentAtMs: 1765980123456,
};

const overlayTickEvent = {
  ...baseEnvelope,
  type: "OVERLAY_METRICS_TICK",
  payload: {
    fps: 119.8,
    onePercentLowFps: 108.4,
    recentFrameTimesMs: [8.2, 8.4, 8.3, 8.5],
    gpuBoundRatio: 0.94,
    cpuTempC: 68.5,
    gpuTempC: 71.0,
    gpuPowerWatts: 218.0,
  },
};

const sessionStateEvent = {
  ...baseEnvelope,
  type: "SESSION_STATE_CHANGED",
  payload: {
    state: "active",
    sessionId: "sess_01",
    executableName: "eldenring.exe",
    profileId: "prof_eldenring",
  },
};

const stutterDetectedEvent = {
  ...baseEnvelope,
  type: "STUTTER_DETECTED",
  payload: {
    id: "stut_019",
    sessionId: "sess_01",
    timestampMs: 148245.1,
    windowStartMs: 148045.1,
    windowEndMs: 148295.1,
    frameTimeMs: 46.8,
    baselineFrameTimeMs: 8.4,
    severity: "major",
    attributions: [
      {
        causeType: "background_disk_spike",
        confidence: 0.89,
        summary: "MsMpEng.exe spiked disk writes.",
        culpritProcess: "MsMpEng.exe",
        evidence: { diskWriteBytesPerSec: 84000000 },
      },
    ],
  },
};

const governorActionEvent = {
  ...baseEnvelope,
  type: "GOVERNOR_ACTION",
  payload: {
    sessionId: "sess_01",
    knob: "gpu_power_limit",
    previousValue: 260,
    nextValue: 240,
    reason: "Sustained headroom above 120 FPS target.",
  },
};

const rollbackStatusEvent = {
  ...baseEnvelope,
  type: "ROLLBACK_STATUS",
  payload: {
    snapshotId: "rb_772",
    sessionId: "sess_01",
    profileId: "prof_eldenring",
    capturedAtMs: 1765980000000,
    revertedAtMs: 1765980900000,
    status: "reverted",
    originalState: {
      refreshRateHz: 60,
      audioOutputDeviceId: null,
      windowsPowerPlanGuid: null,
      gpuPowerLimitWatts: 300,
      throttledPids: [],
    },
  },
};

const uiCommands = [
  {
    ...baseEnvelope,
    type: "UPSERT_GAME_PROFILE",
    payload: {
      profile: {
        id: "prof_eldenring",
        name: "Elden Ring",
        executableName: "eldenring.exe",
        enabled: true,
        governorMode: "off",
      },
    },
  },
  {
    ...baseEnvelope,
    type: "DELETE_GAME_PROFILE",
    payload: { profileId: "prof_eldenring" },
  },
  {
    ...baseEnvelope,
    type: "SET_OVERLAY_VISIBILITY",
    payload: { visible: false },
  },
  {
    ...baseEnvelope,
    type: "REQUEST_DIAGNOSTICS_REPORT",
    payload: { sessionId: "sess_01" },
  },
  {
    ...baseEnvelope,
    type: "REQUEST_AB_DIFF",
    payload: { baselineSessionId: "sess_stock_01", candidateSessionId: "sess_gov_02" },
  },
  {
    ...baseEnvelope,
    type: "FORCE_ROLLBACK",
    payload: { snapshotId: "rb_772" },
  },
];

describe("DaemonEventSchema", () => {
  test("accepts all five daemon event variants", () => {
    for (const event of [
      overlayTickEvent,
      sessionStateEvent,
      stutterDetectedEvent,
      governorActionEvent,
      rollbackStatusEvent,
    ]) {
      expect(DaemonEventSchema.safeParse(event).success).toBe(true);
    }
  });

  test("rejects wrong protocol version and rejects UI commands", () => {
    expect(DaemonEventSchema.safeParse({ ...overlayTickEvent, version: 99 }).success).toBe(false);
    expect(DaemonEventSchema.safeParse(uiCommands[2]).success).toBe(false);
  });
});

describe("UiCommandSchema", () => {
  test("accepts all six UI command variants", () => {
    for (const command of uiCommands) {
      expect(UiCommandSchema.safeParse(command).success).toBe(true);
    }
  });

  test("rejects malformed command payload and rejects daemon events", () => {
    expect(
      UiCommandSchema.safeParse({
        ...baseEnvelope,
        type: "SET_OVERLAY_VISIBILITY",
        payload: {},
      }).success,
    ).toBe(false);
    expect(UiCommandSchema.safeParse(overlayTickEvent).success).toBe(false);
  });
});

describe("ProtocolMessageSchema", () => {
  test("accepts both daemon events and UI commands", () => {
    expect(ProtocolMessageSchema.safeParse(overlayTickEvent).success).toBe(true);
    expect(ProtocolMessageSchema.safeParse(uiCommands[0]).success).toBe(true);
  });

  test("rejects unknown message type discriminant", () => {
    expect(
      ProtocolMessageSchema.safeParse({
        ...baseEnvelope,
        type: "UNKNOWN_MESSAGE",
        payload: {},
      }).success,
    ).toBe(false);
  });
});
