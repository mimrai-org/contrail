import { describe, expect, test } from "bun:test";
import {
  ProtocolError,
  parseStatesBody,
  parseTokenBody,
} from "../src/opensky/parse";

describe("parseStatesBody", () => {
  test("accepts a valid body with states", () => {
    const body = { time: 1753000000, states: [["a835af", "UAL123"]] };
    expect(parseStatesBody(body)).toEqual(body);
  });

  test("accepts null states (empty OpenSky response)", () => {
    expect(parseStatesBody({ time: 1753000000, states: null })).toEqual({
      time: 1753000000,
      states: null,
    });
  });

  test("rejects a malformed 200 as ProtocolError", () => {
    expect(() => parseStatesBody({ ok: true })).toThrow(ProtocolError);
    expect(() => parseStatesBody("proxy html page")).toThrow(ProtocolError);
    expect(() => parseStatesBody({ time: "no", states: null })).toThrow(
      ProtocolError,
    );
    expect(() => parseStatesBody({ time: 1, states: "x" })).toThrow(
      ProtocolError,
    );
  });
});

describe("parseTokenBody", () => {
  test("accepts a valid token", () => {
    expect(parseTokenBody({ access_token: "tok", expires_in: 1800 })).toEqual({
      accessToken: "tok",
      expiresInS: 1800,
    });
  });

  test("rejects empty access_token and non-positive/non-finite expires_in", () => {
    expect(() => parseTokenBody({ access_token: "", expires_in: 1800 })).toThrow(
      ProtocolError,
    );
    expect(() => parseTokenBody({ access_token: "tok", expires_in: 0 })).toThrow(
      ProtocolError,
    );
    expect(() =>
      parseTokenBody({ access_token: "tok", expires_in: Infinity }),
    ).toThrow(ProtocolError);
    expect(() => parseTokenBody(null)).toThrow(ProtocolError);
  });
});
