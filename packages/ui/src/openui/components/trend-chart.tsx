"use client";

import type { ComponentRenderProps } from "@openuidev/react-lang";
import { useMemo } from "react";
import { Area, AreaChart, CartesianGrid, ReferenceLine, XAxis, YAxis } from "recharts";

import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@repo/ui/components/card";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@repo/ui/components/chart";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useQuery } from "@repo/ui/openui/use-query";

export interface TrendChartProps {
  title: string;
  granularity?: "day" | "month" | null;
  markers?: { date: string; label: string }[] | null;
}

interface TimelinePoint {
  date: string;
  flights: number;
}

const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/** "2020-03-15" | "2020-03" → "Mar '20" (ticks) or "15 Mar 2020" (tooltip). */
function formatDate(date: string, style: "tick" | "full"): string {
  const [year, month, day] = date.split("-");
  const name = MONTHS[Number(month) - 1] ?? month;
  if (style === "tick") return `${name} '${year?.slice(2)}`;
  return day ? `${Number(day)} ${name} ${year}` : `${name} ${year}`;
}

const chartConfig = {
  flights: { label: "Flights", color: "#38bdf8" },
} satisfies ChartConfig;

/**
 * Flight volume over time — the shape of the COVID collapse. The agent only
 * names a granularity and, optionally, dated event markers; the ~900 points
 * come from the flight_counts_daily derived table via /api/flights-timeline.
 *
 * Markers are drawn exactly where the agent dates them. The prompt restricts
 * them to well-known dated events; this component just renders.
 */
export function TrendChart({ props }: ComponentRenderProps<TrendChartProps>) {
  const granularity = props.granularity ?? "day";
  const { rows, error, loading } = useQuery<TimelinePoint>(
    "/api/flights-timeline",
    { granularity },
  );

  // A category axis only draws a ReferenceLine whose x matches a data point,
  // so month granularity truncates marker dates to their month.
  const markers = useMemo(
    () =>
      (props.markers ?? []).map((marker) => ({
        ...marker,
        date:
          granularity === "month" ? marker.date.slice(0, 7) : marker.date,
      })),
    [props.markers, granularity],
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>{props.title}</CardTitle>
      </CardHeader>
      <CardContent>
        {loading ? (
          <Skeleton className="aspect-video w-full" />
        ) : error ? (
          <p className="text-destructive text-sm">{error}</p>
        ) : (
          <ChartContainer config={chartConfig} className="w-full">
            <AreaChart
              data={rows ?? []}
              margin={{ top: 12, right: 12, left: 0, bottom: 0 }}
            >
              <defs>
                <linearGradient id="trend-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="5%"
                    stopColor="var(--color-flights)"
                    stopOpacity={0.5}
                  />
                  <stop
                    offset="95%"
                    stopColor="var(--color-flights)"
                    stopOpacity={0.02}
                  />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} />
              <XAxis
                dataKey="date"
                tickLine={false}
                axisLine={false}
                minTickGap={40}
                tickFormatter={(value: string) => formatDate(value, "tick")}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={44}
                tickFormatter={(value: number) =>
                  value >= 1000 ? `${Math.round(value / 1000)}k` : String(value)
                }
              />
              <ChartTooltip
                content={
                  <ChartTooltipContent
                    labelFormatter={(value) =>
                      formatDate(String(value), "full")
                    }
                  />
                }
              />
              {markers.map((marker) => (
                <ReferenceLine
                  key={`${marker.date}-${marker.label}`}
                  x={marker.date}
                  stroke="#fbbf24"
                  strokeDasharray="4 3"
                  label={{
                    value: marker.label,
                    position: "insideTopLeft",
                    fill: "#fbbf24",
                    fontSize: 10,
                  }}
                />
              ))}
              <Area
                dataKey="flights"
                type="monotone"
                stroke="var(--color-flights)"
                strokeWidth={1.5}
                fill="url(#trend-fill)"
                isAnimationActive={true}
              />
            </AreaChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  );
}
