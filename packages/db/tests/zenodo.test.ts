import { describe, expect, test } from "bun:test";
import {
  FLIGHTLIST_MONTHS,
  flightlistUrl,
  isFlightlistFile,
  parseZenodoRecord,
  selectFlightlistFiles,
  validateFlightlistManifest,
} from "../src/zenodo";

/** One valid file name per expected month — the complete 30-file manifest. */
function completeManifest(): string[] {
  return FLIGHTLIST_MONTHS.map(
    (month) => `flightlist_${month}01_${month}28.csv.gz`,
  );
}

describe("isFlightlistFile", () => {
  test("accepts the real record file names", () => {
    expect(isFlightlistFile("flightlist_20190101_20190131.csv.gz")).toBe(true);
    expect(isFlightlistFile("flightlist_20210601_20210630.csv.gz")).toBe(true);
  });

  test("rejects everything else", () => {
    expect(isFlightlistFile("readme.md")).toBe(false);
    expect(isFlightlistFile("LICENSE.txt")).toBe(false);
    expect(isFlightlistFile("flightlist_2019_2019.csv.gz")).toBe(false);
    expect(isFlightlistFile("../etc/passwd")).toBe(false);
    expect(isFlightlistFile("flightlist_20190101_20190131.csv.gz'--")).toBe(false);
  });
});

describe("flightlistUrl", () => {
  test("builds the Zenodo API download URL", () => {
    expect(flightlistUrl("flightlist_20190101_20190131.csv.gz")).toBe(
      "https://zenodo.org/api/records/5092942/files/flightlist_20190101_20190131.csv.gz/content",
    );
  });

  test("throws on non-whitelisted names (the URL ends up interpolated in SQL)", () => {
    expect(() => flightlistUrl("x', 'CSVWithNames') --")).toThrow(
      "Refusing to build URL",
    );
  });
});

describe("parseZenodoRecord", () => {
  test("accepts a record with a files array", () => {
    expect(
      parseZenodoRecord({ files: [{ key: "a.csv.gz", size: 1 }] }),
    ).toEqual([{ key: "a.csv.gz", size: 1 }]);
  });

  test("rejects bodies without a files array (DB-02)", () => {
    expect(() => parseZenodoRecord(null)).toThrow("Malformed Zenodo record");
    expect(() => parseZenodoRecord("error page")).toThrow("Malformed Zenodo record");
    expect(() => parseZenodoRecord({ hits: [] })).toThrow("Malformed Zenodo record");
  });

  test("rejects file entries without a string key (DB-02)", () => {
    expect(() => parseZenodoRecord({ files: [{ size: 1 }] })).toThrow(
      'files[0] has no string "key"',
    );
  });
});

describe("selectFlightlistFiles", () => {
  test("filters to flightlist files and sorts", () => {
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

describe("validateFlightlistManifest", () => {
  test("accepts the complete 30-month manifest", () => {
    expect(FLIGHTLIST_MONTHS).toHaveLength(30);
    expect(() => validateFlightlistManifest(completeManifest())).not.toThrow();
  });

  test("rejects an incomplete manifest naming the missing month (DB-02)", () => {
    const incomplete = completeManifest().filter(
      (name) => !name.includes("202004"),
    );
    expect(() => validateFlightlistManifest(incomplete)).toThrow(
      /missing months: 202004/,
    );
  });

  test("rejects a manifest with a duplicated month (DB-02)", () => {
    const duplicated = [
      ...completeManifest(),
      "flightlist_20200415_20200430.csv.gz",
    ];
    expect(() => validateFlightlistManifest(duplicated)).toThrow(
      /duplicated months/,
    );
  });

  test("rejects months outside the record's range (DB-02)", () => {
    const drifted = [
      ...completeManifest().slice(1),
      "flightlist_20210701_20210731.csv.gz",
    ];
    expect(() => validateFlightlistManifest(drifted)).toThrow(
      /unexpected months: 202107/,
    );
  });

  test("rejects names that bypassed the whitelist", () => {
    expect(() => validateFlightlistManifest(["nope.csv.gz"])).toThrow(
      "Unexpected file name",
    );
  });
});
