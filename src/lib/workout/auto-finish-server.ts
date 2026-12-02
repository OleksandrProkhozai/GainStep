import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import {
  autoFinishOutcome,
  finishTimeFor,
  isStale,
  toAutoFinishMinutes,
} from "./auto-finish";

type Client = SupabaseClient<Database>;

/** Результат автозавершення одного тренування. */
export interface AutoFinished {
  id: string;
  /** Збережена назва (шаблонні — англійською; перекладає викликач). */
  name: string;
  outcome: "finish" | "discard";
  /** Час завершення, ISO (для discard — null). */
  finishedAt: string | null;
}

/** Колонок автозавершення ще немає (міграцію auto_finish не застосовано). */
const isMissingColumn = (error: { code?: string } | null) => error?.code === "42703";

/**
 * Завершує забуті незавершені тренування користувача (правило — auto-finish.ts):
 * є виконані підходи → completed з часом останньої активності й позначкою
 * auto_finished (невиконані підходи видаляються, як у finishWorkout);
 * немає → тренування видаляється (як "Скасувати тренування").
 *
 * Оновлення умовні (status = 'in_progress'), тож паралельний виклик з
 * іншої сторінки чи pg_cron нічого не зламає. Помилки не кидає:
 * автозавершення не має ламати сторінку — тоді просто нічого не змінюється.
 */
export async function finishStaleWorkouts(
  supabase: Client,
  userId: string,
  now = Date.now(),
): Promise<AutoFinished[]> {
  try {
    const [profileRes, workoutsRes] = await Promise.all([
      supabase.from("profiles").select("auto_finish_minutes").eq("id", userId).maybeSingle(),
      supabase
        .from("workouts")
        .select("id, name, started_at, last_activity_at, workout_sets ( is_completed, completed_at )")
        .eq("user_id", userId)
        .eq("status", "in_progress"),
    ]);
    if (isMissingColumn(profileRes.error) || isMissingColumn(workoutsRes.error)) return [];
    if (profileRes.error) throw profileRes.error;
    if (workoutsRes.error) throw workoutsRes.error;

    const minutes = toAutoFinishMinutes(profileRes.data?.auto_finish_minutes);
    if (minutes === null || workoutsRes.data.length === 0) return [];

    const result: AutoFinished[] = [];
    for (const w of workoutsRes.data) {
      const activity = { startedAt: w.started_at, lastActivityAt: w.last_activity_at };
      const sets = w.workout_sets.map((s) => ({ isCompleted: s.is_completed, completedAt: s.completed_at }));
      if (!isStale(activity, sets, minutes, now)) continue;

      if (autoFinishOutcome(sets) === "discard") {
        const { error } = await supabase
          .from("workouts")
          .delete()
          .eq("id", w.id)
          .eq("user_id", userId)
          .eq("status", "in_progress");
        if (error) throw error;
        result.push({ id: w.id, name: w.name, outcome: "discard", finishedAt: null });
        continue;
      }

      const finishedAt = finishTimeFor(activity, sets);
      const { error: deleteError } = await supabase
        .from("workout_sets")
        .delete()
        .eq("workout_id", w.id)
        .eq("is_completed", false);
      if (deleteError) throw deleteError;
      const { data, error } = await supabase
        .from("workouts")
        .update({ status: "completed", finished_at: finishedAt, auto_finished: true })
        .eq("id", w.id)
        .eq("user_id", userId)
        .eq("status", "in_progress")
        .select("id");
      if (error) throw error;
      if (data.length > 0) result.push({ id: w.id, name: w.name, outcome: "finish", finishedAt });
    }
    return result;
  } catch (error) {
    console.error("finishStaleWorkouts", error);
    return [];
  }
}

/** Скільки днів показуємо toast про автоматично завершене тренування. */
const NOTICE_DAYS = 3;

/**
 * Нещодавно автоматично завершені тренування — для одноразового toast
 * (клієнт пам'ятає показані id). Сюди потрапляють і завершені pg_cron.
 */
export async function recentAutoFinished(
  supabase: Client,
  userId: string,
  now = Date.now(),
): Promise<{ id: string; name: string; finishedAt: string }[]> {
  const { data, error } = await supabase
    .from("workouts")
    .select("id, name, finished_at")
    .eq("user_id", userId)
    .eq("status", "completed")
    .eq("auto_finished", true)
    .gte("finished_at", new Date(now - NOTICE_DAYS * 24 * 60 * 60 * 1000).toISOString())
    .order("finished_at", { ascending: false })
    .limit(3);
  if (error) {
    if (!isMissingColumn(error)) console.error("recentAutoFinished", error);
    return [];
  }
  return data.flatMap((w) => (w.finished_at ? [{ id: w.id, name: w.name, finishedAt: w.finished_at }] : []));
}
