"use client";

import type { ComponentRenderProps } from "@openuidev/react-lang";

import { CardMarkdown } from "@repo/ui/components/markdown";
import { cn } from "@repo/ui/lib/utils";

export interface TextContentProps {
  text: string;
  variant?: "body" | "heading" | "caption" | null;
}

const VARIANTS = {
  body: "text-sm leading-relaxed",
  heading: "text-lg font-semibold tracking-tight",
  caption: "text-muted-foreground text-xs",
} as const;

/** Prose inside a composed tree. Standalone prose rides the text stream instead. */
export function TextContent({ props }: ComponentRenderProps<TextContentProps>) {
  const variant = props.variant ?? "body";

  // Only `body` is prose. `heading` and `caption` are single-line labels whose
  // whole purpose is a fixed type treatment, so markdown's block styles would
  // be overriding the very thing the variant exists to set.
  if (variant !== "body") {
    return <p className={cn(VARIANTS[variant])}>{props.text}</p>;
  }

  // A div, not a p: markdown emits block elements, and block-inside-p is
  // invalid HTML that React reports as a hydration mismatch.
  return (
    <div className={cn(VARIANTS.body)}>
      <CardMarkdown>{props.text}</CardMarkdown>
    </div>
  );
}
