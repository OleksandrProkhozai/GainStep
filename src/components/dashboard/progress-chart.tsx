"use client";

import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { ChartLine, Play } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useUnit } from "@/components/preferences/preferences-provider";
import { cn } from "@/lib/utils";
import { toDisplayWeight, unitLabel } from "@/lib/units";
import type { DisplayPoint } from "./progress-chart-plot";

/**
 * Сам графік (Recharts, ~100 КБ) — окремим чанком після гідратації: на
 * сервері ResponsiveContainer однаково нічого не малює (не знає розміру),
 * а висота контейнера задана — макет не стрибає.
 */
const ProgressChartPlot = dynamic(() => import("./progress-chart-plot"), { ssr: false });

export type ChartPoint = {
  /** Час тренування, мс від епохи. */
  t: number;
  /** Оцінка 1ПМ, кг (як у базі). */
  valueKg: number;
};


const RANGES = [
  { key: "1M", days: 30 },
  { key: "3M", days: 91 },
  { key: "1Y", days: 366 },
] as const;
type RangeKey = (typeof RANGES)[number]["key"];

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Картка "Your progress": оцінка 1ПМ вправи за тренуваннями.
 * `now` приходить із сервера, щоб фільтр діапазону був детермінованим.
 */
export function ProgressChart({
  exerciseName,
  points,
  now,
}: {
  exerciseName: string | null;
  points: ChartPoint[];
  now: number;
}) {
  const unit = useUnit();
  const locale = useLocale();
  const t = useTranslations("dashboard.chart");
  const [range, setRange] = useState<RangeKey>("1M");

  const visible = useMemo<DisplayPoint[]>(() => {
    const days = RANGES.find((r) => r.key === range)!.days;
    const from = now - days * DAY_MS;
    return points
      .filter((p) => p.t >= from)
      .map((p) => ({ t: p.t, value: toDisplayWeight(p.valueKg, unit) }));
  }, [points, range, now, unit]);

  const hasAnyData = points.length > 0;

  return (
    <section className="rounded-2xl border border-foreground/10 bg-card p-4 md:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-heading text-lg font-bold">{t("title")}</h2>
          {hasAnyData && (
            <p className="mt-0.5 truncate text-sm text-muted-foreground">
              <span className="font-medium text-foreground/90">{exerciseName}</span>
              {" · "}{t("subtitle", { unit: unitLabel(unit, locale) })}
            </p>
          )}
        </div>
        {hasAnyData && (
          <div
            role="radiogroup"
            aria-label={t("range")}
            className="flex gap-1.5"
          >
            {RANGES.map((r) => {
              const active = r.key === range;
              return (
                <button
                  key={r.key}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setRange(r.key)}
                  className={cn(
                    "h-8 min-w-11 rounded-full px-3 text-xs font-bold transition-colors focus-visible:ring-3 focus-visible:ring-primary/40 focus-visible:outline-none",
                    active
                      ? "bg-primary text-primary-foreground"
                      : "border border-foreground/10 text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
                  )}
                >
                  {t(`ranges.${r.key}`)}
                </button>
              );
            })}
          </div>
        )}
      </header>

      <div className="mt-4 h-[220px] md:h-[260px]">
        {!hasAnyData ? (
          <ChartEmpty text={t("empty")} action={{ href: "/workouts", label: t("emptyCta") }} />
        ) : visible.length === 0 ? (
          <ChartEmpty text={t("emptyPeriod")} />
        ) : (
          <ProgressChartPlot points={visible} />
        )}
      </div>
      {/* Одна точка — лінії ще немає: пояснюємо, коли вона з'явиться. */}
      {visible.length === 1 && <p className="mt-2 text-center text-xs text-muted-foreground">{t("onePoint")}</p>}
    </section>
  );
}


function ChartEmpty({ text, action }: { text: string; action?: { href: string; label: string } }) {
  return (
    <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-foreground/10 px-6 text-center">
      <span className="flex size-11 items-center justify-center rounded-xl bg-primary/12 text-accent-text">
        <ChartLine className="size-5" aria-hidden />
      </span>
      <p className="mt-3 max-w-[260px] text-sm text-muted-foreground">{text}</p>
      {action && (
        <Link
          href={action.href}
          className="mt-4 inline-flex h-11 items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-bold text-primary-foreground transition hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-primary/40 focus-visible:outline-none active:scale-[0.98]"
        >
          <Play className="size-4 fill-current" aria-hidden />
          {action.label}
        </Link>
      )}
    </div>
  );
}
