import { expect, it } from "vitest";
import { z } from "zod";
import { configureZod } from "@/components/runtime/browser-config";

it("tells zod not to compile its parsers, without importing it", () => {
  const before = z.config().jitless;
  try {
    configureZod(globalThis as Parameters<typeof configureZod>[0]);
    expect(z.config().jitless).toBe(true);
    expect(z.object({ a: z.string() }).safeParse({ a: 1 }).success).toBe(false);
  } finally {
    z.config({ jitless: before });
  }
});
