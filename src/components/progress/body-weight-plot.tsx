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
import { useChartColors } from "@/components/charts/use-chart-colors";
import { useDateFns } from "@/components/i18n/use-format";
import { useUnit } from "@/components/preferences/preferences-provider";
import type { WeightUnit } from "@/lib/units";
import { useProgressFormat } from "./parts";

export type Point = { t: number; value: number };

/** Графік ваги тіла (Recharts) — вантажиться окремим чанком (next/dynamic у BodyWeightCard). */
export default function BodyWeightPlot({ points, domain }: { points: Point[]; domain: [number, number] }) {
  const unit = useUnit();
  const t = useTranslations("progress.bodyWeight");
  const fmtDate = useDateFns();
  const colors = useChartColors();
  const gradientId = useId();
  return (
    <ResponsiveContainer width="100%" height="100%" minHeight={150}>
      <AreaChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} accessibilityLayer>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={colors.fill} stopOpacity={0.24} />
            <stop offset="100%" stopColor={colors.fill} stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke={colors.grid} vertical={false} />
        <XAxis
          dataKey="t"
          type="number"
          scale="time"
          domain={["dataMin", "dataMax"]}
          tickFormatter={(time: number) => fmtDate(time, "short")}
          tick={{ fill: colors.tick, fontSize: 10 }}
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          minTickGap={24}
          padding={{ left: 10, right: 10 }}
        />
        <YAxis
          dataKey="value"
          domain={domain}
          allowDecimals={false}
          tick={{ fill: colors.tick, fontSize: 10 }}
          tickLine={false}
          axisLine={false}
          width={30}
          tickCount={3}
        />
        <Tooltip
          cursor={{ stroke: colors.cursor, strokeWidth: 1 }}
          content={(props) => <WeightTooltip {...props} unit={unit} />}
        />
        <Area
          type="monotone"
          dataKey="value"
          name={t("title")}
          stroke={colors.line}
          strokeWidth={2}
          fill={`url(#${gradientId})`}
          dot={{ r: 3, fill: colors.line, stroke: colors.surface, strokeWidth: 1.5 }}
          activeDot={{ r: 5, fill: colors.line, stroke: colors.surface, strokeWidth: 2 }}
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

function WeightTooltip({ active, payload, unit }: TooltipContentProps & { unit: WeightUnit }) {
  const pf = useProgressFormat();
  const fmtDate = useDateFns();
  const point = payload?.[0]?.payload as Point | undefined;
  if (!active || !point) return null;
  return (
    <div className="rounded-xl border border-foreground/10 bg-popover/95 px-3 py-2 shadow-xl shadow-black/40 backdrop-blur">
      <p className="text-[11px] text-muted-foreground">{fmtDate(point.t, "weekday")}</p>
      <p className="mt-0.5 font-heading text-base font-bold text-foreground">
        {pf.number(point.value)} {pf.unit(unit)}
      </p>
    </div>
  );
}

