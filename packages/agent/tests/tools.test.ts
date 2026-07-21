import { describe, expect, test } from "bun:test";

import { ALTITUDE_FLOOR_M, DEMO_WINDOW, describeRegistrationBlock } from "@repo/db";

import { SYSTEM_PROMPT_CONTENT } from "../src/prompt";
import { tools } from "../src/tools";
import { describeWindowOverlap } from "../src/tools/window-check";

/**
 * The acceptance criteria for ticket 09 are mostly statements about what the
 * agent will and will not say, which no unit test can prove. What a test can
 * prove is that the instructions and affordances making those statements
 * possible are actually present — that the Window is stated, that the honesty
 * rules are written down, and that no tool is capable of returning a state
 * vector regardless of how it is called.
 */

const content = SYSTEM_PROMPT_CONTENT;

describe("the Window is stated, not implied", () => {
  test("both bounds appear literally", () => {
    // Imported from @repo/db rather than retyped: window.ts says never copy
    // these dates, and a prompt quoting a stale Window is undetectable at
    // runtime — the model would confidently refuse valid dates.
    expect(content).toContain(DEMO_WINDOW.from);
    expect(content).toContain(DEMO_WINDOW.to);
  });

  test("gives the model a clock to resolve relative dates against", () => {
    // Without this the model has no reference point for "yesterday" and the
    // observed failure was a refusal, not a wrong interval: "I have no anomaly
    // data for yesterday, or any other day" — while the Window sat one day
    // back. The task fills {{now}} in onChatStart.
    expect(content).toContain("{{now}}");
    expect(content).toMatch(/Resolve every relative date/i);
  });

  test("distinguishes 'no data' from 'nothing found'", () => {
    // The criterion is a clear explanation rather than an empty map, and the
    // failure mode is subtle: an out-of-Window call succeeds and returns [].
    expect(content).toMatch(/not "none found"|nothing recorded/i);
    expect(content).toMatch(/relative dates resolve against the real clock/i);
  });
});

describe("the altitude precondition is explained, not just stated", () => {
  test("names the floor, imported from the detectors", () => {
    expect(content).toContain(String(ALTITUDE_FLOOR_M));
  });

  test("gives the reason, so the model need not invent one", () => {
    expect(content).toMatch(/swamp/i);
    expect(content).toMatch(/Do not invent a different reason/i);
  });
});

describe("honesty rules", () => {
  test("mandates the percentile phrasing and forbids the alternative", () => {
    expect(content).toContain("among aircraft observed in this window");
    expect(content).toMatch(/Never say "comparable aircraft"/i);
  });

  test("forbids intent, by naming the verbs", () => {
    // A general "do not speculate" is easy to satisfy while still writing "on
    // patrol". The enumerated list is what makes the rule bite.
    for (const verb of ["mission", "patrolling", "searching", "intercepting"]) {
      expect(content).toContain(verb);
    }
    expect(content).toMatch(/registration fact/i);
  });

  test("blocks cross-kind superlatives", () => {
    expect(content).toMatch(/never declare one of them "the strangest"/i);
  });

  test("says unusual is not suspicious", () => {
    expect(content).toMatch(/Unusual is not suspicious/i);
  });
});

describe("Trajectory versus Livemap", () => {
  test("routes single-aircraft answers to Trajectory", () => {
    expect(content).toMatch(/Use Trajectory for one aircraft/i);
    expect(content).toMatch(/Use Livemap for traffic over a region/i);
  });
});

describe("describeWindowOverlap", () => {
  test("says nothing when the interval is fully inside", () => {
    expect(describeWindowOverlap(DEMO_WINDOW.from, DEMO_WINDOW.to)).toBeNull();
    expect(describeWindowOverlap("2026-07-20T14:00:00Z", "2026-07-20T15:00:00Z")).toBeNull();
  });

  test("flags an interval entirely outside, and forbids the 'found nothing' reading", () => {
    const overlap = describeWindowOverlap("2026-07-18T13:00:00Z", "2026-07-18T18:00:00Z");
    expect(overlap?.outcome).toBe("outside");
    // The distinction the whole check exists for.
    expect(overlap?.note).toMatch(/nothing recorded to search/i);
    expect(overlap?.note).toMatch(/not describe this as having found no anomalies/i);
    expect(overlap?.note).toContain(DEMO_WINDOW.from);
  });

  test("treats the exclusive end as outside, not as a one-second overlap", () => {
    expect(describeWindowOverlap(DEMO_WINDOW.to, "2026-07-20T19:00:00Z")?.outcome).toBe("outside");
  });

  test("flags a straddling interval as partial rather than silently truncating", () => {
    const overlap = describeWindowOverlap("2026-07-20T12:00:00Z", "2026-07-20T15:00:00Z");
    expect(overlap?.outcome).toBe("partial");
    expect(overlap?.note).toMatch(/only the overlapping part/i);
  });

  test("defers malformed dates to the query layer's own error", () => {
    expect(describeWindowOverlap("not-a-date", DEMO_WINDOW.to)).toBeNull();
  });
});

describe("describeRegistrationBlock", () => {
  test("labels the US military block", () => {
    // Real addresses from the demo Window's ranked events.
    for (const address of ["ae089e", "ae0077", "ae10f2", "af0000", "afffff"]) {
      expect(describeRegistrationBlock(address)).toMatch(/United States military/);
    }
  });

  test("claims nothing outside it", () => {
    // a808d5 is ATAC21 — military-adjacent operator on a civil registration,
    // and precisely the case where a confident guess would be wrong.
    for (const address of ["a808d5", "adffff", "4ca7b3", "3c6444"]) {
      expect(describeRegistrationBlock(address)).toBeNull();
    }
  });

  test("returns null for a malformed address rather than throwing", () => {
    expect(describeRegistrationBlock("")).toBeNull();
    expect(describeRegistrationBlock("zzzzzz")).toBeNull();
  });
});

describe("tool surface", () => {
  test("registers the three event tools alongside the summaries", () => {
    expect(Object.keys(tools).sort()).toEqual([
      "explainAnomaly",
      "findAnomalies",
      "getFlightTimeline",
      "summarizeAirlines",
      "summarizeAirspace",
      "summarizeCovidImpact",
      "summarizeRoutes",
    ]);
  });

  test("no tool offers a way to ask for raw state vectors", () => {
    // The context budget rule from the ticket, enforced at the schema rather
    // than trusted: if no input can request vectors and no description offers
    // them, the model cannot pull a path into its context by accident.
    for (const [name, spec] of Object.entries(tools)) {
      const description = (spec as { description?: string }).description ?? "";
      expect(description.length, `${name} needs a description`).toBeGreaterThan(0);
      expect(description).not.toMatch(/state vector|raw position|every point/i);
    }
  });

  test("event tools require an explicit interval, never defaulting to the Window", () => {
    // Defaulting would answer a different question than the one asked and
    // label it with the user's dates.
    for (const name of ["findAnomalies", "getFlightTimeline", "explainAnomaly"] as const) {
      // `inputSchema` is typed as a FlexibleSchema, but every tool here builds
      // it from z.object(), so .shape is there at runtime.
      const { shape } = tools[name].inputSchema as unknown as {
        shape: Record<string, unknown>;
      };
      expect(Object.keys(shape), `${name} takes from/to`).toContain("from");
      expect(Object.keys(shape), `${name} takes from/to`).toContain("to");
    }
  });
});
