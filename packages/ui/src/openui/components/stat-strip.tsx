"use client";

import type { ComponentRenderProps } from "@openuidev/react-lang";

import { Card, CardContent } from "@repo/ui/components/card";
import { cn } from "@repo/ui/lib/utils";

export interface StatStripProps {
  stats: { label: string; value: string; hint?: string | null }[];
}

/**
 * A row of headline numbers. Values arrive pre-formatted from the agent — this
 * is the one component whose data IS its props, because a KPI strip is a
 * handful of tokens rather than a dataset.
 */
export function StatStrip({ props }: ComponentRenderProps<StatStripProps>) {
  const stats = props.stats ?? [];
  if (stats.length === 0) return null;

  return (
    <div
      className={cn(
        "grid gap-3",
        stats.length >= 4 ? "grid-cols-2 md:grid-cols-4" : "grid-cols-2",
      )}
    >
      {stats.map((stat, i) => (
        <Card key={`${stat.label}-${i}`}>
          <CardContent className="p-4">
            <div className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
              {stat.label}
            </div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">
              {stat.value}
            </div>
            {stat.hint ? (
              <div className="text-muted-foreground mt-1 text-xs">
                {stat.hint}
              </div>
            ) : null}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
