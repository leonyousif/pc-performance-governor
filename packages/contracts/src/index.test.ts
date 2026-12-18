import { describe, expect, test } from "bun:test";
import {
  AbSessionDiffSchema,
  CONTRACTS_SCHEMA_VERSION,
  DaemonEventSchema,
  DiagnosticsReportSchema,
  FrameSampleSchema,
  GameProfileSchema,
  HardwareSampleSchema,
  ProtocolMessageSchema,
  RollbackSnapshotSchema,
  SessionSummarySchema,
  StutterEventSchema,
  UiCommandSchema,
} from "./index";

describe("@governor/contracts barrel exports", () => {
  test("exports schema version", () => {
    expect(CONTRACTS_SCHEMA_VERSION).toBe(1);
  });

  test("re-exports core schemas from all five contract modules", () => {
    expect(FrameSampleSchema).toBeDefined();
    expect(HardwareSampleSchema).toBeDefined();
    expect(StutterEventSchema).toBeDefined();
    expect(DiagnosticsReportSchema).toBeDefined();
    expect(GameProfileSchema).toBeDefined();
    expect(RollbackSnapshotSchema).toBeDefined();
    expect(SessionSummarySchema).toBeDefined();
    expect(AbSessionDiffSchema).toBeDefined();
    expect(DaemonEventSchema).toBeDefined();
    expect(UiCommandSchema).toBeDefined();
    expect(ProtocolMessageSchema).toBeDefined();
  });
});
