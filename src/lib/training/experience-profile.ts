/**
 * Профіль досвіду (profiles.experience) для алгоритму прогресії.
 *
 * progression.ts лишається чистим і про досвід не знає: він отримує лише
 * необов'язкові поля ProgressionInput (incrementMultiplier, confirmSessions).
 * Їх обчислює ця функція в шарі завантаження даних — там, де відомі і
 * профіль, і вправа.
 *
 * | досвід       | incrementMultiplier                         | confirmSessions |
 * |--------------|---------------------------------------------|-----------------|
 * | beginner     | 2 — базові вправи на ноги / станова, 1 — решта | 1            |
 * | intermediate | 1                                           | 1               |
 * | advanced     | 1                                           | 2               |
 *
 * Для тренажерів і блоків множник ігнорує сам алгоритм: крок — це крок
 * стеку залу. Повертаються лише поля, що відрізняються від поведінки за
 * замовчуванням, тож для intermediate / без досвіду вхід алгоритму не змінюється.
 */

import type { Enums } from "@/types/database.types";
import { isLowerBodyCompound, type ExerciseKind } from "./goal-profile";

export type ExperienceLevel = Enums<"experience_level">;

export interface ProgressionTuning {
  incrementMultiplier?: number;
  confirmSessions?: number;
}

/** Вправа для профілю досвіду: як у goal-profile (базова, група м'язів, назва). */
export type TuningExercise = Partial<ExerciseKind>;

export function progressionTuning(
  experience: ExperienceLevel | null | undefined,
  exercise: TuningExercise,
): ProgressionTuning {
  if (experience === "advanced") return { confirmSessions: 2 };
  if (
    experience === "beginner" &&
    isLowerBodyCompound({
      isCompound: exercise.isCompound ?? false,
      muscleGroup: exercise.muscleGroup ?? "",
      name: exercise.name,
    })
  ) {
    return { incrementMultiplier: 2 };
  }
  return {};
}
