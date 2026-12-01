"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { ArrowDown, ArrowUp, ChartLine } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ExerciseSession } from "@/lib/progress/derive";
import { useUnit } from "@/components/preferences/preferences-provider";
import { toDisplayWeight } from "@/lib/units";
import { cn } from "@/lib/utils";
import { Card, CardTitle } from "./parts";
import type { ChartPoint, Metric } from "./exercise-chart-plot";

/** Графік (Recharts) — окремим чанком після гідратації; висота контейнера задана — без стрибків. */
const ExerciseChartPlot = dynamic(() => import("./exercise-chart-plot"), { ssr: false });

const METRICS: Metric[] = ["weight", "e1rm"];

/**
 * Графік вправи: робоча вага або оцінка 1ПМ по тренуваннях.
 * Стрілки над точками — зміна робочої ваги (збільшення / deload).
 */
export function ExerciseChart({
  title,
  sessions,
}: {
  title: string;
  /** Тренування вибраного періоду, від старих до нових. */
  sessions: ExerciseSession[];
}) {
  const unit = useUnit();
  const t = useTranslations("progress.chart");
  const [metric, setMetric] = useState<Metric>("weight");

  const points: ChartPoint[] = sessions.map((s) => ({
    t: s.t,
    value: toDisplayWeight(metric === "weight" ? s.workingWeight : s.e1rm, unit),
    change: s.change,
    bestWeight: toDisplayWeight(s.bestSet.weight, unit),
    bestReps: s.bestSet.reps,
  }));

  return (
    <Card className="flex flex-col md:p-6">
      <header className="flex items-center justify-between gap-3">
        <CardTitle className="truncate">{title}</CardTitle>
        <div
          role="radiogroup"
          aria-label={t("metric")}
          className="flex shrink-0 rounded-full border border-foreground/10 bg-foreground/[0.03] p-0.5"
        >
          {METRICS.map((m) => {
            const active = m === metric;
            return (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setMetric(m)}
                className={cn(
                  "h-7 rounded-full px-3 text-xs font-bold transition-colors focus-visible:ring-3 focus-visible:ring-primary/40 focus-visible:outline-none",
                  active
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t(`metrics.${m}`)}
              </button>
            );
          })}
        </div>
      </header>

      <div className="mt-3 h-[210px] md:h-[260px]">
        {points.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-foreground/10 px-6 text-center">
            <span className="flex size-11 items-center justify-center rounded-xl bg-primary/12 text-accent-text">
              <ChartLine className="size-5" aria-hidden />
            </span>
            <p className="mt-3 max-w-[260px] text-sm text-muted-foreground">
              {t("empty")}
            </p>
          </div>
        ) : (
          <ExerciseChartPlot points={points} metric={metric} />
        )}
      </div>

      {points.length > 0 && (
        <p className="mt-3 flex items-center justify-center gap-5 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <ArrowUp className="size-3.5 text-accent-text" strokeWidth={2.5} aria-hidden />
            {t("increased")}
          </span>
          <span className="inline-flex items-center gap-1">
            <ArrowDown className="size-3.5 text-orange-400" strokeWidth={2.5} aria-hidden />
            {t("deload")}
          </span>
        </p>
      )}
    </Card>
  );
}
