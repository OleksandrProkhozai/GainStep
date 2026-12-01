"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from "recharts";
import type { WeightChange } from "@/lib/progress/derive";
import { useChartColors, type ChartColors } from "@/components/charts/use-chart-colors";
import { useUnit } from "@/components/preferences/preferences-provider";
import type { WeightUnit } from "@/lib/units";
import { cn } from "@/lib/utils";
import { useProgressFormat } from "./parts";

export type Metric = "weight" | "e1rm";

export type ChartPoint = {
  t: number;
  value: number;
  change: WeightChange | null;
  bestWeight: number;
  bestReps: number;
};

/** Графік вправи (Recharts) — вантажиться окремим чанком (next/dynamic у ExerciseChart). */
export default function ExerciseChartPlot({ points, metric }: { points: ChartPoint[]; metric: Metric }) {
  const unit = useUnit();
  const t = useTranslations("progress.chart");
  const pf = useProgressFormat();
  const colors = useChartColors();
  const axisTick = { fill: colors.tick, fontSize: 11 };
  const gradientId = useId();
  const step = unit === "kg" ? 5 : 10;
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={points} margin={{ top: 26, right: 10, bottom: 0, left: 0 }} accessibilityLayer>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={colors.fill} stopOpacity={0.26} />
            <stop offset="100%" stopColor={colors.fill} stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke={colors.grid} vertical />
        <XAxis
          dataKey="t"
          type="number"
          scale="time"
          domain={["dataMin", "dataMax"]}
          tickFormatter={(time: number) => pf.shortDate(time)}
          tick={axisTick}
          tickLine={false}
          axisLine={false}
          tickMargin={10}
          minTickGap={28}
          padding={{ left: 14, right: 14 }}
        />
        <YAxis
          dataKey="value"
          domain={[
            (min: number) => Math.max(0, Math.floor((min - step / 2) / step) * step),
            (max: number) => Math.ceil((max + step / 2) / step) * step,
          ]}
          allowDecimals={false}
          tick={axisTick}
          tickLine={false}
          axisLine={false}
          width={36}
          tickCount={4}
        />
        <Tooltip
          cursor={{ stroke: colors.cursor, strokeWidth: 1 }}
          content={(props) => (
            <ChartTooltip
              {...props}
              unit={unit}
              label={metric === "weight" ? t("workingWeight") : t("e1rm")}
            />
          )}
        />
        <Area
          type="monotone"
          dataKey="value"
          name={metric === "weight" ? t("workingWeight") : t("e1rm")}
          stroke={colors.line}
          strokeWidth={2.5}
          fill={`url(#${gradientId})`}
          dot={(props: DotProps) => <SessionDot key={props.index} {...props} colors={colors} />}
          activeDot={{ r: 6, fill: colors.line, stroke: colors.surface, strokeWidth: 2 }}
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

type DotProps = { cx?: number; cy?: number; index?: number; payload?: ChartPoint };

/** Точка тренування; над нею — стрілка, якщо робоча вага змінилась. */
function SessionDot({ cx, cy, payload, colors }: DotProps & { colors: ChartColors }) {
  if (cx == null || cy == null || !payload) return <g />;
  const color = payload.change === "deload" ? colors.orange : colors.line;
  const top = cy - 22;
  const bottom = cy - 11;
  return (
    <g>
      <circle cx={cx} cy={cy} r={4} fill={payload.change === "deload" ? colors.orange : colors.surface} stroke={color} strokeWidth={2} />
      {payload.change && (
        <path
          d={
            payload.change === "increase"
              ? `M${cx} ${bottom}V${top}M${cx - 3.5} ${top + 3.5}L${cx} ${top}L${cx + 3.5} ${top + 3.5}`
              : `M${cx} ${top}V${bottom}M${cx - 3.5} ${bottom - 3.5}L${cx} ${bottom}L${cx + 3.5} ${bottom - 3.5}`
          }
          fill="none"
          stroke={color}
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </g>
  );
}

function ChartTooltip({
  active,
  payload,
  unit,
  label,
}: TooltipContentProps & { unit: WeightUnit; label: string }) {
  const t = useTranslations("progress.chart");
  const pf = useProgressFormat();
  const point = payload?.[0]?.payload as ChartPoint | undefined;
  if (!active || !point) return null;
  return (
    <div className="rounded-xl border border-foreground/10 bg-popover/95 px-3 py-2 shadow-xl shadow-black/40 backdrop-blur">
      <p className="text-[11px] text-muted-foreground">{pf.longDate(point.t)}</p>
      <p className="mt-0.5 font-heading text-base font-bold text-foreground">
        {pf.number(point.value)} {pf.unit(unit)}
      </p>
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className="mt-1 text-[11px] text-foreground/80">
        {t("bestSet", { weight: `${pf.number(point.bestWeight)} ${pf.unit(unit)}`, reps: point.bestReps })}
      </p>
      {point.change && (
        <p className={cn("text-[11px] font-semibold", point.change === "increase" ? "text-accent-text" : "text-orange-400")}>
          {point.change === "increase" ? t("increased") : t("deload")}
        </p>
      )}
    </div>
  );
}
