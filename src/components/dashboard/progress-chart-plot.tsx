"use client";

import { useId } from "react";
import { useLocale, useTranslations } from "next-intl";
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
import { useUnit } from "@/components/preferences/preferences-provider";
import { dateFormat } from "@/lib/dates";
import { formatNumber, unitLabel, type WeightUnit } from "@/lib/units";

/** Точка графіка в одиницях користувача. */
export type DisplayPoint = { t: number; value: number };

const SHORT_DATE = { day: "numeric", month: "short" } as const;
const LONG_DATE = { weekday: "short", day: "numeric", month: "short", year: "numeric" } as const;

/** Графік "Ваш прогрес" (Recharts) — вантажиться окремим чанком (next/dynamic у ProgressChart). */
export default function ProgressChartPlot({ points }: { points: DisplayPoint[] }) {
  const unit = useUnit();
  const locale = useLocale();
  const t = useTranslations("dashboard.chart");
  const colors = useChartColors();
  const shortDate = dateFormat(locale, SHORT_DATE);
  const gradientId = useId();
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart
        data={points}
        margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
        accessibilityLayer
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={colors.fill} stopOpacity={0.28} />
            <stop offset="100%" stopColor={colors.fill} stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid
          stroke={colors.grid}
          strokeDasharray="0"
          vertical={false}
        />
        <XAxis
          dataKey="t"
          type="number"
          scale="time"
          domain={["dataMin", "dataMax"]}
          tickFormatter={(t: number) => shortDate.format(t)}
          tick={{ fill: colors.tick, fontSize: 11 }}
          tickLine={false}
          axisLine={false}
          tickMargin={10}
          minTickGap={24}
          padding={{ left: 12, right: 12 }}
        />
        <YAxis
          dataKey="value"
          domain={[
            (min: number) => Math.max(0, Math.floor((min - 5) / 5) * 5),
            (max: number) => Math.ceil((max + 5) / 5) * 5,
          ]}
          allowDecimals={false}
          tick={{ fill: colors.tick, fontSize: 11 }}
          tickLine={false}
          axisLine={false}
          width={36}
          tickCount={4}
        />
        <Tooltip
          cursor={{ stroke: colors.cursor, strokeWidth: 1 }}
          content={(props) => <ChartTooltip {...props} unit={unit} />}
        />
        <Area
          type="monotone"
          dataKey="value"
          name={t("e1rm")}
          stroke={colors.line}
          strokeWidth={2}
          fill={`url(#${gradientId})`}
          dot={{ r: 4, fill: colors.surface, stroke: colors.line, strokeWidth: 2 }}
          activeDot={{ r: 6, fill: colors.line, stroke: colors.surface, strokeWidth: 2 }}
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

function ChartTooltip({
  active,
  payload,
  unit,
}: TooltipContentProps & { unit: WeightUnit }) {
  const t = useTranslations("dashboard.chart");
  const locale = useLocale();
  const point = payload?.[0]?.payload as DisplayPoint | undefined;
  if (!active || !point) return null;
  return (
    <div className="rounded-xl border border-foreground/10 bg-popover/95 px-3 py-2 shadow-xl shadow-black/40 backdrop-blur">
      <p className="text-[11px] text-muted-foreground">
        {dateFormat(locale, LONG_DATE).format(point.t)}
      </p>
      <p className="mt-0.5 font-heading text-base font-bold text-foreground">
        {formatNumber(point.value, locale)} {unitLabel(unit, locale)}
      </p>
      <p className="text-[11px] text-muted-foreground">{t("e1rm")}</p>
    </div>
  );
}
