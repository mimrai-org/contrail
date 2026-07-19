import { describe, expect, test } from "bun:test";
import { accountsFromEnv } from "../src/opensky/accounts";

describe("accountsFromEnv", () => {
  test("dos pares completos → dos cuentas en orden", () => {
    const accounts = accountsFromEnv({
      OPENSKY_CLIENT_ID: "a",
      OPENSKY_CLIENT_SECRET: "sa",
      OPENSKY_CLIENT_ID_2: "b",
      OPENSKY_CLIENT_SECRET_2: "sb",
    });
    expect(accounts.map((a) => a.label)).toEqual(["opensky-1", "opensky-2"]);
  });

  test("solo el primer par → una cuenta", () => {
    const accounts = accountsFromEnv({
      OPENSKY_CLIENT_ID: "a",
      OPENSKY_CLIENT_SECRET: "sa",
    });
    expect(accounts).toHaveLength(1);
  });

  test("sin variables → lista vacía (el task decide abortar)", () => {
    expect(accountsFromEnv({})).toEqual([]);
  });

  test("un par parcial lanza nombrando la variable ausente (JOBS-09)", () => {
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

  test("el error nunca incluye el valor del secret definido", () => {
    let message = "";
    try {
      accountsFromEnv({ OPENSKY_CLIENT_SECRET: "super-secreto" });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).not.toContain("super-secreto");
    expect(message).toContain("OPENSKY_CLIENT_ID");
  });
});
