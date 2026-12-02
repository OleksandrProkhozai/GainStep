/**
 * Автозавершення забутого тренування — чисті функції (без React, Supabase
 * і поточної дати), спільні для сервера, екрана тренування й офлайн-черги.
 *
 * Активність — лише дії з підходами: виконання (completed_at), зміна
 * ваги / повторень, додавання / видалення підходу, кнопка "Продовжити"
 * (workouts.last_activity_at). Перегляд екрана, відкриття застосунку й
 * тики таймера активністю НЕ є.
 */

/** Значення налаштування profiles.auto_finish_minutes; null — вимкнено. */
export const AUTO_FINISH_OPTIONS = [30, 60, 90, 120] as const;
export type AutoFinishMinutes = (typeof AUTO_FINISH_OPTIONS)[number];
/** Значення за замовчуванням (як default у базі). */
export const AUTO_FINISH_DEFAULT: AutoFinishMinutes = 60;
/** За скільки до межі екран тренування питає "Тренування ще триває?". */
export const AUTO_FINISH_WARNING_MS = 5 * 60_000;

const MINUTE_MS = 60_000;

export function isAutoFinishMinutes(value: unknown): value is AutoFinishMinutes {
  return AUTO_FINISH_OPTIONS.includes(value as AutoFinishMinutes);
}

/** Значення з бази → налаштування (невідоме число — вимкнено). */
export function toAutoFinishMinutes(value: number | null | undefined): AutoFinishMinutes | null {
  return isAutoFinishMinutes(value) ? value : null;
}

export interface ActivityWorkout {
  /** Початок тренування, ISO. */
  startedAt: string;
  /** workouts.last_activity_at (зміна підходів, "Продовжити"), ISO; null — немає. */
  lastActivityAt?: string | null;
}

export interface ActivitySet {
  isCompleted: boolean;
  /** Коли підхід позначено виконаним, ISO. */
  completedAt?: string | null;
}

function ms(value: string | null | undefined): number | null {
  if (!value) return null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
}

/**
 * Остання активність, мс: найпізніше з started_at, last_activity_at і
 * completed_at виконаних підходів. Невиконані підходи часу не мають.
 */
export function lastActivityAt(workout: ActivityWorkout, sets: readonly ActivitySet[]): number {
  let last = ms(workout.startedAt) ?? 0;
  const touched = ms(workout.lastActivityAt);
  if (touched !== null && touched > last) last = touched;
  for (const s of sets) {
    if (!s.isCompleted) continue;
    const t = ms(s.completedAt);
    if (t !== null && t > last) last = t;
  }
  return last;
}

/** Момент, коли тренування стане "забутим", мс; null — автозавершення вимкнено. */
export function staleAt(
  workout: ActivityWorkout,
  sets: readonly ActivitySet[],
  minutes: number | null | undefined,
): number | null {
  if (minutes == null || !(minutes > 0)) return null;
  return lastActivityAt(workout, sets) + minutes * MINUTE_MS;
}

/** Забуте: з останньої активності минуло БІЛЬШЕ за `minutes` (рівно межа — ще ні). */
export function isStale(
  workout: ActivityWorkout,
  sets: readonly ActivitySet[],
  minutes: number | null | undefined,
  now: number,
): boolean {
  const at = staleAt(workout, sets, minutes);
  return at !== null && now > at;
}

/**
 * Час автоматичного завершення, ISO: остання активність (без додавання
 * відпочинку), але не раніше started_at.
 */
export function finishTimeFor(workout: ActivityWorkout, sets: readonly ActivitySet[]): string {
  const started = ms(workout.startedAt) ?? 0;
  return new Date(Math.max(started, lastActivityAt(workout, sets))).toISOString();
}

/**
 * Що зробити із забутим тренуванням: є хоч один виконаний підхід —
 * завершити; немає — скасувати (порожнє тренування в історію не пишемо).
 */
export function autoFinishOutcome(sets: readonly ActivitySet[]): "finish" | "discard" {
  return sets.some((s) => s.isCompleted) ? "finish" : "discard";
}

// ───────────── Редагування часу ─────────────

export type WorkoutTimesError = "startInvalid" | "finishInvalid" | "startInFuture" | "finishInFuture" | "finishBeforeStart";

/**
 * Перевірка часу в редагуванні тренування: початок не в майбутньому,
 * завершення пізніше за початок і не пізніше за "зараз". null — усе гаразд.
 */
export function validateWorkoutTimes(
  startedAt: string | number,
  finishedAt: string | number,
  now: number,
): WorkoutTimesError | null {
  const start = typeof startedAt === "number" ? startedAt : ms(startedAt);
  const finish = typeof finishedAt === "number" ? finishedAt : ms(finishedAt);
  if (start === null || !Number.isFinite(start)) return "startInvalid";
  if (finish === null || !Number.isFinite(finish)) return "finishInvalid";
  if (start > now) return "startInFuture";
  if (finish <= start) return "finishBeforeStart";
  if (finish > now) return "finishInFuture";
  return null;
}
