import { z } from "zod";

export const SessionMetricsSchema = z.object({
  avgFps: z.number().nonnegative(),
  onePercentLowFps: z.number().nonnegative(),
  zeroPointOnePercentLowFps: z.number().nonnegative(),
  avgFrameTimeMs: z.number().positive(),
  frametimeP99Ms: z.number().positive(),
  stutterCount: z.number().int().nonnegative(),
  avgCpuTempC: z.number().nullable(),
  avgGpuTempC: z.number().nullable(),
  avgGpuPowerWatts: z.number().nonnegative().nullable(),
  gpuBoundRatio: z.number().min(0).max(1).nullable(),
});

export type SessionMetrics = z.infer<typeof SessionMetricsSchema>;

export const SessionSummarySchema = z
  .object({
    sessionId: z.string().min(1),
    executableName: z.string().min(1),
    profileId: z.string().min(1).nullable(),
    profileLabel: z.string().min(1),
    startedAtMs: z.number().int().positive(),
    endedAtMs: z.number().int().positive().nullable(),
    durationSec: z.number().nonnegative(),
    frameCount: z.number().int().nonnegative(),
    metrics: SessionMetricsSchema,
  })
  .refine((session) => session.endedAtMs === null || session.endedAtMs >= session.startedAtMs, {
    message: "endedAtMs must be >= startedAtMs",
  });

export type SessionSummary = z.infer<typeof SessionSummarySchema>;

export const AbSessionDeltasSchema = z.object({
  avgFpsDelta: z.number(),
  onePercentLowFpsDelta: z.number(),
  zeroPointOnePercentLowFpsDelta: z.number(),
  stutterCountDelta: z.number().int(),
  avgGpuTempCDelta: z.number().nullable(),
  avgGpuPowerWattsDelta: z.number().nullable(),
  fpsPerWattDelta: z.number().nullable(),
});

export type AbSessionDeltas = z.infer<typeof AbSessionDeltasSchema>;

export const AbSessionDiffSchema = z
  .object({
    baselineSessionId: z.string().min(1),
    candidateSessionId: z.string().min(1),
    deltas: AbSessionDeltasSchema,
  })
  .refine((diff) => diff.baselineSessionId !== diff.candidateSessionId, {
    message: "Cannot compare a session against itself",
  });

export type AbSessionDiff = z.infer<typeof AbSessionDiffSchema>;
