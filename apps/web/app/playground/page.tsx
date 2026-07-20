import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { CONCEPTS } from "./concepts";

export default function PlaygroundIndex() {
  return (
    <main className="mx-auto w-full max-w-5xl px-6 py-10">
      <p className="max-w-md text-sm text-muted-foreground">
        Concepts are built as generic components with real props, wired to{" "}
        <code className="font-mono text-xs text-foreground">@repo/db</code> where
        live data exists. The ones that survive become Artifacts.
      </p>
      <ul className="mt-8 grid gap-1.5 sm:grid-cols-2">
        {CONCEPTS.map((concept) => (
          <li key={concept.slug}>
            <Link
              href={`/playground/${concept.slug}`}
              className="group flex h-full flex-col gap-3 rounded-xl bg-card p-5 transition-colors hover:bg-secondary/60"
            >
              <span className="flex items-center justify-between">
                <span className="font-mono text-[10px] tracking-[0.18em] text-muted-foreground uppercase">
                  {concept.artifact}
                </span>
                <ArrowUpRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </span>
              <span className="text-lg font-semibold">{concept.title}</span>
              <span className="text-sm text-muted-foreground">
                {concept.description}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
