import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Playground — contrail",
  description: "Visual concepts auditioning to become Artifacts.",
};

/**
 * The playground always renders dark: concepts are auditioned in the theme
 * the agent's Artifacts will ship in. The `dark` class scopes the tokens so
 * the rest of the app keeps following the system theme.
 */
export default function PlaygroundLayout({ children }: { children: ReactNode }) {
  return (
    <div className="dark min-h-svh bg-background text-foreground">
      <header className="mx-auto flex w-full max-w-5xl items-baseline gap-3 px-6 pt-8 pb-2">
        <Link
          href="/playground"
          className="font-mono text-xs font-semibold tracking-[0.22em] uppercase"
        >
          contrail
        </Link>
        <span aria-hidden className="h-3 w-px self-center bg-border" />
        <span className="font-mono text-xs tracking-[0.22em] text-muted-foreground uppercase">
          playground
        </span>
      </header>
      {children}
    </div>
  );
}
