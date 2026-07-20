import type { ReactNode } from "react";
import { Plane } from "lucide-react";
import { cn } from "@repo/ui/lib/utils";

/** One labelled time reading for an endpoint ("Scheduled 7:20 AM"). */
export interface FlightCardTime {
  label: string;
  value: string;
}

/** One side of the route (origin or destination). */
export interface FlightCardEndpoint {
  /** Airport code, rendered huge ("DAL"). */
  code: string;
  city?: string;
  /** Timezone caption ("CST (UTC -06:00)"). */
  timezoneLabel?: string;
  /** Rows are paired with the opposite endpoint by index. */
  times?: FlightCardTime[];
}

/** Great-circle progress between the endpoints. */
export interface FlightCardProgress {
  /** Fraction already flown, clamped to [0, 1]. */
  value: number;
  flownLabel?: string;
  flownDetail?: string;
  remainingLabel?: string;
  remainingDetail?: string;
}

/** One cell of the info grid. `value` is a node so callers can pass flags, icons, locks… */
export interface FlightCardInfoItem {
  label?: string;
  value: ReactNode;
  /** Span the full row — for values too long to share one ("47.59, -122.31"). */
  wide?: boolean;
}

export interface FlightCardProps {
  /** Header line ("SWA4957, WN4957, B738"). */
  title: string;
  /** Airline brand tick next to the title. Tailwind bg-* class. */
  accentClassName?: string;
  headerAction?: ReactNode;
  image?: { src: string; alt: string };
  /** Caption rendered above the progress arc ("Southwest Airlines"). */
  airline?: string;
  origin?: FlightCardEndpoint;
  destination?: FlightCardEndpoint;
  progress?: FlightCardProgress;
  infoTitle?: string;
  info?: FlightCardInfoItem[];
  footer?: ReactNode;
  className?: string;
}

const numberFormat = new Intl.NumberFormat("en-US");

/** Formats a km distance ("1,151 km"). Convenience for callers. */
export function formatKm(km: number): string {
  return `${numberFormat.format(Math.round(km))} km`;
}

/**
 * Flight detail card in the Contrail artifact style: stacked panels over a
 * near-black canvas, mono microcopy, tabular numerals. Every section is
 * optional — with only `title` + `info` it degrades to a compact data card
 * (how Live Poll rows render, where no schedule or route is known).
 *
 * Server-safe: no state, no handlers. Interactivity comes in through the
 * `headerAction` / `footer` slots.
 */
