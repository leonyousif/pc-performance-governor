import { z } from "zod";

export const GovernorModeSchema = z.enum(["off", "target_fps_efficiency", "max_smoothness"]);

export type GovernorMode = z.infer<typeof GovernorModeSchema>;

export const CpuAffinityConfigSchema = z.discriminatedUnion("preset", [
  z.object({ preset: z.literal("auto") }),
  z.object({ preset: z.literal("p_cores") }),
  z.object({ preset: z.literal("ccd0") }),
  z.object({
    preset: z.literal("custom"),
    coreIndices: z.array(z.number().int().nonnegative()).min(1),
  }),
]);

export type CpuAffinityConfig = z.infer<typeof CpuAffinityConfigSchema>;

export const GameProfileSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    executableName: z.string().min(1),
    enabled: z.boolean(),
    governorMode: GovernorModeSchema,
    targetFps: z.number().int().min(30).max(1000).optional(),
    cpuAffinity: CpuAffinityConfigSchema.optional(),
    refreshRateHz: z.number().int().min(30).max(600).optional(),
    audioOutputDeviceId: z.string().min(1).optional(),
    windowsPowerPlanGuid: z.string().min(1).optional(),
    gpuPowerLimitWatts: z.number().positive().max(1000).optional(),
    throttledProcesses: z.array(z.string().min(1)).default([]),
  })
  .refine(
    (profile) =>
      profile.governorMode !== "target_fps_efficiency" || profile.targetFps !== undefined,
    { message: "targetFps is required when governorMode is target_fps_efficiency" },
  );

export type GameProfile = z.infer<typeof GameProfileSchema>;
export type GameProfileInput = z.input<typeof GameProfileSchema>;

export const RollbackOriginalStateSchema = z.object({
  refreshRateHz: z.number().int().positive().nullable(),
  audioOutputDeviceId: z.string().min(1).nullable(),
  windowsPowerPlanGuid: z.string().min(1).nullable(),
  gpuPowerLimitWatts: z.number().positive().nullable(),
  throttledPids: z.array(z.number().int().positive()),
});

export type RollbackOriginalState = z.infer<typeof RollbackOriginalStateSchema>;

export const RollbackStatusSchema = z.enum(["active", "reverted", "failed"]);

export type RollbackStatus = z.infer<typeof RollbackStatusSchema>;

export const RollbackSnapshotSchema = z
  .object({
    snapshotId: z.string().min(1),
    sessionId: z.string().min(1),
    profileId: z.string().min(1),
    capturedAtMs: z.number().int().positive(),
    revertedAtMs: z.number().int().positive().nullable(),
    status: RollbackStatusSchema,
    originalState: RollbackOriginalStateSchema,
  })
  .refine(
    (snapshot) =>
      snapshot.status !== "reverted" ||
      (snapshot.revertedAtMs !== null && snapshot.revertedAtMs >= snapshot.capturedAtMs),
    { message: "reverted snapshots must have revertedAtMs >= capturedAtMs" },
  );

export type RollbackSnapshot = z.infer<typeof RollbackSnapshotSchema>;
