export interface PendingSchema {
  safeParse(input: unknown): { success: true; data: unknown } | { success: false; error: unknown };
  parse(input: unknown): unknown;
}

export function pendingSchema(name: string): PendingSchema {
  return {
    safeParse(_input: unknown) {
      throw new Error(`${name} not implemented`);
    },
    parse(_input: unknown) {
      throw new Error(`${name} not implemented`);
    },
  };
}
