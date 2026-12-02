import type { SupabaseClient } from "@supabase/supabase-js";
import { localizedName } from "@/lib/i18n/names";
import type { Database } from "@/types/database.types";
import type { BodyWeightEntry } from "./body-weight";
import { loadGyms } from "@/lib/gyms/queries";
import { defaultGym, resolveGymId, type Gym } from "@/lib/gyms/rules";
import {
  buildExerciseHistories,
  personalRecords,
  weeklyVolume,
  type ExerciseHistory,
  type PersonalRecord,
  type ProgressSet,
  type WeekVolume,
} from "./derive";

type Client = SupabaseClient<Database>;

export type ProgressData = {
  exercises: ExerciseHistory[];
  records: PersonalRecord[];
  weeklyVolume: WeekVolume[];
  /** Від найстаршого до найновішого. */
  bodyWeight: BodyWeightEntry[];
  /** Зали: перемикач над графіком тренажерів і назва залу в рекордах. */
  gyms: Gym[];
  activeGymId: string | null;
};

/** PostgREST віддає щонайбільше 1000 рядків за запит — читаємо сторінками. */
const PAGE_SIZE = 1000;
/** Запобіжник: не більше 20 000 підходів (роки щоденних тренувань). */
const MAX_PAGES = 20;
const VOLUME_WEEKS = 8;

/**
 * Усі дані сторінки прогресу. Історію читаємо повністю (усі виконані
 * підходи завершених тренувань), щоб перемикання вправи й періоду
 * працювало на клієнті миттєво, без нових запитів.
 */
export async function getProgressData(
  supabase: Client,
  userId: string,
  now = new Date(),
  /** Мова назв системних вправ (name_uk). */
  locale = "en",
): Promise<ProgressData> {
  const [bodyWeight, gymCtx] = await Promise.all([
    getBodyWeightEntries(supabase, userId),
    loadGyms(supabase, userId),
  ]);
  const sets = await getAllCompletedSets(supabase, userId, locale, defaultGym(gymCtx.gyms)?.id ?? null);

  const exercises = buildExerciseHistories(sets);

  return {
    exercises,
    records: personalRecords(exercises),
    weeklyVolume: weeklyVolume(sets, now, VOLUME_WEEKS),
    bodyWeight,
    gyms: gymCtx.gyms,
    activeGymId: gymCtx.activeId,
  };
}

/** Усі записи ваги тіла (один на день), від старих до нових. */
async function getBodyWeightEntries(supabase: Client, userId: string): Promise<BodyWeightEntry[]> {
  const result: BodyWeightEntry[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const from = page * PAGE_SIZE;
    const { data, error } = await supabase
      .from("body_weight_entries")
      .select("weight, recorded_on")
      .eq("user_id", userId)
      .order("recorded_on", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    for (const e of data) result.push({ date: e.recorded_on, weightKg: Number(e.weight) });
    if (data.length < PAGE_SIZE) break;
  }
  return result;
}

/**
 * Виконані підходи завершених тренувань користувача (сторінками по 1000).
 * `since` — лише тренування, що почалися не раніше (ISO): дашборду досить року.
 */
export async function getAllCompletedSets(
  supabase: Client,
  userId: string,
  locale: string,
  /** Перший зал: тренування без залу (gym_id = null) належать йому. */
  defaultGymId: string | null,
  since?: string,
): Promise<ProgressSet[]> {
  const result: ProgressSet[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const from = page * PAGE_SIZE;
    let query = supabase
      .from("workout_sets")
      .select(
        "id, weight, reps, exercise_id, workout_id, exercises ( name, name_uk, muscle_group, equipment, is_compound, image_path, owner_id, weight_increment ), workouts!inner ( started_at, status, user_id, gym_id )",
      )
      .eq("is_completed", true)
      .eq("workouts.status", "completed")
      .eq("workouts.user_id", userId);
    if (since) query = query.gte("workouts.started_at", since);
    const { data, error } = await query.order("id").range(from, from + PAGE_SIZE - 1);
    if (error) throw error;

    for (const s of data) {
      result.push({
        exerciseId: s.exercise_id,
        exerciseName: s.exercises ? localizedName(s.exercises, locale) : "—",
        muscleGroup: s.exercises?.muscle_group,
        workoutId: s.workout_id,
        startedAt: s.workouts.started_at,
        weight: Number(s.weight),
        reps: s.reps,
        equipment: s.exercises?.equipment,
        gymId: resolveGymId(s.workouts.gym_id, defaultGymId),
        ...(s.exercises && {
          isCompound: s.exercises.is_compound,
          imagePath: s.exercises.image_path,
          custom: s.exercises.owner_id !== null,
          weightIncrement: Number(s.exercises.weight_increment),
        }),
      });
    }
    if (data.length < PAGE_SIZE) break;
  }
  return result;
}
