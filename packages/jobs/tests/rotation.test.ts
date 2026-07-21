import { describe, expect, test } from "bun:test";
import {
  AccountRotation,
  rotationStateSchema,
} from "../src/opensky/rotation";

const MIN = 60_000;

function healthyRotation(accounts = 2): AccountRotation {
  return new AccountRotation({ accountCount: accounts });
}

describe("AccountRotation", () => {
  test("alternates accounts round-robin at the 60 s base cadence", () => {
    const rotation = healthyRotation();
    expect(rotation.next(0)).toBe(0);
    expect(rotation.next(0)).toBe(1);
    expect(rotation.next(0)).toBe(0);
    expect(rotation.next(0)).toBe(1);
    expect(rotation.cadenceSeconds(0)).toBe(60);
  });

  test("a 429 with Retry-After puts the account aside and degrades to 120 s", () => {
    const rotation = healthyRotation();
    rotation.report(1, { kind: "rate_limited", retryAfterS: 300 }, 0);

    expect(rotation.next(0)).toBe(0);
    expect(rotation.next(0)).toBe(0);
    expect(rotation.cadenceSeconds(0)).toBe(120);

    // past the Retry-After the full round-robin resumes
    const later = 301_000;
    expect(rotation.cadenceSeconds(later)).toBe(60);
    const picks = [rotation.next(later), rotation.next(later)];
    expect(picks.sort()).toEqual([0, 1]);
  });

  test("sustained 403 failures disable the account for a long while", () => {
    const rotation = healthyRotation();
    rotation.report(0, { kind: "forbidden" }, 0);
    rotation.report(0, { kind: "forbidden" }, 0);
    // below the threshold the account stays in the rotation
    expect(new Set([rotation.next(0), rotation.next(0)])).toEqual(
      new Set([0, 1]),
    );

    rotation.report(0, { kind: "forbidden" }, 0);
    // threshold (3) reached → out for 15 min
    expect(rotation.next(0)).toBe(1);
    expect(rotation.next(14 * MIN)).toBe(1);
    expect(rotation.cadenceSeconds(14 * MIN)).toBe(120);
    expect(rotation.cadenceSeconds(16 * MIN)).toBe(60);
  });

  test("an ok poll resets the account's failure counter", () => {
    const rotation = healthyRotation();
    rotation.report(0, { kind: "forbidden" }, 0);
    rotation.report(0, { kind: "forbidden" }, 0);
    rotation.report(0, { kind: "ok" }, 0);
    rotation.report(0, { kind: "forbidden" }, 0);
    rotation.report(0, { kind: "forbidden" }, 0);
    // without the reset this would have been the 4th/5th consecutive failure
    expect(new Set([rotation.next(0), rotation.next(0)])).toEqual(
      new Set([0, 1]),
    );
  });

  test("no account available: next() is null and cadence waits for the first re-enable", () => {
    const rotation = healthyRotation();
    rotation.report(0, { kind: "rate_limited", retryAfterS: 600 }, 0);
    rotation.report(1, { kind: "rate_limited", retryAfterS: 300 }, 0);

    expect(rotation.next(0)).toBeNull();
    expect(rotation.cadenceSeconds(0)).toBe(300);
  });

  test("the no-account wait never drops below the degraded cadence", () => {
    const rotation = healthyRotation();
    rotation.report(0, { kind: "rate_limited", retryAfterS: 30 }, 0);
    rotation.report(1, { kind: "rate_limited", retryAfterS: 10 }, 0);

    expect(rotation.cadenceSeconds(0)).toBe(120);
  });

  test("with a single configured account the cadence is the degraded one", () => {
    const rotation = healthyRotation(1);
    expect(rotation.next(0)).toBe(0);
    expect(rotation.cadenceSeconds(0)).toBe(120);
  });

  test("state survives the run boundary: a restored 429 still holds (JOBS-04)", () => {
    const rotation = healthyRotation();
    rotation.next(0); // round-robin at 1
    rotation.report(1, { kind: "rate_limited", retryAfterS: 600 }, 0);

    const restored = new AccountRotation({ accountCount: 2 }, rotation.snapshot());
    // account 1 stays aside in the successor run
    expect(restored.next(100_000)).toBe(0);
    expect(restored.next(100_000)).toBe(0);
    expect(restored.cadenceSeconds(100_000)).toBe(120);
    // and comes back once the original Retry-After expires
    expect(restored.cadenceSeconds(601_000)).toBe(60);
  });

  test("the round-robin resumes where it left off after a restore", () => {
    const rotation = healthyRotation();
    expect(rotation.next(0)).toBe(0);

    const restored = new AccountRotation({ accountCount: 2 }, rotation.snapshot());
    expect(restored.next(0)).toBe(1);
    expect(restored.next(0)).toBe(0);
  });

  test("a snapshot with a different account count is ignored", () => {
    const rotation = healthyRotation();
    rotation.report(0, { kind: "rate_limited", retryAfterS: 600 }, 0);

    const restored = new AccountRotation(
      { accountCount: 1 },
      rotation.snapshot(),
    );
    expect(restored.next(0)).toBe(0);
  });

  test("STD-07: 429 → hard failure → recovery through the SERIALIZED checkpoint", () => {
    // The run polls, gets a 429 with Retry-After, then dies on a hard error
    // (e.g. ClickHouse down). Recovery restores from the metadata checkpoint,
    // which crosses a JSON boundary and the zod schema — exactly the path
    // restoredRotation() takes in ingest-live.
    const rotation = healthyRotation();
    rotation.next(0); // account 0 polls
    rotation.report(0, { kind: "rate_limited", retryAfterS: 1800 }, 0);

    const wire = JSON.parse(JSON.stringify(rotation.snapshot())) as unknown;
    const checkpoint = rotationStateSchema.safeParse(wire);
    expect(checkpoint.success).toBe(true);

    const restored = new AccountRotation({ accountCount: 2 }, checkpoint.data);
    // Retry-After survives: account 0 stays aside, cadence degraded...
    expect(restored.next(MIN)).toBe(1);
    expect(restored.next(MIN)).toBe(1);
    expect(restored.cadenceSeconds(MIN)).toBe(120);
    // ...and the account returns once the original Retry-After expires.
    expect(restored.cadenceSeconds(1_801_000)).toBe(60);
  });

  test("a 429 without Retry-After uses the conservative fallback", () => {
    const rotation = healthyRotation();
    rotation.report(1, { kind: "rate_limited", retryAfterS: null }, 0);
    // 15 min later it is still out (30 min fallback)
    expect(rotation.next(15 * MIN)).toBe(0);
    expect(rotation.next(15 * MIN)).toBe(0);
    // 31 min later it is back
    const later = 31 * MIN;
    const picks = [rotation.next(later), rotation.next(later)];
    expect(picks.sort()).toEqual([0, 1]);
  });
});
