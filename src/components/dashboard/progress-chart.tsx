"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { ChartLine, Play } from "lucide-react";
import { useTranslations } from "next-intl";
import { ExerciseThumb } from "@/components/exercises/exercise-thumb";
import { useWeightFormat } from "@/components/i18n/use-format";
import type { ProgressExercise } from "@/lib/dashboard/queries";
import {
  defaultProgressMetric,
  metricPoints,
  PROGRESS_METRICS,
  PROGRESS_PERIODS,
  topExercises,
  type ProgressMetric,
  type ProgressPeriod,
  type TopExercise,
} from "@/lib/dashboard/progress-card";
import { percentChange } from "@/lib/progress/derive";
import type { SuggestionAction } from "@/lib/progression";
import { toDisplayWeight, type WeightFormat } from "@/lib/units";
import { cn } from "@/lib/utils";
import type { DisplayPoint } from "./progress-chart-plot";

/**
 * Сам графік (Recharts, ~100 КБ) — окремим чанком після гідратації: на
 * сервері ResponsiveContainer однаково нічого не малює (не знає розміру),
 * а висота контейнера задана — макет не стрибає.
 */
const ProgressChartPlot = dynamic(() => import("./progress-chart-plot"), { ssr: false });

/** Вибір періоду, вправи й показника між візитами (ламається тихо: приватний режим тощо). */
const STORAGE_KEY = "gainstep:dashboard-progress";

/** metric — лише якщо користувач сам перемкнув показник (інакше — за ціллю). */
type Saved = { period: ProgressPeriod; exerciseId: string | null; metric?: ProgressMetric };

function readSaved(): Saved | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Saved>;
    if (!PROGRESS_PERIODS.includes(parsed.period as ProgressPeriod)) return null;
    return {
      period: parsed.period as ProgressPeriod,
      exerciseId: typeof parsed.exerciseId === "string" ? parsed.exerciseId : null,
      ...(PROGRESS_METRICS.includes(parsed.metric as ProgressMetric) && { metric: parsed.metric as ProgressMetric }),
    };
  } catch {
    return null;
  }
}

function writeSaved(value: Saved) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Сховище недоступне — вибір просто не запам'ятається.
  }
}

/** Колір зміни: зростання — лайм, падіння — помаранчевий, без змін — сірий. */
function changeTone(value: number) {
  return value > 0 ? "text-accent-text" : value < 0 ? "text-orange-400" : "text-muted-foreground";
}

const ACTION_TONE: Record<SuggestionAction, string> = {
  increase: "text-accent-text",
  same: "text-foreground",
  deload: "text-orange-400",
  none: "text-foreground",
};

/** Зміна показника в одиницях користувача — різниця точок графіка (як їх видно). */
function displayChange(ex: TopExercise, metric: ProgressMetric, unit: WeightFormat["unit"]) {
  const points = metricPoints(ex, metric);
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last || points.length < 2) return null;
  return toDisplayWeight(last.value, unit) - toDisplayWeight(first.value, unit);
}

/** Зміна показника за період, % (для тоннажу — від першого тренування періоду). */
function metricPercent(ex: TopExercise, metric: ProgressMetric): number | null {
  if (metric === "e1rm") return ex.change?.percent ?? null;
  const points = metricPoints(ex, metric);
  if (points.length < 2) return null;
  return percentChange(points.at(-1)!.value, points[0].value);
}

/** "+4,5 кг" / "−2,5 кг" / "0 кг". */
function signedWeight(value: number, fmt: WeightFormat) {
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${fmt.number(Math.abs(value))} ${fmt.unitLabel}`;
}

function signedPercent(value: number, fmt: WeightFormat) {
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${fmt.number(Math.abs(value))}%`;
}

/**
 * Картка "Ваш прогрес": великий графік (орієнтовний 1ПМ або тоннаж) і топ-3
 * вправ за період (найбільше тренувань з вагою). Тап по рядку топу
 * перемикає графік. Показник за замовчуванням — за ціллю (сила → 1ПМ,
 * маса → тоннаж); вибір користувача запам'ятовується і має пріоритет.
 * `now` приходить із сервера, щоб фільтр періоду був детермінованим.
 */