export function FlightCard({
  title,
  accentClassName = "bg-amber-400",
  headerAction,
  image,
  airline,
  origin,
  destination,
  progress,
  infoTitle,
  info,
  footer,
  className,
}: FlightCardProps) {
  const hasRoute = Boolean(origin && destination);
  return (
    <section
      className={cn(
        "flex w-full max-w-sm flex-col gap-1.5 text-card-foreground",
        className,
      )}
    >
      <Panel className="flex items-center gap-2.5 px-3.5 py-2.5">
        <span
          aria-hidden
          className={cn("h-4 w-1 shrink-0 rounded-full", accentClassName)}
        />
        <h2 className="min-w-0 flex-1 truncate font-mono text-sm font-medium tracking-wide">
          {title}
        </h2>
        {headerAction}
      </Panel>

      {image ? (
        <Panel className="relative aspect-video overflow-hidden">
          <ImageFallback />
          {/* Plain <img>: this component must stay portable to the Artifact renderer, outside Next. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={image.src}
            alt={image.alt}
            className="absolute inset-0 size-full object-cover"
          />
        </Panel>
      ) : null}

      {hasRoute ? (
        <div className="relative grid grid-cols-2 gap-1.5">
          <EndpointPanel endpoint={origin!} />
          <EndpointPanel endpoint={destination!} align="right" />
          <span
            aria-hidden
            className="absolute top-1/2 left-1/2 flex size-9 -translate-1/2 items-center justify-center rounded-full border border-border bg-background"
          >
            <Plane className="size-4 rotate-45 fill-current" />
          </span>
        </div>
      ) : null}

      {hasRoute && (origin!.times?.length || destination!.times?.length) ? (
        <TimeRows origin={origin!} destination={destination!} />
      ) : null}

      {airline || progress ? (
        <Panel className="px-4 pt-3 pb-4">
          {airline ? (
            <p className="pb-1 text-center font-mono text-xs tracking-wide text-muted-foreground">
              {airline}
            </p>
          ) : null}
          {progress ? <ProgressArc progress={progress} title={title} /> : null}
        </Panel>
      ) : null}

      {info?.length ? (
        <Panel className="flex flex-col gap-1.5 p-1.5">
          {infoTitle ? (
            <div className="flex items-center gap-2.5 px-2 pt-1.5">
              <span
                aria-hidden
                className={cn("h-3.5 w-1 shrink-0 rounded-full", accentClassName)}
              />
              <h3 className="text-[13px] font-medium">{infoTitle}</h3>
            </div>
          ) : null}
          <dl className="grid grid-cols-2 gap-1.5">
            {info.map((item, i) => (
              <div
                key={i}
                className={cn(
                  "flex min-h-9 items-center justify-between gap-1.5 rounded-lg bg-secondary/60 px-2.5 py-1.5",
                  item.wide && "col-span-2",
                )}
              >
                {item.label ? (
                  // The value always wins the space fight: the label truncates.
                  <dt className="min-w-0 truncate font-mono text-[10px] tracking-[0.08em] text-muted-foreground uppercase">
                    {item.label}
                  </dt>
                ) : null}
                <dd className="shrink-0 text-right text-[13px] font-medium whitespace-nowrap tabular-nums">
                  {item.value}
                </dd>
              </div>
            ))}
          </dl>
        </Panel>
      ) : null}

      {footer}
    </section>
  );
}

function Panel({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return <div className={cn("rounded-xl bg-card", className)}>{children}</div>;
}

/** Atmosphere behind the photo: shows through while loading or on a broken src. */
function ImageFallback() {
  return (
    <div
      aria-hidden
      className="absolute inset-0 flex items-center justify-center bg-linear-to-b from-secondary via-card to-background"
    >
      <Plane className="size-16 rotate-45 text-muted-foreground/20" />
    </div>
  );
}

function EndpointPanel({
  endpoint,
  align = "left",
}: {
  endpoint: FlightCardEndpoint;
  align?: "left" | "right";
}) {
  const right = align === "right";
  return (
    <Panel
      className={cn(
        "flex flex-col gap-0.5 px-4 py-3.5",
        right ? "items-end text-right" : "items-start",
      )}
    >
      <p className="text-4xl font-semibold tracking-tight">{endpoint.code}</p>
      {endpoint.city ? (
        <p className="text-sm text-muted-foreground">{endpoint.city}</p>
      ) : null}
      {endpoint.timezoneLabel ? (
        <p className="font-mono text-[10px] tracking-wide text-muted-foreground/70">
          {endpoint.timezoneLabel}
        </p>
      ) : null}
    </Panel>
  );
}

/** Paired time rows: origin's i-th reading beside destination's i-th reading. */
function TimeRows({
  origin,
  destination,
}: {
  origin: FlightCardEndpoint;
  destination: FlightCardEndpoint;
}) {
  const rows = Math.max(origin.times?.length ?? 0, destination.times?.length ?? 0);
  return (
    <div className="flex flex-col gap-1.5">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="grid grid-cols-2 gap-1.5">
          <TimeCell time={origin.times?.[i]} />
          <TimeCell time={destination.times?.[i]} />
        </div>
      ))}
    </div>
  );
}

function TimeCell({ time }: { time?: FlightCardTime }) {
  return (
    <Panel className="flex items-center justify-between gap-1.5 px-2.5 py-2.5">
      {time ? (
        <>
          <span className="flex min-w-0 items-center gap-2">
            <span aria-hidden className="h-3.5 w-1 shrink-0 rounded-full bg-muted-foreground/30" />
            <span className="truncate text-[11px] text-muted-foreground">{time.label}</span>
          </span>
          <span className="shrink-0 text-[11px] font-semibold whitespace-nowrap tabular-nums">
            {time.value}
          </span>
        </>
      ) : (
        <span aria-hidden className="text-xs text-muted-foreground/40">
          —
        </span>
      )}
    </Panel>
  );
}

/* --- Progress arc -------------------------------------------------------- */

const ARC = {
  width: 320,
  height: 96,
  start: { x: 16, y: 78 },
  control: { x: 160, y: -4 },
  end: { x: 304, y: 78 },
};

function lerp(a: { x: number; y: number }, b: { x: number; y: number }, t: number) {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/** Lucide `plane` glyph, inlined so it can sit inside the arc's SVG. */
const PLANE_GLYPH =
  "M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z";

/**
 * The flown part of the quadratic arc glows solid; the remainder is dashed.
 * Both halves come from a De Casteljau split at `t`, so the seam is exact and
 * the aircraft marker sits on the true curve, rotated to its tangent.
 */
function ProgressArc({
  progress,
  title,
}: {
  progress: FlightCardProgress;
  title: string;
}) {
  const t = Math.min(1, Math.max(0, progress.value));
  const { start, control, end } = ARC;
  const m0 = lerp(start, control, t);
  const m1 = lerp(control, end, t);
  const at = lerp(m0, m1, t);
  const angle = (Math.atan2(m1.y - m0.y, m1.x - m0.x) * 180) / Math.PI;
  const flown = `M ${start.x} ${start.y} Q ${m0.x} ${m0.y} ${at.x} ${at.y}`;
  const remaining = `M ${at.x} ${at.y} Q ${m1.x} ${m1.y} ${end.x} ${end.y}`;
  // RSC-safe unique ids (no useId in server components): derived from content.
  const uid = `fc-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Math.round(t * 100)}`;
  const hasFooter =
    progress.flownLabel ||
    progress.flownDetail ||
    progress.remainingLabel ||
    progress.remainingDetail;
  return (
    <figure className="flex flex-col gap-1">
      <svg
        viewBox={`0 0 ${ARC.width} ${ARC.height}`}
        className="w-full"
        role="img"
        aria-label={`Flight progress ${Math.round(t * 100)}%`}
      >
        <defs>
          <linearGradient id={`${uid}-stroke`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="var(--primary)" stopOpacity="0.1" />
            <stop offset="1" stopColor="var(--primary)" />
          </linearGradient>
          <filter id={`${uid}-glow`} x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="3.5" />
          </filter>
        </defs>
        <path
          d={remaining}
          fill="none"
          stroke="var(--muted-foreground)"
          strokeOpacity="0.35"
          strokeWidth="1.5"
          strokeDasharray="1.5 5"
          strokeLinecap="round"
        />
        {t > 0 ? (
          <>
            <path
              d={flown}
              fill="none"
              stroke="var(--primary)"
              strokeOpacity="0.45"
              strokeWidth="4"
              filter={`url(#${uid}-glow)`}
            />
            <path
              d={flown}
              fill="none"
              stroke={`url(#${uid}-stroke)`}
              strokeWidth="2.5"
              strokeLinecap="round"
            />
          </>
        ) : null}
        <g transform={`translate(${at.x} ${at.y}) rotate(${angle})`}>
          <circle r="10" fill="var(--primary)" />
          {/* Glyph points 45° up-right by default; +45 aligns it to the tangent. */}
          <g transform="rotate(45) translate(-8 -8) scale(0.666)">
            <path d={PLANE_GLYPH} fill="var(--primary-foreground)" />
          </g>
        </g>
      </svg>
      {hasFooter ? (
        <figcaption className="flex items-baseline justify-between text-[13px]">
          <span className="flex items-baseline gap-1.5">
            {progress.flownLabel ? (
              <span className="font-semibold tabular-nums">{progress.flownLabel}</span>
            ) : null}
            {progress.flownDetail ? (
              <span className="font-mono text-[11px] text-muted-foreground">
                {progress.flownDetail}
              </span>
            ) : null}
          </span>
          <span className="flex items-baseline gap-1.5">
            {progress.remainingLabel ? (
              <span className="font-semibold tabular-nums">
                {progress.remainingLabel}
              </span>
            ) : null}
            {progress.remainingDetail ? (
              <span className="font-mono text-[11px] text-muted-foreground">
                {progress.remainingDetail}
              </span>
            ) : null}
          </span>
        </figcaption>
      ) : null}
    </figure>
  );
}
