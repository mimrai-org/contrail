import { describe, expect, test } from "bun:test";
import { tool } from "ai";
import { z } from "zod";

import { withProgress } from "../src/tools/progress";

/**
 * Ticket 12's criteria are mostly about what a viewer sees, which a unit test
 * cannot prove. What it can prove is the property the criteria depend on and
 * which is easiest to regress silently: the progress lines are decoration, so
 * a tool must behave identically whether or not there is a chat session to
 * write them to.
 *
 * These run outside a Trigger.dev run, so `chat.stream.append` has no session
 * in scope — which is exactly the "metadata streaming unavailable" case.
 */

const options = { toolCallId: "call_1", messages: [] } as never;

const echo = tool({
  description: "test",
  inputSchema: z.object({ value: z.string() }),
  execute: async ({ value }) => ({ value }),
});

// The return type is annotated rather than inferred: a body that only throws
// infers `never`, which collapses the tool's schema generics.
const boom = tool({
  description: "test",
  inputSchema: z.object({ value: z.string() }),
  execute: async (): Promise<{ value: string }> => {
    throw new Error("query failed");
  },
});

describe("withProgress degrades rather than crashing", () => {
  test("a wrapped tool returns its result unchanged with no session", async () => {
    // findAnomalies is a name withProgress knows, so this exercises the
    // wrapping path rather than the untouched-passthrough path.
    const wrapped = withProgress({ findAnomalies: echo });
    const result = await wrapped.findAnomalies.execute!({ value: "hi" }, options);
    expect(result).toEqual({ value: "hi" });
  });

  test("a failing tool still fails, and is not swallowed by the writer", async () => {
    const wrapped = withProgress({ findAnomalies: boom });
    await expect(wrapped.findAnomalies.execute!({ value: "hi" }, options)).rejects.toThrow(
      "query failed",
    );
  });

  test("a tool with no step defined is passed through untouched", () => {
    const wrapped = withProgress({ notATool: echo });
    expect(wrapped.notATool).toBe(echo);
  });

  // Regression: summarizeRoutes returns `routes` as the distinct-route COUNT.
  // The finish formatter once read it as a list and crashed on .length —
  // which converted every successful routes query into a failed tool call,
  // found only when a live turn finally exercised the tool end to end.
  test("summarizeRoutes' real result shape survives its finish formatter", async () => {
    const routesTool = tool({
      description: "test",
      inputSchema: z.object({}),
      execute: async () => ({
        routes: 1_582_189,
        flights: 33_837_538,
        top: [{ origin: "YSSY", destination: "YMML", flights: 44_802 }],
        scanBadge: "3.2M routes scanned · 128 ms · ClickHouse",
      }),
    });
    const wrapped = withProgress({ summarizeRoutes: routesTool });
    const result = await wrapped.summarizeRoutes.execute!({}, options);
    expect(field(result, "routes")).toBe(1_582_189);
  });

  // The general property behind that regression: a finish formatter tripping
  // over a result shape is decoration failing, and decoration must never fail
  // the turn. `airlines` as a number sends n() an undefined .length.
  test("a finish formatter crash degrades instead of failing the tool", async () => {
    const hostile = tool({
      description: "test",
      inputSchema: z.object({}),
      execute: async () => ({ airlines: 42 }),
    });
    const wrapped = withProgress({ summarizeAirlines: hostile });
    const result = await wrapped.summarizeAirlines.execute!({}, options);
    expect(field(result, "airlines")).toBe(42);
  });
});

function field(result: unknown, key: string): unknown {
  return (result as Record<string, unknown>)[key];
}
