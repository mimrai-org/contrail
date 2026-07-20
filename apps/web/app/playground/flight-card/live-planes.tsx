import { queryLivePlanes, type LivePlaneRow } from "@repo/db";
import { Radar } from "lucide-react";
import { FlightCard, type FlightCardInfoItem } from "@/components/flight-card";

function formatAgo(epochSeconds: number): string {
  const seconds = Math.max(0, Math.round(Date.now() / 1000 - epochSeconds));
  return seconds < 60 ? `${seconds} s ago` : `${Math.round(seconds / 60)} min ago`;
}

function infoFor(plane: LivePlaneRow): FlightCardInfoItem[] {
  const info: FlightCardInfoItem[] = [
    { label: "Country", value: plane.origin_country, wide: true },
  ];
  if (plane.velocity !== null)
    info.push({ label: "Speed", value: `${Math.round(plane.velocity * 3.6)} km/h` });
  if (plane.geo_altitude !== null)
    info.push({
      label: "Altitude",
      value: `${new Intl.NumberFormat("en-US").format(Math.round(plane.geo_altitude))} m`,
    });
  if (plane.heading !== null)
    info.push({ label: "Heading", value: `${Math.round(plane.heading)}°` });
  info.push({ label: "Seen", value: formatAgo(plane.ts) });
  info.push({
    label: "Position",
    value: `${plane.lat.toFixed(2)}, ${plane.lon.toFixed(2)}`,
    wide: true,
  });
  return info;
}

/**
 * The same generic card fed by the Live Poll: no schedule, no route, no photo
 * is known for a State Vector, so the card degrades to header + info grid.
 * Renders the three fastest airborne aircraft from the last window.
 */
export async function LivePlanes() {
  let planes: LivePlaneRow[];
  try {
    planes = await queryLivePlanes();
  } catch (error) {
    return (
      <Offline
        detail={error instanceof Error ? error.message : "Unknown error"}
      />
    );
  }
  if (planes.length === 0) {
    return <Offline detail="Query succeeded but no airborne aircraft in the current window — is the Live Poll running?" />;
  }
  const fastest = [...planes]
    .sort((a, b) => (b.velocity ?? 0) - (a.velocity ?? 0))
    .slice(0, 3);
  return (
    <div className="flex flex-col gap-6">
      {fastest.map((plane) => (
        <FlightCard
          key={plane.icao24}
          title={`${plane.callsign.trim() || "———"} · ${plane.icao24.toUpperCase()}`}
          accentClassName="bg-emerald-400"
          infoTitle="State Vector"
          info={infoFor(plane)}
        />
      ))}
      <p className="max-w-sm font-mono text-[11px] leading-relaxed text-muted-foreground">
        {planes.length} airborne aircraft in the last window · showing the 3
        fastest · queryLivePlanes()
      </p>
    </div>
  );
}

function Offline({ detail }: { detail: string }) {
  return (
    <div className="flex w-full max-w-sm flex-col gap-3 rounded-xl border border-dashed border-border p-5">
      <span className="flex items-center gap-2 text-sm font-medium">
        <Radar className="size-4 text-muted-foreground" />
        ClickHouse unreachable
      </span>
      <p className="text-sm text-muted-foreground">
        The live section needs <code className="font-mono text-xs">CLICKHOUSE_URL</code>{" "}
        (see <code className="font-mono text-xs">apps/web/.env.local</code>).
      </p>
      <p className="font-mono text-[11px] leading-relaxed break-all text-muted-foreground/70">
        {detail}
      </p>
    </div>
  );
}
