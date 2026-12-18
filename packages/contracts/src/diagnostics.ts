import { z } from "zod";

export const StutterCauseTypeSchema = z.enum([
  "background_cpu_spike",
  "background_disk_spike",
  "cpu_thermal_throttle",
  "gpu_thermal_throttle",
  "gpu_power_throttle",
  "vram_spillover",
  "cpu_bottleneck_shift",
  "unknown",
]);

export type StutterCauseType = z.infer<typeof StutterCauseTypeSchema>;

export const StutterSeveritySchema = z.enum(["minor", "moderate", "major", "freeze"]);

export type StutterSeverity = z.infer<typeof StutterSeveritySchema>;

export const StutterAttributionSchema = z.object({
  causeType: StutterCauseTypeSchema,
  confidence: z.number().min(0).max(1),
  summary: z.string().min(1),
  culpritProcess: z.string().min(1).nullable(),
  evidence: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])),
});

export type StutterAttribution = z.infer<typeof StutterAttributionSchema>;

export const StutterEventSchema = z
  .object({
    id: z.string().min(1),
    sessionId: z.string().min(1),
    timestampMs: z.number().nonnegative(),
    windowStartMs: z.number().nonnegative(),
    windowEndMs: z.number().nonnegative(),
    frameTimeMs: z.number().positive(),
    baselineFrameTimeMs: z.number().positive(),
    severity: StutterSeveritySchema,
    attributions: z.array(StutterAttributionSchema).min(1),
  })
  .refine(
    (event) => event.windowStartMs <= event.timestampMs && event.timestampMs <= event.windowEndMs,
    {
      message: "timestampMs must fall within [windowStartMs, windowEndMs]",
    },
  );

export type StutterEvent = z.infer<typeof StutterEventSchema>;

export const DiagnosticActionTypeSchema = z.enum([
  "throttle_process",
  "set_cpu_affinity",
  "set_refresh_rate",
  "lower_gpu_power_limit",
  "reduce_vram_settings",
  "check_cooling",
  "switch_power_plan",
]);

export type DiagnosticActionType = z.infer<typeof DiagnosticActionTypeSchema>;

export const DiagnosticRecommendationSchema = z.object({
  actionType: DiagnosticActionTypeSchema,
  title: z.string().min(1),
  reason: z.string().min(1),
  targetProcess: z.string().min(1).optional(),
});

export type DiagnosticRecommendation = z.infer<typeof DiagnosticRecommendationSchema>;

export const DiagnosticsReportSchema = z
  .object({
    sessionId: z.string().min(1),
    generatedAtMs: z.number().int().positive(),
    stutterThresholdMs: z.number().positive(),
    totalStutters: z.number().int().nonnegative(),
    events: z.array(StutterEventSchema),
    causeCounts: z.record(z.string(), z.number().int().nonnegative()),
    recommendations: z.array(DiagnosticRecommendationSchema),
  })
  .refine((report) => report.totalStutters === report.events.length, {
    message: "totalStutters must match events.length",
  });

export type DiagnosticsReport = z.infer<typeof DiagnosticsReportSchema>;
