"use client";

import type { ComponentRenderProps } from "@openuidev/react-lang";

import { cn } from "@repo/ui/lib/utils";

export interface ScanBadgeProps {
  text: string;
}

/**
 * The provenance line under a ranked answer — `6.4M positions scanned · 111 ms
 * · ClickHouse`.
 *
 * The string is built server-side by `formatScanBadge` from the statistics
 * ClickHouse reported for the query that produced the answer above it, and
 * travels through the agent untouched. That is the whole design: the badge is
 * a claim made to someone who may not believe it, and it only survives "is
 * that real?" if the number was never retyped, rounded up, or estimated from a
 * table size on the way here.
 *
 * Rendered small and muted on purpose. It is evidence, not a headline — the
 * answer is the finding, this is the footnote that makes it checkable.
 */
export function ScanBadge({ props }: ComponentRenderProps<ScanBadgeProps>) {
  const text = props.text?.trim();
  if (!text) return null;

  return (
    <div
      className={cn(
        "text-muted-foreground inline-flex items-center gap-1.5",
        "font-mono text-xs tabular-nums",
      )}
    >
      <span
        aria-hidden
        className="bg-emerald-500/70 size-1.5 shrink-0 rounded-full"
      />
      {text}
    </div>
  );
}
