/**
 * Dataset "Crowdsourced air traffic data from The OpenSky Network" (Zenodo
 * record 5092942): 30 ficheros mensuales flightlist_YYYYMMDD_YYYYMMDD.csv.gz
 * (2019-01 a 2021-06). Licencia no comercial; citar a The OpenSky Network.
 */
export const ZENODO_RECORD_URL = "https://zenodo.org/api/records/5092942";

const FLIGHTLIST_NAME = /^flightlist_\d{8}_\d{8}\.csv\.gz$/;

export function isFlightlistFile(name: string): boolean {
  return FLIGHTLIST_NAME.test(name);
}

/**
 * La URL se interpola en el SQL del seed, así que el nombre DEBE pasar por esta
 * whitelist — cualquier valor fuera del patrón (inyección SQL, path traversal)
 * se rechaza antes de tocar la query.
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

export function selectFlightlistFiles(files: ZenodoFile[]): string[] {
  return files
    .map((file) => file.key)
    .filter(isFlightlistFile)
    .sort();
}