export function ProgressChart({
  exercises,
  now,
  goal = null,
}: {
  exercises: ProgressExercise[];
  now: number;
  /** Ціль користувача (profiles.goal) — показник за замовчуванням. */
  goal?: string | null;
}) {
  const fmt = useWeightFormat();
  const t = useTranslations("dashboard.chart");
  const [period, setPeriod] = useState<ProgressPeriod>("1M");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // null — користувач ще не перемикав: показник за ціллю.
  const [chosenMetric, setChosenMetric] = useState<ProgressMetric | null>(null);
  const metric = chosenMetric ?? defaultProgressMetric(goal);

  // Збережений вибір — після гідратації (на сервері localStorage немає).
  useEffect(() => {
    const saved = readSaved();
    if (!saved) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- одноразове відновлення з localStorage
    setPeriod(saved.period);
    setSelectedId(saved.exerciseId);
    if (saved.metric) setChosenMetric(saved.metric);
  }, []);

  const top = useMemo(() => topExercises(exercises, period, 3, now), [exercises, period, now]);
  // Збережена вправа випала з топу — повертаємось до №1.
  const active = top.find((e) => e.id === selectedId) ?? top[0] ?? null;
  const next = useMemo(() => new Map(exercises.map((e) => [e.id, e.next])), [exercises]);

  const points = useMemo<DisplayPoint[]>(
    () => (active ? metricPoints(active, metric).map((p) => ({ t: p.t, value: toDisplayWeight(p.value, fmt.unit) })) : []),
    [active, metric, fmt.unit],
  );

  // Показник зберігається, лише якщо його обрав користувач.
  const remember = (value: Omit<Saved, "metric">) =>
    writeSaved(chosenMetric ? { ...value, metric: chosenMetric } : value);
  const changePeriod = (value: ProgressPeriod) => {
    setPeriod(value);
    // Новий період — новий топ: вибір вправи скидається.
    setSelectedId(null);
    remember({ period: value, exerciseId: null });
  };
  const selectExercise = (id: string) => {
    setSelectedId(id);
    remember({ period, exerciseId: id });
  };
  const changeMetric = (value: ProgressMetric) => {
    setChosenMetric(value);
    writeSaved({ period, exerciseId: selectedId, metric: value });
  };

  const hasAnyData = exercises.length > 0;
  const change = active ? displayChange(active, metric, fmt.unit) : null;

  return (
    <section className="rounded-2xl border border-foreground/10 bg-card p-4 md:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-heading text-lg font-bold">{t("title")}</h2>
          {active && (
            <>
              <p className="mt-0.5 truncate text-sm text-muted-foreground">
                <span className="font-medium text-foreground/90">{active.name}</span>
                {" · "}
                {metric === "volume" ? t("volume") : t("e1rm")}
              </p>
              {change !== null && (
                <p className={cn("mt-0.5 text-sm font-semibold", changeTone(change))}>
                  {t(`change.${period}`, { value: signedWeight(change, fmt) })}
                </p>
              )}
            </>
          )}
        </div>
        {hasAnyData && (
          <div role="radiogroup" aria-label={t("range")} className="flex gap-1.5">
            {PROGRESS_PERIODS.map((key) => {
              const on = key === period;
              return (
                <button
                  key={key}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => changePeriod(key)}
                  className={cn(
                    "h-8 min-w-11 rounded-full px-3 text-xs font-bold transition-colors focus-visible:ring-3 focus-visible:ring-primary/40 focus-visible:outline-none",
                    on
                      ? "bg-primary text-primary-foreground"
                      : "border border-foreground/10 text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
                  )}
                >
                  {t(`ranges.${key}`)}
                </button>
              );
            })}
          </div>
        )}
      </header>

      {hasAnyData && (
        <div role="radiogroup" aria-label={t("metric")} className="mt-3 inline-flex gap-1 rounded-full bg-muted p-1">
          {PROGRESS_METRICS.map((key) => {
            const on = key === metric;
            return (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => changeMetric(key)}
                className={cn(
                  "h-8 min-w-14 rounded-full px-3 text-xs font-bold transition-colors focus-visible:ring-3 focus-visible:ring-primary/40 focus-visible:outline-none",
                  on ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t(`metrics.${key}`)}
              </button>
            );
          })}
        </div>
      )}

      {/* Висота фіксована для всіх станів — перемикання вправи не смикає картку. */}
      <div className="mt-4 h-55 md:h-65">
        {!hasAnyData ? (
          <ChartEmpty text={t("empty")} action={{ href: "/workouts", label: t("emptyCta") }} />
        ) : !active ? (
          <ChartEmpty text={t("emptyPeriod")} />
        ) : (
          <div key={`${active.id}-${period}-${metric}`} className="h-full animate-in duration-300 fade-in">
            {active.workouts === 1 ? (
              <SingleSession exercise={active} next={next.get(active.id) ?? null} fmt={fmt} />
            ) : (
              <ProgressChartPlot points={points} />
            )}
          </div>
        )}
      </div>

      {top.length > 0 && (
        <div className="mt-5">
          <h3 className="text-sm font-bold">{t("top")}</h3>
          <ul className="mt-2 space-y-1.5">
            {top.map((ex) => (
              <li key={ex.id}>
                <TopRow
                  exercise={ex}
                  metric={metric}
                  active={ex.id === active?.id}
                  fmt={fmt}
                  onSelect={() => selectExercise(ex.id)}
                />
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** Одне тренування за період: замість графіка з однією крапкою — найкращий підхід і план. */
function SingleSession({
  exercise,
  next,
  fmt,
}: {
  exercise: TopExercise;
  next: ProgressExercise["next"];
  fmt: WeightFormat;
}) {
  const t = useTranslations("dashboard.chart");
  const best = exercise.lastBestSet;
  return (
    <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-foreground/10 px-5 text-center">
      <p className="text-sm font-semibold text-foreground">
        {t("bestSet", { weight: fmt.weight(best.weight), reps: best.reps, e1rm: fmt.weight(best.e1rm) })}
      </p>
      {next && next.weight !== null && next.action !== "none" && (
        <p className="mt-2 text-sm text-muted-foreground">
          {t.rich("nextTime", {
            weight: fmt.weight(next.weight),
            // Вага — кольором дії (як у "Розумній прогресії").
            w: (chunks) => <span className={cn("font-bold", ACTION_TONE[next.action])}>{chunks}</span>,
          })}
        </p>
      )}
      <p className="mt-3 max-w-65 text-xs text-muted-foreground">{t("oneSession")}</p>
    </div>
  );
}

function TopRow({
  exercise,
  metric,
  active,
  fmt,
  onSelect,
}: {
  exercise: TopExercise;
  metric: ProgressMetric;
  active: boolean;
  fmt: WeightFormat;
  onSelect: () => void;
}) {
  const t = useTranslations("dashboard.chart");
  const change = displayChange(exercise, metric, fmt.unit);
  const percent = metricPercent(exercise, metric);
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={active}
      aria-label={t("showExercise", { name: exercise.name })}
      className={cn(
        "grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-xl border p-2 text-left transition-colors focus-visible:ring-3 focus-visible:ring-primary/40 focus-visible:outline-none",
        active ? "border-primary bg-primary/5" : "border-foreground/10 hover:bg-foreground/5",
      )}
    >
      <ExerciseThumb
        exercise={{ muscleGroup: exercise.muscleGroup ?? "", imagePath: exercise.imagePath, custom: exercise.custom }}
        size="sm"
      />
      <span className="min-w-0">
        <span className="line-clamp-2 text-sm leading-tight font-semibold break-words text-foreground">
          {exercise.name}
        </span>
        <span className="mt-0.5 block text-xs text-muted-foreground">
          {t("workouts", { count: exercise.workouts })}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        {exercise.workouts > 1 ? (
          <>
            <Sparkline values={metricPoints(exercise, metric).map((p) => p.value)} />
            {change !== null && (
              <span className="w-14 text-right text-xs leading-tight font-bold tabular-nums">
                <span className={cn("block", changeTone(change))}>{signedWeight(change, fmt)}</span>
                {percent != null && (
                  <span className={cn("block font-medium", changeTone(percent))}>{signedPercent(percent, fmt)}</span>
                )}
              </span>
            )}
          </>
        ) : (
          <span className="w-[72px] text-right text-xs text-muted-foreground">
            {t("workouts", { count: exercise.workouts })}
          </span>
        )}
      </span>
    </button>
  );
}

const SPARK_W = 72;
const SPARK_H = 28;

/** Міні-графік 72×28 без осей: лише лайм-лінія тренду. */
function Sparkline({ values }: { values: number[] }) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pad = 2;
  const step = values.length > 1 ? (SPARK_W - pad * 2) / (values.length - 1) : 0;
  const pointsAttr = values
    .map((v, i) => {
      const x = pad + i * step;
      // Рівна лінія (без змін) — посередині, а не притиснута донизу.
      const y = max === min ? SPARK_H / 2 : SPARK_H - pad - ((v - min) / span) * (SPARK_H - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg
      width={SPARK_W}
      height={SPARK_H}
      viewBox={`0 0 ${SPARK_W} ${SPARK_H}`}
      className="shrink-0 text-accent-text"
      aria-hidden
    >
      <polyline
        points={pointsAttr}
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ChartEmpty({ text, action }: { text: string; action?: { href: string; label: string } }) {
  return (
    <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-foreground/10 px-6 text-center">
      <span className="flex size-11 items-center justify-center rounded-xl bg-primary/12 text-accent-text">
        <ChartLine className="size-5" aria-hidden />
      </span>
      <p className="mt-3 max-w-65 text-sm text-muted-foreground">{text}</p>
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
