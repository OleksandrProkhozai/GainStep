"use client";

import dynamic from "next/dynamic";
import { percentChange, type WeekVolume } from "@/lib/progress/derive";
import { useTranslations } from "next-intl";
import { formatVolume, kgToUnit } from "@/lib/units";
import { useUnit } from "@/components/preferences/preferences-provider";
import { Card, CardTitle, Delta, useProgressFormat } from "./parts";

import type { BarPoint } from "./weekly-volume-plot";

/** Графік (Recharts) — окремим чанком після гідратації; висота контейнера задана — без стрибків. */
const WeeklyVolumePlot = dynamic(() => import("./weekly-volume-plot"), { ssr: false });

/** Тоннаж за останні тижні; поточний тиждень — яскравим стовпчиком. */
export function WeeklyVolumeCard({ weeks }: { weeks: WeekVolume[] }) {
  const unit = useUnit();
  const t = useTranslations("progress.volume");
  const pf = useProgressFormat();
  const current = weeks.at(-1)?.volumeKg ?? 0;
  const previous = weeks.at(-2)?.volumeKg ?? 0;
  const change = percentChange(current, previous);
  const total = formatVolume(current, unit, pf.locale);
  const data: BarPoint[] = weeks.map((w) => ({
    label: pf.dayKey(w.week),
    value: Math.round(kgToUnit(w.volumeKg, unit)),
    volumeKg: w.volumeKg,
  }));
  const empty = weeks.every((w) => w.volumeKg === 0);

  return (
    <Card className="flex flex-col">
      <CardTitle>{t("title")}</CardTitle>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <p className="font-heading text-2xl font-extrabold tracking-tight md:text-[28px]">
          {/* Без тренувань цього тижня — "—", а не "0 кг". */}
          {current > 0 ? (
            <>
              {total.value}
              <span className="ml-1 text-sm font-semibold text-muted-foreground">{total.unit}</span>
            </>
          ) : (
            "—"
          )}
        </p>
        {change !== null && (
          <span className="inline-flex items-baseline gap-1.5">
            <Delta value={change} text={`${pf.signed(change)}%`} />
            <span className="hidden text-xs text-muted-foreground sm:inline">{t("vsLastWeek")}</span>
          </span>
        )}
      </div>

      <div className="mt-3 min-h-[130px] flex-1">
        {empty ? (
          <p className="flex h-full items-center justify-center rounded-xl border border-dashed border-foreground/10 px-4 text-center text-sm text-muted-foreground">
            {t("empty", { weeks: weeks.length })}
          </p>
        ) : (
          <WeeklyVolumePlot data={data} />
        )}
      </div>
    </Card>
  );
}
