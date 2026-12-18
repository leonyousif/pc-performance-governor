import { describe, expect, test } from "bun:test";
import { FrameSampleSchema, HardwareSampleSchema, ProcessSpikeSchema } from "./telemetry";

const validFrame = {
  sessionId: "sess_01",
  timestampMs: 148203.42,
  processId: 18420,
  processName: "Cyberpunk2077.exe",
  frameTimeMs: 8.33,
  gpuBusyMs: 7.85,
  displayLatencyMs: 14.2,
};

const validProcessSpike = {
  processId: 4112,
  processName: "MsMpEng.exe",
  cpuPercent: 19.4,
  diskReadBytesPerSec: 1200000,
  diskWriteBytesPerSec: 84000000,
};

const validHardwareSample = {
  sessionId: "sess_01",
  timestampMs: 148200.0,
  cpuTempC: 68.5,
  cpuClockMhz: 5150,
  cpuPowerWatts: 74.2,
  gpuTempC: 71.0,
  gpuClockMhz: 2640,
  gpuPowerWatts: 245.5,
  vramUsedMb: 9840,
  vramTotalMb: 12288,
  isThermalThrottling: false,
  isPowerThrottling: false,
  topProcessSpikes: [validProcessSpike],
};

describe("FrameSampleSchema", () => {
  test("accepts a complete valid PresentMon frame sample", () => {
    const result = FrameSampleSchema.safeParse(validFrame);
    expect(result.success).toBe(true);
  });

  test("accepts null gpuBusyMs and displayLatencyMs", () => {
    const result = FrameSampleSchema.safeParse({
      ...validFrame,
      gpuBusyMs: null,
      displayLatencyMs: null,
    });
    expect(result.success).toBe(true);
  });

  test("rejects zero or negative frameTimeMs", () => {
    expect(FrameSampleSchema.safeParse({ ...validFrame, frameTimeMs: 0 }).success).toBe(false);
    expect(FrameSampleSchema.safeParse({ ...validFrame, frameTimeMs: -2.1 }).success).toBe(false);
  });

  test("rejects non-positive or non-integer processId", () => {
    expect(FrameSampleSchema.safeParse({ ...validFrame, processId: 0 }).success).toBe(false);
    expect(FrameSampleSchema.safeParse({ ...validFrame, processId: -10 }).success).toBe(false);
    expect(FrameSampleSchema.safeParse({ ...validFrame, processId: 42.5 }).success).toBe(false);
  });

  test("rejects empty identifiers and negative timestampMs", () => {
    expect(FrameSampleSchema.safeParse({ ...validFrame, sessionId: "" }).success).toBe(false);
    expect(FrameSampleSchema.safeParse({ ...validFrame, processName: "" }).success).toBe(false);
    expect(FrameSampleSchema.safeParse({ ...validFrame, timestampMs: -1 }).success).toBe(false);
  });
});

describe("ProcessSpikeSchema", () => {
  test("accepts a valid background process spike", () => {
    const result = ProcessSpikeSchema.safeParse(validProcessSpike);
    expect(result.success).toBe(true);
  });

  test("rejects cpuPercent outside [0, 100] and negative disk rates", () => {
    expect(ProcessSpikeSchema.safeParse({ ...validProcessSpike, cpuPercent: -0.1 }).success).toBe(
      false,
    );
    expect(ProcessSpikeSchema.safeParse({ ...validProcessSpike, cpuPercent: 100.1 }).success).toBe(
      false,
    );
    expect(
      ProcessSpikeSchema.safeParse({ ...validProcessSpike, diskWriteBytesPerSec: -10 }).success,
    ).toBe(false);
  });
});

describe("HardwareSampleSchema", () => {
  test("accepts a full hardware snapshot with process spikes", () => {
    const result = HardwareSampleSchema.safeParse(validHardwareSample);
    expect(result.success).toBe(true);
  });

  test("accepts all nullable sensors missing (laptop/limited hardware)", () => {
    const result = HardwareSampleSchema.safeParse({
      sessionId: "sess_01",
      timestampMs: 148200.0,
      cpuTempC: null,
      cpuClockMhz: null,
      cpuPowerWatts: null,
      gpuTempC: null,
      gpuClockMhz: null,
      gpuPowerWatts: null,
      vramUsedMb: null,
      vramTotalMb: null,
      isThermalThrottling: null,
      isPowerThrottling: null,
      topProcessSpikes: [],
    });
    expect(result.success).toBe(true);
  });

  test("allows vramUsedMb above vramTotalMb for shared-memory spillover reporting", () => {
    const result = HardwareSampleSchema.safeParse({
      ...validHardwareSample,
      vramUsedMb: 12800,
      vramTotalMb: 12288,
    });
    expect(result.success).toBe(true);
  });

  test("rejects absurd temperatures and non-positive vramTotalMb", () => {
    expect(HardwareSampleSchema.safeParse({ ...validHardwareSample, cpuTempC: 190 }).success).toBe(
      false,
    );
    expect(HardwareSampleSchema.safeParse({ ...validHardwareSample, gpuTempC: -30 }).success).toBe(
      false,
    );
    expect(HardwareSampleSchema.safeParse({ ...validHardwareSample, vramTotalMb: 0 }).success).toBe(
      false,
    );
  });
});
