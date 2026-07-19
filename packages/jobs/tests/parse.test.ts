import { describe, expect, test } from "bun:test";
import {
  ProtocolError,
  parseStatesBody,
  parseTokenBody,
} from "../src/opensky/parse";

describe("parseStatesBody", () => {
  test("acepta un cuerpo válido con states", () => {
    const body = { time: 1753000000, states: [["a835af", "UAL123"]] };
    expect(parseStatesBody(body)).toEqual(body);
  });

  test("acepta states null (respuesta vacía de OpenSky)", () => {
    expect(parseStatesBody({ time: 1753000000, states: null })).toEqual({
      time: 1753000000,
      states: null,
    });
  });

  test("rechaza un 200 malformado como ProtocolError", () => {
    expect(() => parseStatesBody({ ok: true })).toThrow(ProtocolError);
    expect(() => parseStatesBody("html de un proxy")).toThrow(ProtocolError);
    expect(() => parseStatesBody({ time: "no", states: null })).toThrow(
      ProtocolError,
    );
    expect(() => parseStatesBody({ time: 1, states: "x" })).toThrow(
      ProtocolError,
    );
  });
});

describe("parseTokenBody", () => {
  test("acepta un token válido", () => {
    expect(parseTokenBody({ access_token: "tok", expires_in: 1800 })).toEqual({
      accessToken: "tok",
      expiresInS: 1800,
    });
  });

  test("rechaza access_token vacío o expires_in no positivo/no finito", () => {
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
