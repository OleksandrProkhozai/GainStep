"use client";

import { useTranslations } from "next-intl";
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, type TooltipContentProps } from "recharts";
import { useChartColors } from "@/components/charts/use-chart-colors";
import { useUnit } from "@/components/preferences/preferences-provider";
import type { WeightUnit } from "@/lib/units";
import { useProgressFormat } from "./parts";

export type BarPoint = { label: string; value: number; volumeKg: number };

/** Стовпчики тоннажу по тижнях (Recharts) — окремим чанком (next/dynamic у WeeklyVolumeCard). */
export default function WeeklyVolumePlot({ data }: { data: BarPoint[] }) {
  const unit = useUnit();
  const t = useTranslations("progress.volume");
  const colors = useChartColors();
  return (
    <ResponsiveContainer width="100%" height="100%" minHeight={130}>
  <BarChart data={data} margin={{ top: 4, right: 0, bottom: 0, left: 0 }} accessibilityLayer>
    <XAxis
      dataKey="label"
      tick={{ fill: colors.tick, fontSize: 10 }}
      tickLine={false}
      axisLine={false}
      tickMargin={8}
      interval={0}
    />
    <Tooltip
      cursor={{ fill: colors.grid }}
      content={(props) => <VolumeTooltip {...props} unit={unit} />}
    />
    <Bar dataKey="value" name={t("series")} radius={[5, 5, 2, 2]} maxBarSize={36} isAnimationActive={false}>
      {data.map((d, i) => (
        <Cell key={d.label} fill={colors.fill} fillOpacity={i === data.length - 1 ? 1 : 0.55} />
      ))}
    </Bar>
  </BarChart>
</ResponsiveContainer>
  );
}

function VolumeTooltip({ active, payload, unit }: TooltipContentProps & { unit: WeightUnit }) {
  const t = useTranslations("progress.volume");
  const pf = useProgressFormat();
  const point = payload?.[0]?.payload as BarPoint | undefined;
  if (!active || !point) return null;
  return (
    <div className="rounded-xl border border-foreground/10 bg-popover/95 px-3 py-2 shadow-xl shadow-black/40 backdrop-blur">
      <p className="text-[11px] text-muted-foreground">{t("weekOf", { date: point.label })}</p>
      <p className="mt-0.5 font-heading text-base font-bold text-foreground">
        {pf.number(point.value)} {pf.unit(unit)}
      </p>
    </div>
  );
}

