/**
 * Dataset "Crowdsourced air traffic data from The OpenSky Network" (Zenodo
 * record 5092942): 30 monthly files flightlist_YYYYMMDD_YYYYMMDD.csv.gz
 * (2019-01 through 2021-06). Non-commercial license; credit The OpenSky
 * Network.
 */
export const ZENODO_RECORD_URL = "https://zenodo.org/api/records/5092942";

/** Verified against ClickHouse Cloud after the full 30-file load. */
export const EXPECTED_FLIGHT_ROWS = 66_010_819;

/**
 * Column contract of the flightlist CSVs. Kept in sync with
 * migrations/0001-flights.sql — tests/flights-contract.test.ts enforces it.
 * The structure is explicit so the load never depends on schema inference;
 * dataset timestamps are ISO 8601 with offset → date_time_input_format
 * best_effort on the insert.
 */
export const FLIGHTLIST_CSV_COLUMNS: ReadonlyArray<{
  name: string;
  type: string;
}> = [
  { name: "callsign", type: "String" },
  { name: "number", type: "String" },
  { name: "icao24", type: "String" },
  { name: "registration", type: "String" },
  { name: "typecode", type: "String" },
  { name: "origin", type: "String" },
  { name: "destination", type: "String" },
  { name: "firstseen", type: "DateTime" },
  { name: "lastseen", type: "DateTime" },
  { name: "day", type: "DateTime" },
  { name: "latitude_1", type: "Float64" },
  { name: "longitude_1", type: "Float64" },
  { name: "altitude_1", type: "Float64" },
  { name: "latitude_2", type: "Float64" },
  { name: "longitude_2", type: "Float64" },
  { name: "altitude_2", type: "Float64" },
];

const FLIGHTLIST_NAME = /^flightlist_\d{8}_\d{8}\.csv\.gz$/;

export function isFlightlistFile(name: string): boolean {
  return FLIGHTLIST_NAME.test(name);
}

/**
 * The URL gets interpolated into the seed SQL, so the name MUST pass this
 * whitelist — anything outside the pattern (SQL injection, path traversal)
 * is rejected before it can reach the query.
 */
export function flightlistUrl(name: string): string {
  if (!isFlightlistFile(name)) {
    throw new Error(`Refusing to build URL for unexpected file name "${name}"`);
  }
  return `${ZENODO_RECORD_URL}/files/${name}/content`;
}

export interface ZenodoFile {
  key: string;
  size?: number;
}

/** Validates the shape of the Zenodo record API response before trusting it. */
export function parseZenodoRecord(body: unknown): ZenodoFile[] {
  if (
    typeof body !== "object" ||
    body === null ||
    !Array.isArray((body as { files?: unknown }).files)
  ) {
    throw new Error(
      "Malformed Zenodo record response: expected an object with a files array",
    );
  }
  return (body as { files: unknown[] }).files.map((file, index) => {
    if (
      typeof file !== "object" ||
      file === null ||
      typeof (file as { key?: unknown }).key !== "string"
    ) {
      throw new Error(
        `Malformed Zenodo record response: files[${index}] has no string "key"`,
      );
    }
    return file as ZenodoFile;
  });
}

export function selectFlightlistFiles(files: ZenodoFile[]): string[] {
  return files
    .map((file) => file.key)
    .filter(isFlightlistFile)
    .sort();
}

/** The 30 months the record covers, as YYYYMM strings (201901..202106). */
export const FLIGHTLIST_MONTHS: readonly string[] = (() => {
  const months: string[] = [];
  for (let year = 2019; year <= 2021; year += 1) {
    const lastMonth = year === 2021 ? 6 : 12;
    for (let month = 1; month <= lastMonth; month += 1) {
      months.push(`${year}${String(month).padStart(2, "0")}`);
    }
  }
  return months;
})();

/**
 * Fails unless the manifest covers exactly the 30 expected months. Without
 * this check a truncated Zenodo listing would seed an incomplete dataset and
 * still exit 0 — recovering later requires a full --force reload.
 */
export function validateFlightlistManifest(names: string[]): void {
  const prefixLength = "flightlist_".length;
  const seen = new Map<string, string>();
  const duplicates: string[] = [];
  for (const name of names) {
    if (!isFlightlistFile(name)) {
      throw new Error(`Unexpected file name in flightlist manifest: "${name}"`);
    }
    const month = name.slice(prefixLength, prefixLength + 6);
    if (seen.has(month)) {
      duplicates.push(`${seen.get(month)} / ${name}`);
    }
    seen.set(month, name);
  }
  const missing = FLIGHTLIST_MONTHS.filter((month) => !seen.has(month));
  const unexpected = [...seen.keys()].filter(
    (month) => !FLIGHTLIST_MONTHS.includes(month),
  );
  if (missing.length > 0 || unexpected.length > 0 || duplicates.length > 0) {
    const details = [
      missing.length > 0 ? `missing months: ${missing.join(", ")}` : "",
      unexpected.length > 0 ? `unexpected months: ${unexpected.join(", ")}` : "",
      duplicates.length > 0 ? `duplicated months: ${duplicates.join("; ")}` : "",
    ]
      .filter(Boolean)
      .join(" — ");
    throw new Error(
      `Zenodo manifest mismatch: expected ${FLIGHTLIST_MONTHS.length} monthly flightlist files (2019-01..2021-06), got ${names.length} — ${details}`,
    );
  }
}
