import { z } from "zod";
import { StutterEventSchema } from "./diagnostics";
import { GameProfileSchema, RollbackSnapshotSchema } from "./profile";
import { CONTRACTS_SCHEMA_VERSION } from "./version";

const ProtocolEnvelopeFields = {
  version: z.literal(CONTRACTS_SCHEMA_VERSION),
  sentAtMs: z.number().int().positive(),
};

export const OverlayMetricsPayloadSchema = z.object({
  fps: z.number().nonnegative(),
  onePercentLowFps: z.number().nonnegative(),
  recentFrameTimesMs: z.array(z.number().positive()),
  gpuBoundRatio: z.number().min(0).max(1).nullable(),
  cpuTempC: z.number().min(-20).max(150).nullable(),
  gpuTempC: z.number().min(-20).max(150).nullable(),
  gpuPowerWatts: z.number().nonnegative().nullable(),
});

export type OverlayMetricsPayload = z.infer<typeof OverlayMetricsPayloadSchema>;

const DAEMON_EVENT_SCHEMAS = [
  z.object({
    ...ProtocolEnvelopeFields,
    type: z.literal("OVERLAY_METRICS_TICK"),
    payload: OverlayMetricsPayloadSchema,
  }),
  z.object({
    ...ProtocolEnvelopeFields,
    type: z.literal("SESSION_STATE_CHANGED"),
    payload: z.object({
      state: z.enum(["idle", "active", "exited"]),
      sessionId: z.string().min(1).nullable(),
      executableName: z.string().min(1).nullable(),
      profileId: z.string().min(1).nullable(),
    }),
  }),
  z.object({
    ...ProtocolEnvelopeFields,
    type: z.literal("STUTTER_DETECTED"),
    payload: StutterEventSchema,
  }),
  z.object({
    ...ProtocolEnvelopeFields,
    type: z.literal("GOVERNOR_ACTION"),
    payload: z.object({
      sessionId: z.string().min(1),
      knob: z.enum(["gpu_power_limit", "cpu_boost", "background_throttle"]),
      previousValue: z.number().nullable(),
      nextValue: z.number(),
      reason: z.string().min(1),
    }),
  }),
  z.object({
    ...ProtocolEnvelopeFields,
    type: z.literal("ROLLBACK_STATUS"),
    payload: RollbackSnapshotSchema,
  }),
] as const;

const UI_COMMAND_SCHEMAS = [
  z.object({
    ...ProtocolEnvelopeFields,
    type: z.literal("UPSERT_GAME_PROFILE"),
    payload: z.object({
      profile: GameProfileSchema,
    }),
  }),
  z.object({
    ...ProtocolEnvelopeFields,
    type: z.literal("DELETE_GAME_PROFILE"),
    payload: z.object({
      profileId: z.string().min(1),
    }),
  }),
  z.object({
    ...ProtocolEnvelopeFields,
    type: z.literal("SET_OVERLAY_VISIBILITY"),
    payload: z.object({
      visible: z.boolean(),
    }),
  }),
  z.object({
    ...ProtocolEnvelopeFields,
    type: z.literal("REQUEST_DIAGNOSTICS_REPORT"),
    payload: z.object({
      sessionId: z.string().min(1),
    }),
  }),
  z.object({
    ...ProtocolEnvelopeFields,
    type: z.literal("REQUEST_AB_DIFF"),
    payload: z.object({
      baselineSessionId: z.string().min(1),
      candidateSessionId: z.string().min(1),
    }),
  }),
  z.object({
    ...ProtocolEnvelopeFields,
    type: z.literal("FORCE_ROLLBACK"),
    payload: z.object({
      snapshotId: z.string().min(1),
    }),
  }),
] as const;

export const DaemonEventSchema = z.discriminatedUnion("type", DAEMON_EVENT_SCHEMAS);

export type DaemonEvent = z.infer<typeof DaemonEventSchema>;

export const UiCommandSchema = z.discriminatedUnion("type", UI_COMMAND_SCHEMAS);

export type UiCommand = z.infer<typeof UiCommandSchema>;

export const ProtocolMessageSchema = z.discriminatedUnion("type", [
  ...DAEMON_EVENT_SCHEMAS,
  ...UI_COMMAND_SCHEMAS,
]);

export type ProtocolMessage = z.infer<typeof ProtocolMessageSchema>;
