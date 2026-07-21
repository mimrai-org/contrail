"use client";

import type { ComponentRenderProps } from "@openuidev/react-lang";
import { useMemo } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis } from "recharts";

import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@repo/ui/components/card";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@repo/ui/components/chart";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useQuery } from "@repo/ui/openui/use-query";

export interface AirlineTrendsProps {
  title: string;
  top?: number | null;
  indexed?: boolean | null;
}

interface AirlineMonthsRow {
  airline: string;
  months: string[];
  monthly: number[];
  total: number;
}

/** Sky first to match the maps, then hues that hold up on the dark theme. */
const PALETTE = [
  "#38bdf8",
  "#fbbf24",
  "#34d399",
  "#f87171",
  "#a78bfa",
  "#f472b6",
  "#22d3ee",
  "#94a3b8",
];

const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

function formatMonth(month: string): string {
  const [year, m] = month.split("-");
  return `${MONTHS[Number(m) - 1] ?? m} '${year?.slice(2)}`;
}

/**
 * Month-by-month volume for the busiest airlines, one line each. In indexed
 * mode every airline is normalised to its own 2019 monthly average
 * (100 = pre-COVID level), which turns "who is biggest" into "who weathered
 * COVID best" — carriers of any size become directly comparable.
 */
export function AirlineTrends({
  props,
}: ComponentRenderProps<AirlineTrendsProps>) {
  const indexed = Boolean(props.indexed);
  const { rows, error, loading } = useQuery<AirlineMonthsRow>(
    "/api/airline-months",
    { top: props.top ?? 5 },
  );

  const { data, config } = useMemo(() => {
    const airlines = rows ?? [];
    const months = airlines[0]?.months ?? [];

    const baselines = airlines.map((airline) => {
      const values2019 = airline.monthly.filter((_, i) =>
        months[i]?.startsWith("2019"),
      );
      return values2019.length > 0
        ? values2019.reduce((sum, v) => sum + v, 0) / values2019.length
        : 0;
    });

    const data = months.map((month, i) => {
      const point: Record<string, string | number | null> = { month };
      airlines.forEach((airline, a) => {
        const value = airline.monthly[i] ?? 0;
        point[airline.airline] = indexed
          ? baselines[a]
            ? Math.round((value / (baselines[a] ?? 1)) * 100)
            : null
          : value;
      });
      return point;
    });

    const config = Object.fromEntries(
      airlines.map((airline, a) => [
        airline.airline,
        { label: airline.airline, color: PALETTE[a % PALETTE.length] },
      ]),
    ) satisfies ChartConfig;

    return { data, config };
  }, [rows, indexed]);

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
          <ChartContainer config={config} className="w-full">
            <LineChart
              data={data}
              margin={{ top: 12, right: 12, left: 0, bottom: 0 }}
            >
              <CartesianGrid vertical={false} />
              <XAxis
                dataKey="month"
                tickLine={false}
                axisLine={false}
                minTickGap={28}
                tickFormatter={(value: string) => formatMonth(value)}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={44}
                tickFormatter={(value: number) =>
                  indexed
                    ? `${value}%`
                    : value >= 1000
                      ? `${Math.round(value / 1000)}k`
                      : String(value)
                }
              />
              <ChartTooltip
                content={
                  <ChartTooltipContent
                    labelFormatter={(value) => formatMonth(String(value))}
                  />
                }
              />
              <ChartLegend content={<ChartLegendContent />} />
              {indexed ? (
                <ReferenceLine
                  y={100}
                  stroke="#64748b"
                  strokeDasharray="4 3"
                  label={{
                    value: "2019 avg",
                    position: "insideTopRight",
                    fill: "#64748b",
                    fontSize: 10,
                  }}
                />
              ) : null}
              {Object.keys(config).map((airline) => (
                <Line
                  key={airline}
                  dataKey={airline}
                  type="monotone"
                  stroke={`var(--color-${airline})`}
                  strokeWidth={1.75}
                  dot={false}
                  connectNulls={false}
                />
              ))}
            </LineChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  );
}
