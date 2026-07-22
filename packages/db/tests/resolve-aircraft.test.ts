import { describe, expect, test } from "bun:test";
import { assertCallsign } from "../src/queries/resolve-aircraft";

describe("assertCallsign", () => {
  test("accepts the shapes callsigns actually take", () => {
    expect(assertCallsign("UAL221")).toBe("UAL221");
    expect(assertCallsign("N802E")).toBe("N802E");
    expect(assertCallsign("SCARY81")).toBe("SCARY81");
  });

  test("trims and uppercases, because the wire pads to eight characters", () => {
    // Ingestion writes the transmitted value verbatim. A caller typing what
    // they read on screen must not have to know that.
    expect(assertCallsign("ual221  ")).toBe("UAL221");
    expect(assertCallsign(" Ual221 ")).toBe("UAL221");
  });

  test("rejects wrong lengths and punctuation", () => {
    expect(() => assertCallsign("U")).toThrow(RangeError);
    expect(() => assertCallsign("UAL221999")).toThrow(RangeError);
    expect(() => assertCallsign("UAL-221")).toThrow(RangeError);
    expect(() => assertCallsign("")).toThrow(RangeError);
  });

  test("rejects non-strings", () => {
    expect(() => assertCallsign(undefined)).toThrow(RangeError);
    expect(() => assertCallsign(221)).toThrow(RangeError);
  });

  test("names the parameter and shows the offending value", () => {
    expect(() => assertCallsign("!!")).toThrow(/callsign must be 2-8/);
  });

  test("a hex address is callsign-shaped, and that is the known limit", () => {
    // 'aae9af' passes: it is six alphanumerics. Nothing in the transmitted
    // format distinguishes it from a callsign, so this cannot be caught here —
    // it surfaces as an empty result, which the tool reports as coverage.
    expect(assertCallsign("aae9af")).toBe("AAE9AF");
  });
});
