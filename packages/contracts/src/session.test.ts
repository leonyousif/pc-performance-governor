import { describe, expect, test } from "bun:test";
import { AbSessionDiffSchema, SessionSummarySchema } from "./session";

const validMetrics = {
  avgFps: 118.4,
  onePercentLowFps: 98.2,
  zeroPointOnePercentLowFps: 81.5,
  avgFrameTimeMs: 8.45,
  frametimeP99Ms: 11.9,
  stutterCount: 2,
  avgCpuTempC: 67.2,
  avgGpuTempC: 69.8,
  avgGpuPowerWatts: 215.0,
  gpuBoundRatio: 0.91,
};

const validSessionSummary = {
  sessionId: "sess_gov_02",
  executableName: "eldenring.exe",
  profileId: "prof_eldenring",
  profileLabel: "Quiet 120 FPS",
  startedAtMs: 1765980000000,
  endedAtMs: 1765981800000,
  durationSec: 1800,
  frameCount: 213120,
  metrics: validMetrics,
};

const validAbDiff = {
  baselineSessionId: "sess_stock_01",
  candidateSessionId: "sess_gov_02",
  deltas: {
    avgFpsDelta: -0.4,
    onePercentLowFpsDelta: 14.2,
    zeroPointOnePercentLowFpsDelta: 18.6,
    stutterCountDelta: -9,
    avgGpuTempCDelta: -7.5,
    avgGpuPowerWattsDelta: -44.0,
    fpsPerWattDelta: 0.11,
  },
};

describe("SessionSummarySchema", () => {
  test("accepts an in-progress Stock Windows session", () => {
    const result = SessionSummarySchema.safeParse({
      ...validSessionSummary,
      profileId: null,
      profileLabel: "Stock Windows",
      endedAtMs: null,
    });
    expect(result.success).toBe(true);
  });

  test("accepts a completed Profile session", () => {
    const result = SessionSummarySchema.safeParse(validSessionSummary);
    expect(result.success).toBe(true);
  });

  test("rejects endedAtMs earlier than startedAtMs", () => {
    const result = SessionSummarySchema.safeParse({
      ...validSessionSummary,
      endedAtMs: validSessionSummary.startedAtMs - 1,
    });
    expect(result.success).toBe(false);
  });

  test("rejects gpuBoundRatio outside [0, 1] and negative stutterCount", () => {
    expect(
      SessionSummarySchema.safeParse({
        ...validSessionSummary,
        metrics: { ...validMetrics, gpuBoundRatio: 1.2 },
      }).success,
    ).toBe(false);

    expect(
      SessionSummarySchema.safeParse({
        ...validSessionSummary,
        metrics: { ...validMetrics, stutterCount: -1 },
      }).success,
    ).toBe(false);
  });
});

describe("AbSessionDiffSchema", () => {
  test("accepts valid Stock vs Profile deltas including negative improvements and nulls", () => {
    expect(AbSessionDiffSchema.safeParse(validAbDiff).success).toBe(true);
    expect(
      AbSessionDiffSchema.safeParse({
        ...validAbDiff,
        deltas: {
          ...validAbDiff.deltas,
          avgGpuTempCDelta: null,
          avgGpuPowerWattsDelta: null,
          fpsPerWattDelta: null,
        },
      }).success,
    ).toBe(true);
  });

  test("rejects comparing a session against itself", () => {
    const result = AbSessionDiffSchema.safeParse({
      ...validAbDiff,
      candidateSessionId: validAbDiff.baselineSessionId,
    });
    expect(result.success).toBe(false);
  });

  test("rejects non-integer stutterCountDelta", () => {
    const result = AbSessionDiffSchema.safeParse({
      ...validAbDiff,
      deltas: { ...validAbDiff.deltas, stutterCountDelta: -2.5 },
    });
    expect(result.success).toBe(false);
  });
});
