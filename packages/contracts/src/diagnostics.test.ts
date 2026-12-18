import { describe, expect, test } from "bun:test";
import {
  DiagnosticsReportSchema,
  StutterAttributionSchema,
  StutterEventSchema,
} from "./diagnostics";

const validAttribution = {
  causeType: "background_disk_spike",
  confidence: 0.89,
  summary: "Windows Defender (MsMpEng.exe) wrote 84 MB/s during the stutter window.",
  culpritProcess: "MsMpEng.exe",
  evidence: {
    diskWriteBytesPerSec: 84000000,
    cpuPercent: 19.4,
    duringGameplay: true,
  },
};

const validStutterEvent = {
  id: "stut_019",
  sessionId: "sess_01",
  timestampMs: 148245.1,
  windowStartMs: 148045.1,
  windowEndMs: 148295.1,
  frameTimeMs: 46.8,
  baselineFrameTimeMs: 8.4,
  severity: "major",
  attributions: [validAttribution],
};

const validReport = {
  sessionId: "sess_01",
  generatedAtMs: 1765980500000,
  stutterThresholdMs: 25,
  totalStutters: 1,
  events: [validStutterEvent],
  causeCounts: {
    background_disk_spike: 1,
  },
  recommendations: [
    {
      actionType: "throttle_process",
      title: "Throttle MsMpEng.exe background I/O",
      reason: "Correlated with 1 major stutter during gameplay.",
      targetProcess: "MsMpEng.exe",
    },
  ],
};

describe("StutterAttributionSchema", () => {
  test("accepts a valid attribution with culprit process and evidence", () => {
    const result = StutterAttributionSchema.safeParse(validAttribution);
    expect(result.success).toBe(true);
  });

  test("accepts null culpritProcess for hardware causes", () => {
    const result = StutterAttributionSchema.safeParse({
      causeType: "gpu_thermal_throttle",
      confidence: 0.92,
      summary: "GPU hit 88C and dropped 320 MHz.",
      culpritProcess: null,
      evidence: { gpuTempC: 88, clockDropMhz: 320 },
    });
    expect(result.success).toBe(true);
  });

  test("rejects confidence outside [0, 1] and unknown causeType", () => {
    expect(
      StutterAttributionSchema.safeParse({ ...validAttribution, confidence: -0.05 }).success,
    ).toBe(false);
    expect(
      StutterAttributionSchema.safeParse({ ...validAttribution, confidence: 1.05 }).success,
    ).toBe(false);
    expect(
      StutterAttributionSchema.safeParse({ ...validAttribution, causeType: "cosmic_ray" }).success,
    ).toBe(false);
  });
});

describe("StutterEventSchema", () => {
  test("accepts a valid stutter event with ranked attributions", () => {
    const result = StutterEventSchema.safeParse(validStutterEvent);
    expect(result.success).toBe(true);
  });

  test("rejects empty attributions array", () => {
    const result = StutterEventSchema.safeParse({
      ...validStutterEvent,
      attributions: [],
    });
    expect(result.success).toBe(false);
  });

  test("rejects timestampMs outside [windowStartMs, windowEndMs]", () => {
    expect(
      StutterEventSchema.safeParse({
        ...validStutterEvent,
        windowStartMs: 148250.0,
      }).success,
    ).toBe(false);

    expect(
      StutterEventSchema.safeParse({
        ...validStutterEvent,
        windowEndMs: 148200.0,
      }).success,
    ).toBe(false);
  });
});

describe("DiagnosticsReportSchema", () => {
  test("accepts a valid report with events and recommendations", () => {
    const result = DiagnosticsReportSchema.safeParse(validReport);
    expect(result.success).toBe(true);
  });

  test("accepts a clean zero-stutter session report", () => {
    const result = DiagnosticsReportSchema.safeParse({
      ...validReport,
      totalStutters: 0,
      events: [],
      causeCounts: {},
      recommendations: [],
    });
    expect(result.success).toBe(true);
  });

  test("rejects mismatched totalStutters vs events.length", () => {
    const result = DiagnosticsReportSchema.safeParse({
      ...validReport,
      totalStutters: 3,
    });
    expect(result.success).toBe(false);
  });
});
