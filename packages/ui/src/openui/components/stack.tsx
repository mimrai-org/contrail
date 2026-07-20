"use client";

import type { ComponentRenderProps } from "@openuidev/react-lang";

import { cn } from "@repo/ui/lib/utils";

export interface StackProps {
  children: unknown[];
  gap?: "sm" | "md" | "lg" | null;
}

const GAPS = { sm: "gap-2", md: "gap-4", lg: "gap-6" } as const;

/**
 * Vertical composition. `renderNode` turns each child element of the parsed
 * program into a React node — children arrive as parsed references, not JSX.
 */
export function Stack({ props, renderNode }: ComponentRenderProps<StackProps>) {
  return (
    <div className={cn("flex flex-col", GAPS[props.gap ?? "md"])}>
      {(props.children ?? []).map((child, i) => (
        <div key={i}>{renderNode(child)}</div>
      ))}
    </div>
  );
}
