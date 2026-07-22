import { describe, expect, test } from "bun:test";
import { CONUS_BBOX } from "../../jobs/src/opensky/bbox";
import {
  AIRBORNE_RECENCY_SECONDS,
  COVERAGE_BBOX,
  EDGE_PROXIMITY_DEGREES,
  describeFlightSegment,
  isAtCoverageEdge,
  isHeadingInward,
  isHeadingOutward,
  type FlightSegment,
} from "../src/queries/flight-segment";

describe("COVERAGE_BBOX", () => {
  test("still agrees with the box Ingestion actually captures", () => {
    // Duplicated deliberately (@repo/db must not depend on the ingestion
    // package), so the duplication is held honest here rather than by comment.
    // Asserted this way round because COVERAGE_BBOX is `as const`: its literal
    // types would otherwise narrow the matcher and turn a genuine drift into a
    // compile error in the wrong place.
    expect(CONUS_BBOX.lamin).toBe(COVERAGE_BBOX.latMin);
    expect(CONUS_BBOX.lamax).toBe(COVERAGE_BBOX.latMax);
    expect(CONUS_BBOX.lomin).toBe(COVERAGE_BBOX.lonMin);
    expect(CONUS_BBOX.lomax).toBe(COVERAGE_BBOX.lonMax);
  });
});

describe("isAtCoverageEdge", () => {
  test("the interior is not an edge", () => {
    expect(isAtCoverageEdge(-98.5, 39.8)).toBe(false); // mid-CONUS
  });

  test("each of the four edges is recognised", () => {
    const d = EDGE_PROXIMITY_DEGREES;
    expect(isAtCoverageEdge(-98.5, COVERAGE_BBOX.latMax - d / 2)).toBe(true);
    expect(isAtCoverageEdge(-98.5, COVERAGE_BBOX.latMin + d / 2)).toBe(true);
    expect(isAtCoverageEdge(COVERAGE_BBOX.lonMax - d / 2, 39.8)).toBe(true);
    expect(isAtCoverageEdge(COVERAGE_BBOX.lonMin + d / 2, 39.8)).toBe(true);
  });

  test("just inside the proximity band is not yet an edge", () => {
    const d = EDGE_PROXIMITY_DEGREES;
    expect(isAtCoverageEdge(-98.5, COVERAGE_BBOX.latMax - d - 0.01)).toBe(
      false,
    );
  });
});

describe("isHeadingOutward", () => {
  const d = EDGE_PROXIMITY_DEGREES;
  const nearNorth = { lon: -98.5, lat: COVERAGE_BBOX.latMax - d / 2 };
  const nearEast = { lon: COVERAGE_BBOX.lonMax - d / 2, lat: 39.8 };

  test("north edge heading north is leaving", () => {
    expect(isHeadingOutward(nearNorth.lon, nearNorth.lat, 0)).toBe(true);
    expect(isHeadingOutward(nearNorth.lon, nearNorth.lat, 350)).toBe(true);
  });

  test("north edge heading south is flying back in, not leaving", () => {
    expect(isHeadingOutward(nearNorth.lon, nearNorth.lat, 180)).toBe(false);
  });

  test("north edge heading due east is flying along coverage, not out", () => {
    // The distinction that keeps a transcontinental cruise along the northern
    // border from being reported as having left the country.
    expect(isHeadingOutward(nearNorth.lon, nearNorth.lat, 90)).toBe(false);
  });

  test("east edge heading east is leaving", () => {
    expect(isHeadingOutward(nearEast.lon, nearEast.lat, 90)).toBe(true);
  });

  test("the interior never counts as leaving, whatever the heading", () => {
    for (const heading of [0, 45, 90, 180, 270, 359]) {
      expect(isHeadingOutward(-98.5, 39.8, heading)).toBe(false);
    }
  });

  test("a null heading is unknown, not north (migration 0005)", () => {
    // Absent telemetry must not be read as a bearing of 0 — that would report
    // every edge aircraft with a dead heading field as having left coverage.
    expect(isHeadingOutward(nearNorth.lon, nearNorth.lat, null)).toBe(false);
    expect(isHeadingInward(nearNorth.lon, nearNorth.lat, null)).toBe(false);
  });
});

describe("isHeadingInward", () => {
  const d = EDGE_PROXIMITY_DEGREES;

  test("only ever true at the edge", () => {
    expect(isHeadingInward(-98.5, 39.8, 180)).toBe(false);
  });

  test("south edge heading north is entering", () => {
    expect(isHeadingInward(-98.5, COVERAGE_BBOX.latMin + d / 2, 0)).toBe(true);
  });

  test("south edge heading south is leaving, not entering", () => {
    expect(isHeadingInward(-98.5, COVERAGE_BBOX.latMin + d / 2, 180)).toBe(
      false,
    );
  });
});

describe("AIRBORNE_RECENCY_SECONDS", () => {
  test("covers several polls at the degraded cadence", () => {
    // ADR-0005: 60 s base, 120 s single-account degraded. A flight must not be
    // declared over because two degraded polls were missed.
    expect(AIRBORNE_RECENCY_SECONDS).toBeGreaterThanOrEqual(2 * 120);
  });
});

describe("describeFlightSegment", () => {
  const base: FlightSegment = {
    icao24: "a1b2c3",
    from: "2026-07-22T14:02:00Z",
    to: "2026-07-22T16:41:00Z",
    startCause: "takeoff",
    endCause: "landing",
    vectorCount: 400,
  };

  test("names a departure and an arrival only when both were observed", () => {
    expect(describeFlightSegment(base)).toBe(
      "Takeoff observed 14:02Z → landing observed 16:41Z",
    );
  });

  test("an in-progress flight is not given an arrival", () => {
    const text = describeFlightSegment({ ...base, endCause: "airborne" });
    expect(text).toContain("still airborne");
    expect(text).not.toContain("landing");
  });

  test("a coverage hole says so rather than implying the flight ended", () => {
    const text = describeFlightSegment({ ...base, endCause: "coverage-gap" });
    expect(text).toContain("no landing observed");
  });

  test("a path that begins mid-flight never claims a takeoff", () => {
    const text = describeFlightSegment({ ...base, startCause: "coverage-gap" });
    expect(text).toContain("no takeoff observed");
  });

  test("no cause phrasing asserts an unobserved departure or arrival", () => {
    const starts = [
      "takeoff",
      "entered-coverage",
      "coverage-gap",
      "retention-start",
    ] as const;
    const ends = [
      "landing",
      "left-coverage",
      "coverage-gap",
      "airborne",
    ] as const;
    for (const startCause of starts) {
      for (const endCause of ends) {
        const text = describeFlightSegment({ ...base, startCause, endCause });
        if (startCause !== "takeoff")
          expect(text).not.toMatch(/Takeoff observed/);
        // "no landing observed" legitimately contains the phrase, so anchor on
        // the position: only the closing clause may assert one.
        if (endCause !== "landing")
          expect(text).not.toContain("→ landing observed");
        // "departed"/"arrived" name airports we do not have for live aircraft.
        expect(text.toLowerCase()).not.toContain("departed");
        expect(text.toLowerCase()).not.toContain("arrived");
      }
    }
  });
});
