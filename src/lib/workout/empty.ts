/**
 * Вільне тренування — без дня програми (workouts.program_day_id = null):
 * склад порожній, вправи додаються під час тренування через picker.
 *
 * Назва зберігається англійською ("Empty workout") і, як стандартні назви
 * шаблонів (templateName), показується мовою інтерфейсу — тож після зміни
 * мови в історії не лишається "Вільне тренування" серед англійських назв.
 */

import { localizedName } from "@/lib/i18n/names";

/** Назва вільного тренування обома мовами (словник templateName). */
export const EMPTY_WORKOUT_NAME = { name: "Empty workout", name_uk: "Вільне тренування" } as const;

/** Назва вільного тренування мовою інтерфейсу. */
export function emptyWorkoutName(locale: string): string {
  return localizedName(EMPTY_WORKOUT_NAME, locale);
}
