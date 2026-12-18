import { z } from "zod";

export const FrameSampleSchema = z.object({
  sessionId: z.string().min(1),
  timestampMs: z.number().nonnegative(),
  processId: z.number().int().positive(),
  processName: z.string().min(1),
  frameTimeMs: z.number().positive(),
  gpuBusyMs: z.number().nonnegative().nullable(),
  displayLatencyMs: z.number().nonnegative().nullable(),
});

export type FrameSample = z.infer<typeof FrameSampleSchema>;

export const ProcessSpikeSchema = z.object({
  processId: z.number().int().positive(),
  processName: z.string().min(1),
  cpuPercent: z.number().min(0).max(100),
  diskReadBytesPerSec: z.number().nonnegative(),
  diskWriteBytesPerSec: z.number().nonnegative(),
});

export type ProcessSpike = z.infer<typeof ProcessSpikeSchema>;

export const HardwareSampleSchema = z.object({
  sessionId: z.string().min(1),
  timestampMs: z.number().nonnegative(),
  cpuTempC: z.number().min(-20).max(150).nullable(),
  cpuClockMhz: z.number().nonnegative().nullable(),
  cpuPowerWatts: z.number().nonnegative().nullable(),
  gpuTempC: z.number().min(-20).max(150).nullable(),
  gpuClockMhz: z.number().nonnegative().nullable(),
  gpuPowerWatts: z.number().nonnegative().nullable(),
  vramUsedMb: z.number().nonnegative().nullable(),
  vramTotalMb: z.number().positive().nullable(),
  isThermalThrottling: z.boolean().nullable(),
  isPowerThrottling: z.boolean().nullable(),
  topProcessSpikes: z.array(ProcessSpikeSchema),
});

export type HardwareSample = z.infer<typeof HardwareSampleSchema>;
