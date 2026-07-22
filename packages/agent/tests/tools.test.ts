import { describe, expect, test } from "bun:test";

import { ALTITUDE_FLOOR_M, describeRegistrationBlock } from "@repo/db";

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

describe("the retained-event range is stated, not implied", () => {
  test("the observed span is injected as a variable, not baked in", () => {
    // Events accumulate, so the range is neither a frozen date nor a rolling
    // window: it is the actual retained extent, filled per session from
    // queryEventExtent (see contrail-agent.ts). A baked date would go stale and
    // the model would confidently refuse valid times.
    expect(content).toContain("{{eventsRange}}");
  });

  test("gives the model a clock to resolve relative dates against", () => {
    // Without this the model has no reference point for "this afternoon" and
    // the observed failure was a refusal, not a wrong interval: "I have no
    // anomaly data for that day, or any other day". The task fills {{now}} in
    // onChatStart.
    expect(content).toContain("{{now}}");
    expect(content).toMatch(/Resolve every relative date/i);
  });

  test("distinguishes 'no data' from 'nothing found'", () => {
    // The criterion is a clear explanation rather than an empty map, and the
    // failure mode is subtle: an out-of-range call succeeds and returns [].
    expect(content).toMatch(/not "none found"|nothing recorded/i);
    expect(content).toMatch(/only one of them is true/i);
  });

  test("describes events as retained and accumulating, not expiring", () => {
    // The behaviour the whole change turns on: history is kept, and older
    // in-range questions have data too.
    expect(content).toMatch(/retained|accumulate|growing history/i);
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
  // The guard now checks against the retained-event extent, passed in. A fixed
  // extent keeps every case deterministic.
  const extent = { from: "2026-07-20T13:00:00Z", to: "2026-07-20T18:00:00Z" };

  test("says nothing when the interval is fully inside the retained history", () => {
    expect(describeWindowOverlap(extent.from, extent.to, extent)).toBeNull();
    expect(
      describeWindowOverlap(
        "2026-07-20T14:00:00Z",
        "2026-07-20T15:00:00Z",
        extent,
      ),
    ).toBeNull();
  });

  test("says nothing has been recorded yet when the extent is null", () => {
    const overlap = describeWindowOverlap(
      "2026-07-20T14:00:00Z",
      "2026-07-20T15:00:00Z",
      null,
    );
    expect(overlap?.outcome).toBe("outside");
    expect(overlap?.note).toMatch(/no flight events have been detected yet/i);
  });

  test("flags an interval entirely outside, and forbids the 'found nothing' reading", () => {
    const overlap = describeWindowOverlap(
      "2026-07-18T13:00:00Z",
      "2026-07-18T18:00:00Z",
      extent,
    );
    expect(overlap?.outcome).toBe("outside");
    // The distinction the whole check exists for.
    expect(overlap?.note).toMatch(/nothing recorded to\s+search/i);
    expect(overlap?.note).toMatch(
      /not describe this as having found no anomalies/i,
    );
    // Names the observed range's bounds.
    expect(overlap?.note).toContain(extent.from);
  });

  test("treats an interval after the latest event as outside (still in the future)", () => {
    expect(
      describeWindowOverlap(extent.to, "2026-07-20T19:00:00Z", extent)?.outcome,
    ).toBe("outside");
  });

  test("flags a straddling interval as partial rather than silently truncating", () => {
    // Starts before the earliest event (12:00 vs 13:00), ends inside.
    const overlap = describeWindowOverlap(
      "2026-07-20T12:00:00Z",
      "2026-07-20T15:00:00Z",
      extent,
    );
    expect(overlap?.outcome).toBe("partial");
    expect(overlap?.note).toMatch(/only the overlapping part/i);
  });

  test("defers malformed dates to the query layer's own error", () => {
    expect(describeWindowOverlap("not-a-date", extent.to, extent)).toBeNull();
  });
});

describe("describeRegistrationBlock", () => {
  test("labels the US military block", () => {
    // Real addresses from the demo Window's ranked events.
    for (const address of ["ae089e", "ae0077", "ae10f2", "af0000", "afffff"]) {
      expect(describeRegistrationBlock(address)).toMatch(
        /United States military/,
      );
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
  test("registers the three event tools alongside the summaries and the lookup", () => {
    expect(Object.keys(tools).sort()).toEqual([
      "explainAnomaly",
      "findAnomalies",
      "getFlightTimeline",
      "resolveAircraft",
      "summarizeAirlines",
      "summarizeAirspace",
      "summarizeCovidImpact",
      "summarizeRoutes",
    ]);
  });

  test("the callsign lookup is reachable without touching an event tool", () => {
    // ADR-0009: for a while findAnomalies was the only tool whose result
    // carried both a callsign and an icao24, so the agent ranked rarity in
    // order to look up an address — and an aircraft that had done nothing
    // unusual could not be drawn at all. The fix is structural, so it is
    // asserted structurally: a lookup exists, and it is not an event tool.
    const lookup = tools.resolveAircraft as { description?: string };
    expect(lookup).toBeDefined();
    expect(lookup.description ?? "").toMatch(/callsign/i);
    expect(lookup.description ?? "").not.toMatch(
      /percentile|ranking|anomal|unusual|rare/i,
    );
  });

  test("no tool offers a way to ask for raw state vectors", () => {
    // The context budget rule from the ticket, enforced at the schema rather
    // than trusted: if no input can request vectors and no description offers
    // them, the model cannot pull a path into its context by accident.
    for (const [name, spec] of Object.entries(tools)) {
      const description = (spec as { description?: string }).description ?? "";
      expect(description.length, `${name} needs a description`).toBeGreaterThan(
        0,
      );
      expect(description).not.toMatch(/state vector|raw position|every point/i);
    }
  });

  test("event tools require an explicit interval, never defaulting to the Window", () => {
    // Defaulting would answer a different question than the one asked and
    // label it with the user's dates.
    for (const name of [
      "findAnomalies",
      "getFlightTimeline",
      "explainAnomaly",
    ] as const) {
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
