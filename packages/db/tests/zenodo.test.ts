import { describe, expect, test } from "bun:test";
import {
  flightlistUrl,
  isFlightlistFile,
  selectFlightlistFiles,
} from "../src/zenodo";

describe("isFlightlistFile", () => {
  test("acepta los nombres reales del record", () => {
    expect(isFlightlistFile("flightlist_20190101_20190131.csv.gz")).toBe(true);
    expect(isFlightlistFile("flightlist_20210601_20210630.csv.gz")).toBe(true);
  });

  test("rechaza todo lo demás", () => {
    expect(isFlightlistFile("readme.md")).toBe(false);
    expect(isFlightlistFile("LICENSE.txt")).toBe(false);
    expect(isFlightlistFile("flightlist_2019_2019.csv.gz")).toBe(false);
    expect(isFlightlistFile("../etc/passwd")).toBe(false);
    expect(isFlightlistFile("flightlist_20190101_20190131.csv.gz'--")).toBe(false);
  });
});

describe("flightlistUrl", () => {
  test("compone la URL de descarga de la API de Zenodo", () => {
    expect(flightlistUrl("flightlist_20190101_20190131.csv.gz")).toBe(
      "https://zenodo.org/api/records/5092942/files/flightlist_20190101_20190131.csv.gz/content",
    );
  });

  test("lanza ante nombres no whitelisteados (la URL acaba interpolada en SQL)", () => {
    expect(() => flightlistUrl("x', 'CSVWithNames') --")).toThrow(
      "Refusing to build URL",
    );
  });
});

describe("selectFlightlistFiles", () => {
  test("filtra a los flightlist y ordena", () => {
    expect(
      selectFlightlistFiles([
        { key: "readme.md" },
        { key: "flightlist_20200101_20200131.csv.gz" },
        { key: "LICENSE.txt" },
        { key: "flightlist_20190101_20190131.csv.gz" },
      ]),
    ).toEqual([
      "flightlist_20190101_20190131.csv.gz",
      "flightlist_20200101_20200131.csv.gz",
    ]);
  });
});
