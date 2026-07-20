import { Suspense } from "react";
import { X } from "lucide-react";
import { Skeleton } from "@repo/ui/components/skeleton";
import { FlightCard, formatKm } from "@/components/flight-card";
import { LivePlanes } from "./live-planes";

/** The live section reads ClickHouse per request — never prerender it. */
export const dynamic = "force-dynamic";

export default function FlightCardConcept() {
  return (
    <main className="mx-auto w-full max-w-5xl px-6 py-10">
      <header className="max-w-md">
        <h1 className="text-2xl font-semibold tracking-tight">Flight card</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          One generic component, three feeds: a fully-specified mock, a sparse
          mock, and real State Vectors from{" "}
          <code className="font-mono text-xs text-foreground">
            queryLivePlanes()
          </code>
          . Sections render only when their props exist.
        </p>
      </header>

      <div className="mt-10 grid items-start gap-x-10 gap-y-12 lg:grid-cols-3">
        <Column label="Mock · full">
          <FlightCard
            title="SWA4957, WN4957, B738"
            accentClassName="bg-amber-400"
            headerAction={
              <X aria-hidden className="size-4 text-muted-foreground" />
            }
            image={{
              src: "https://commons.wikimedia.org/wiki/Special:FilePath/N8573Z%20Southwest%20Airlines%20Boeing%20737-8H4.jpg?width=900",
              alt: "Southwest Airlines Boeing 737-8H4 climbing after takeoff",
            }}
            airline="Southwest Airlines"
            origin={{
              code: "DAL",
              city: "Dallas",
              timezoneLabel: "CST (UTC -06:00)",
              times: [
                { label: "Scheduled", value: "7:20AM" },
                { label: "Actual", value: "7:21AM" },
              ],
            }}
            destination={{
              code: "DCA",
              city: "Washington",
              timezoneLabel: "EST (UTC -05:00)",
              times: [
                { label: "Scheduled", value: "11:15AM" },
                { label: "Estimated", value: "10:42AM" },
              ],
            }}
            progress={{
              value: 715 / (715 + 1151),
              flownLabel: formatKm(715),
              flownDetail: "00:54 ago",
              remainingLabel: formatKm(1151),
              remainingDetail: "in 01:27",
            }}
            infoTitle="Flight information"
            info={[
              { value: "Boeing 737-8H4" },
              { value: "🇺🇸 USA" },
              { label: "Speed", value: "870 km/h" },
              { label: "Altitude", value: "11,300 m" },
              { label: "Ctg.", value: "Passenger" },
              { label: "Age", value: "9 yr" },
            ]}
          />
        </Column>

        <Column label="Mock · sparse">
          <FlightCard
            title="AAL2917, B772"
            accentClassName="bg-sky-400"
            origin={{ code: "DFW", city: "Dallas–Fort Worth" }}
            destination={{ code: "MIA", city: "Miami" }}
            progress={{ value: 0.22 }}
            info={[
              { label: "Speed", value: "912 km/h" },
              { label: "Altitude", value: "10,058 m" },
            ]}
          />
        </Column>

        <Column label="Live · queryLivePlanes">
          <Suspense fallback={<LiveSkeleton />}>
            <LivePlanes />
          </Suspense>
        </Column>
      </div>
    </main>
  );
}

function Column({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4">
      <h2 className="font-mono text-[10px] tracking-[0.18em] text-muted-foreground uppercase">
        {label}
      </h2>
      {children}
    </section>
  );
}

function LiveSkeleton() {
  return (
    <div className="flex w-full max-w-sm flex-col gap-1.5">
      <Skeleton className="h-10 rounded-xl" />
      <Skeleton className="h-40 rounded-xl" />
      <Skeleton className="h-10 rounded-xl" />
    </div>
  );
}
