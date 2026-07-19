import { describe, expect, test } from "bun:test";
import { accountsFromEnv } from "../src/opensky/accounts";

describe("accountsFromEnv", () => {
  test("two complete pairs → two accounts in order", () => {
    const accounts = accountsFromEnv({
      OPENSKY_CLIENT_ID: "a",
      OPENSKY_CLIENT_SECRET: "sa",
      OPENSKY_CLIENT_ID_2: "b",
      OPENSKY_CLIENT_SECRET_2: "sb",
    });
    expect(accounts.map((a) => a.label)).toEqual(["opensky-1", "opensky-2"]);
  });

  test("only the first pair → one account", () => {
    const accounts = accountsFromEnv({
      OPENSKY_CLIENT_ID: "a",
      OPENSKY_CLIENT_SECRET: "sa",
    });
    expect(accounts).toHaveLength(1);
  });

  test("no variables → empty list (the task decides to abort)", () => {
    expect(accountsFromEnv({})).toEqual([]);
  });

  test("a partial pair throws naming the missing variable (JOBS-09)", () => {
    expect(() =>
      accountsFromEnv({ OPENSKY_CLIENT_ID: "a" }),
    ).toThrow(/OPENSKY_CLIENT_SECRET/);
    expect(() =>
      accountsFromEnv({
        OPENSKY_CLIENT_ID: "a",
        OPENSKY_CLIENT_SECRET: "sa",
        OPENSKY_CLIENT_SECRET_2: "sb",
      }),
    ).toThrow(/OPENSKY_CLIENT_ID_2/);
  });

  test("the error never includes the value of the secret that is set", () => {
    let message = "";
    try {
      accountsFromEnv({ OPENSKY_CLIENT_SECRET: "super-secret-value" });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).not.toContain("super-secret-value");
    expect(message).toContain("OPENSKY_CLIENT_ID");
  });
});
