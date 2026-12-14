import { describe, expect, test } from "bun:test";
import { CONTRACTS_SCHEMA_VERSION } from "./index";

describe("@governor/contracts workspace", () => {
  test("exports schema version", () => {
    expect(CONTRACTS_SCHEMA_VERSION).toBe(1);
  });
});
