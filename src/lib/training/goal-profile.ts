/**
 * Профіль цілі тренувань (profiles.goal) — єдине місце, де ціль
 * перетворюється на параметри вправи: підходи, діапазон повторень і
 * відпочинок. Використовується для:
 *  - нових вправ у редакторі програм (picker) і вправ, доданих під час тренування;
 *  - копії шаблону (онбординг, «Використати шаблон») — значення шаблону
 *    адаптуються під ціль;
 *  - адаптації активної програми після зміни цілі в Налаштуваннях.
 *
 * Мінімальний відпочинок з налаштувань і перехід між вправами працюють
 * ПОВЕРХ цих значень (effectiveRest / transitionRest) — тут лише «сирий» план.
 *
 * Чисті функції: без React, Supabase і поточної дати.
 */

import type { SaveProgramPayload } from "@/lib/programs/schema";
import type { Enums } from "@/types/database.types";

export type TrainingGoal = Enums<"training_goal">;

/** Параметри рядка програми (імена — як колонки program_exercises). */
export interface ProgramTargets {
  target_sets: number;
  rep_min: number;
  rep_max: number;
  rest_seconds: number;
}

/** Що потрібно знати про вправу, щоб підібрати параметри. */
export interface ExerciseKind {
  /** exercises.is_compound — базова (багатосуглобова) вправа. */
  isCompound: boolean;
  /** exercises.muscle_group. */
  muscleGroup: string;
  /** Назва (будь-якою мовою) — лише щоб упізнати станову тягу (muscle_group = back). */
  name?: string | null;
}

/** Групи м'язів ніг: базові вправи на них — «важкі» (присід, жим ногами, румунська тяга). */
const LEG_GROUPS: ReadonlySet<string> = new Set(["quads", "hamstrings", "glutes"]);

/** Станова тяга в каталозі має muscle_group = back, тож упізнаємо її за назвою. */
const DEADLIFT = /deadlift|станов/i;

/**
 * Базова вправа на ноги або станова тяга: присід, жим ногами, румунська
 * та станова тяга, болгарські присідання. Для них довший відпочинок у
 * силовому режимі й подвійний крок ваги для початківця.
 */
export function isLowerBodyCompound(exercise: ExerciseKind): boolean {
  if (!exercise.isCompound) return false;
  return LEG_GROUPS.has(exercise.muscleGroup) || DEADLIFT.test(exercise.name ?? "");
}

/**
 * Параметри нової вправи за ціллю:
 *
 * | ціль        | базова                          | ізолююча        |
 * |-------------|---------------------------------|-----------------|
 * | strength    | 4 × 3–6, 3:00 (ноги/станова 4:00) | 3 × 8–12, 1:30 |
 * | hypertrophy | 3 × 6–10, 2:30                  | 3 × 10–15, 1:15 |
 *
 * Ціль не задана (null) — як hypertrophy.
 */
export function targetsFor(goal: TrainingGoal | null | undefined, exercise: ExerciseKind): ProgramTargets {
  if (goal === "strength") {
    return exercise.isCompound
      ? { target_sets: 4, rep_min: 3, rep_max: 6, rest_seconds: isLowerBodyCompound(exercise) ? 240 : 180 }
      : { target_sets: 3, rep_min: 8, rep_max: 12, rest_seconds: 90 };
  }
  return exercise.isCompound
    ? { target_sets: 3, rep_min: 6, rep_max: 10, rest_seconds: 150 }
    : { target_sets: 3, rep_min: 10, rep_max: 15, rest_seconds: 75 };
}

/** Те саме в назвах полів клієнта (DraftExercise / WorkoutExercise). */
export function draftTargetsFor(goal: TrainingGoal | null | undefined, exercise: ExerciseKind) {
  const t = targetsFor(goal, exercise);
  return { targetSets: t.target_sets, repMin: t.rep_min, repMax: t.rep_max, restSeconds: t.rest_seconds };
}

function sameTargets(a: ProgramTargets, b: ProgramTargets): boolean {
  return (
    a.target_sets === b.target_sets &&
    a.rep_min === b.rep_min &&
    a.rep_max === b.rep_max &&
    a.rest_seconds === b.rest_seconds
  );
}

// ───────────── Адаптація наявної програми ─────────────

/** Рядок програми з даними вправи — вхід адаптації (як його читає сервер). */
export interface AdaptableExercise extends ProgramTargets {
  id: string;
  exercise_id: string;
  transition_rest_seconds: number | null;
  exercise: ExerciseKind;
}

export interface AdaptableProgram {
  name: string;
  days: { id: string; name: string; exercises: AdaptableExercise[] }[];
}

/**
 * Payload save_program, де в кожного рядка підходи, повторення й
 * відпочинок замінено на targetsFor(goal). Усе інше (id, порядок,
 * назви, перехідний відпочинок) — без змін, тож save_program нічого не
 * видаляє і не додає.
 */
export function adaptProgramPayload(program: AdaptableProgram, goal: TrainingGoal | null): SaveProgramPayload {
  return {
    name: program.name.trim(),
    days: program.days.map((d) => ({
      id: d.id,
      name: d.name.trim(),
      exercises: d.exercises.map((e) => ({
        id: e.id,
        exercise_id: e.exercise_id,
        ...targetsFor(goal, e.exercise),
        transition_rest_seconds: e.transition_rest_seconds,
      })),
    })),
  };
}

/** Одна зміна для діалогу "Адаптувати активну програму": було → стане. */
export interface GoalChange<R> {
  row: R;
  from: ProgramTargets;
  to: ProgramTargets;
}

/**
 * Рядки, що зміняться після адаптації під ціль (у порядку програми).
 * Рядки, які вже відповідають цілі, пропускаються.
 */
export function goalChanges<R extends ProgramTargets & { exercise: ExerciseKind }>(
  rows: readonly R[],
  goal: TrainingGoal | null,
): GoalChange<R>[] {
  const result: GoalChange<R>[] = [];
  for (const row of rows) {
    const from: ProgramTargets = {
      target_sets: row.target_sets,
      rep_min: row.rep_min,
      rep_max: row.rep_max,
      rest_seconds: row.rest_seconds,
    };
    const to = targetsFor(goal, row.exercise);
    if (!sameTargets(from, to)) result.push({ row, from, to });
  }
  return result;
}
