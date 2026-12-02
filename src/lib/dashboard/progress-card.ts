/**
 * Картка "Ваш прогрес" на дашборді: вибір вправ для графіка й топу.
 * Чисті функції (без React, Supabase і поточної дати) — однаково працюють
 * на сервері, клієнті й у тестах. Усі ваги — в кг.
 */

import { cleanFloat } from "@/lib/metrics";
import { percentChange, type ExerciseHistory } from "@/lib/progress/derive";

export const PROGRESS_PERIODS = ["1M", "3M", "1Y"] as const;
export type ProgressPeriod = (typeof PROGRESS_PERIODS)[number];

/** Показник графіка: орієнтовний 1ПМ або тоннаж вправи за тренування. */
export const PROGRESS_METRICS = ["e1rm", "volume"] as const;
export type ProgressMetric = (typeof PROGRESS_METRICS)[number];

/**
 * Показник за замовчуванням за ціллю: сила → 1ПМ, маса → тоннаж. Ціль не
 * задана — 1ПМ (як було). Вибір користувача на картці має пріоритет.
 */
export function defaultProgressMetric(goal: string | null | undefined): ProgressMetric {
  return goal === "hypertrophy" ? "volume" : "e1rm";
}

/** Тривалість періоду в днях (1 рік — з запасом на високосний). */
export const PERIOD_DAYS: Record<ProgressPeriod, number> = { "1M": 30, "3M": 91, "1Y": 366 };

const DAY_MS = 24 * 60 * 60 * 1000;

/** Початок періоду, мс від епохи. */
export function periodStart(period: ProgressPeriod, now: number): number {
  return now - PERIOD_DAYS[period] * DAY_MS;
}

/** Вправа з історією по тренуваннях (як її будує buildExerciseHistories). */
export type TopExerciseInput = Pick<
  ExerciseHistory,
  "id" | "name" | "muscleGroup" | "isCompound" | "imagePath" | "custom" | "sessions"
>;

export interface TopExercise {
  id: string;
  name: string;
  muscleGroup?: string;
  imagePath?: string | null;
  custom?: boolean;
  isCompound: boolean;
  /** Тренувань з виконаними підходами з вагою за період. */
  workouts: number;
  /** Останнє тренування періоду, мс. */
  lastT: number;
  /** Найкращий орієнтовний 1ПМ кожного тренування періоду, від старих до нових. */
  points: { t: number; e1rm: number }[];
  /** Тоннаж вправи кожного тренування періоду, кг, від старих до нових. */
  volumePoints: { t: number; volume: number }[];
  /** Найкращий підхід останнього тренування (для картки з одним тренуванням). */
  lastBestSet: { weight: number; reps: number; e1rm: number };
  /** Зміна 1ПМ за період (останнє − перше); null — лише одне тренування. */
  change: { kg: number; percent: number | null } | null;
}

/**
 * Найчастіші вправи за період для картки "Ваш прогрес".
 *
 * Рахуються лише тренування з виконаними підходами з вагою > 0 — вправи з
 * власною вагою без обтяження в топ не потрапляють. Сортування: більше
 * тренувань → базова вправа (is_compound) → новіше останнє тренування.
 *
 * @param history вправи з тренуваннями (будь-який порядок тренувань)
 * @param now поточний час, мс (з сервера — детерміновано)
 */
export function topExercises(
  history: readonly TopExerciseInput[],
  period: ProgressPeriod,
  limit = 3,
  now = Date.now(),
): TopExercise[] {
  const from = periodStart(period, now);
  const result: TopExercise[] = [];
  for (const ex of history) {
    const sessions = ex.sessions
      .filter((s) => s.t >= from && s.t <= now && s.bestSet.weight > 0 && s.e1rm > 0)
      .sort((a, b) => a.t - b.t);
    const first = sessions[0];
    const last = sessions.at(-1);
    if (!first || !last) continue;
    result.push({
      id: ex.id,
      name: ex.name,
      muscleGroup: ex.muscleGroup,
      imagePath: ex.imagePath,
      custom: ex.custom,
      isCompound: ex.isCompound ?? false,
      workouts: sessions.length,
      lastT: last.t,
      points: sessions.map((s) => ({ t: s.t, e1rm: s.e1rm })),
      volumePoints: sessions.map((s) => ({ t: s.t, volume: s.volume ?? 0 })),
      lastBestSet: { ...last.bestSet, e1rm: last.e1rm },
      change:
        sessions.length > 1
          ? { kg: cleanFloat(last.e1rm - first.e1rm), percent: percentChange(last.e1rm, first.e1rm) }
          : null,
    });
  }
  return result
    .sort(
      (a, b) =>
        b.workouts - a.workouts ||
        Number(b.isCompound) - Number(a.isCompound) ||
        b.lastT - a.lastT ||
        a.name.localeCompare(b.name),
    )
    .slice(0, Math.max(0, limit));
}

/** Точки вибраного показника (кг), від старих до нових. */
export function metricPoints(exercise: Pick<TopExercise, "points" | "volumePoints">, metric: ProgressMetric) {
  return metric === "volume"
    ? exercise.volumePoints.map((p) => ({ t: p.t, value: p.volume }))
    : exercise.points.map((p) => ({ t: p.t, value: p.e1rm }));
}
