"use client";

import type { ComponentRenderProps } from "@openuidev/react-lang";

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
  return <p className={cn(VARIANTS[props.variant ?? "body"])}>{props.text}</p>;
}
