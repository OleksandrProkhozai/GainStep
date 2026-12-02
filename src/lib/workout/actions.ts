"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/auth/session";
import { saveProgramSchema } from "@/lib/programs/schema";
import {
  applyChangesToDay,
  exercisePlanSchema,
  hasPlanChanges,
  parsePlan,
  planChanges,
  planFromDay,
} from "./plan";
import { EMPTY_WORKOUT_NAME } from "./empty";
import { loadGyms } from "@/lib/gyms/queries";
import { loadExercisesForGym, loadOfflineKit, type GymExerciseUpdate, type OfflineKit } from "./queries";
import { getTemplateNames, templateName } from "@/lib/programs/template-names";
import { finishStaleWorkouts, recentAutoFinished } from "./auto-finish-server";

/** error — код повідомлення (errors.*); текст підставляє клієнт. */
export type WorkoutActionResult = { error: string };

const idSchema = z.guid();
const notesSchema = z.string().max(2000);

async function requireUser() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) redirect("/login");
  return { supabase, userId };
}

type Supabase = Awaited<ReturnType<typeof createClient>>;

/**
 * Зал нового тренування: wanted (зал, вибраний на пристрої), якщо він ще
 * існує, інакше активний. null — залів немає (міграцію не застосовано).
 */
async function gymForNewWorkout(supabase: Supabase, userId: string, wanted?: string | null) {
  const ctx = await loadGyms(supabase, userId);
  if (wanted && ctx.gyms.some((g) => g.id === wanted)) return wanted;
  return ctx.activeId;
}

/**
 * Старт тренування за днем програми. Якщо вже є незавершене тренування —
 * продовжуємо його (одночасно активне лише одне), інакше створюємо нове.
 * Друге значення — FormData, коли дія підключена через <form action>.
 */
export async function startWorkout(programDayId: string, _formData?: FormData) {
  void _formData;
  const { supabase, userId } = await requireUser();
  // Забуте тренування не продовжуємо — спершу завершуємо його автоматично.
  await finishStaleWorkouts(supabase, userId);

  const { data: active, error: activeError } = await supabase
    .from("workouts")
    .select("id")
    .eq("user_id", userId)
    .eq("status", "in_progress")
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (activeError) throw activeError;
  if (active) redirect(`/workout/${active.id}`);

  if (!idSchema.safeParse(programDayId).success) redirect("/");

  // RLS поверне день лише з власної програми або шаблону.
  const { data: day, error: dayError } = await supabase
    .from("program_days")
    .select("id, name, program_exercises ( position, exercise_id, target_sets, rep_min, rep_max, rest_seconds )")
    .eq("id", programDayId)
    .maybeSingle();
  if (dayError) throw dayError;
  if (!day) redirect("/");

  const gymId = await gymForNewWorkout(supabase, userId);
  const { data: workout, error } = await supabase
    .from("workouts")
    .insert({
      user_id: userId,
      name: day.name,
      program_day_id: day.id,
      ...(gymId ? { gym_id: gymId } : {}),
      status: "in_progress",
      // Склад тренування — з дня програми; далі змінюється під час тренування.
      exercise_plan: planFromDay([...day.program_exercises].sort((a, b) => a.position - b.position)),
    })
    .select("id")
    .single();
  if (error) throw error;

  redirect(`/workout/${workout.id}`);
}

/**
 * Старт вільного тренування — без програми: program_day_id = null,
 * порожній склад (exercise_plan = null). Екран тренування з порожнім складом
 * одразу відкриває picker вправ. Як і startWorkout, незавершене тренування
 * продовжується, а не створюється друге. Помилка — код errors.* (toast).
 */
export async function startEmptyWorkout(): Promise<WorkoutActionResult> {
  const { supabase, userId } = await requireUser();
  await finishStaleWorkouts(supabase, userId);

  const { data: active, error: activeError } = await supabase
    .from("workouts")
    .select("id")
    .eq("user_id", userId)
    .eq("status", "in_progress")
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (activeError) {
    console.error("startEmptyWorkout: active", activeError);
    return { error: "workoutStartFailed" };
  }
  if (active) redirect(`/workout/${active.id}`);

  let gymId: string | null = null;
  try {
    gymId = await gymForNewWorkout(supabase, userId);
  } catch (gymError) {
    console.error("startEmptyWorkout: gym", gymError);
  }
  const { data: workout, error } = await supabase
    .from("workouts")
    .insert({
      user_id: userId,
      ...(gymId ? { gym_id: gymId } : {}),
      // Збережена назва — англійською; показується мовою інтерфейсу (templateName).
      name: EMPTY_WORKOUT_NAME.name,
      program_day_id: null,
      status: "in_progress",
      // Порожній склад: null (схема складу вимагає ≥ 1 вправи). Перша
      // додана вправа запише exercise_plan через чергу синхронізації.
      exercise_plan: null,
    })
    .select("id")
    .single();
  if (error) {
    console.error("startEmptyWorkout", error);
    return { error: "workoutStartFailed" };
  }

  revalidatePath("/");
  revalidatePath("/workouts");
  redirect(`/workout/${workout.id}`);
}

/** Час з клієнта (ISO з поясом); некоректний — ігнорується. */
const clientTimeSchema = z.iso.datetime({ offset: true });

/**
 * Час події з пристрою (тренування могли завершити / почати без мережі
 * годину тому): не в майбутньому і не раніше за `notBefore`.
 */
function clampClientTime(value: string | undefined, notBefore?: string) {
  const now = Date.now();
  const parsed = clientTimeSchema.safeParse(value);
  let ms = parsed.success ? Date.parse(parsed.data) : now;
  if (!Number.isFinite(ms) || ms > now) ms = now;
  if (notBefore) ms = Math.max(ms, Date.parse(notBefore));
  return new Date(ms).toISOString();
}

export type FinishResult = { ok: true } | { ok: false; error: string };

/**
 * Завершення тренування. Клієнт викликає дію лише після того, як
 * відправив чергу підходів (зокрема з офлайн-черги, коли з'явилась мережа).
 * Невиконані підходи видаляються — в історію (і в алгоритм прогресії)
 * потрапляють лише виконані.
 *
 * Ідемпотентно за id: уже завершене тренування — { ok: true } без змін,
 * тож повторна відправка з черги безпечна. Без redirect — навігацію
 * робить клієнт (з черги дія викликається у фоні).
 * finishedAt — коли користувач натиснув "Завершити" (могло бути офлайн).
 *
 * auto — автозавершення забутого тренування (екран тренування, офлайн-черга):
 * позначка auto_finished, а без жодного виконаного підходу тренування
 * скасовується (видаляється), а не зберігається порожнім.
 */
export async function finishWorkout(
  workoutId: string,
  notes: string,
  finishedAt?: string,
  options?: { auto?: boolean },
): Promise<FinishResult> {
  const auto = options?.auto === true;
  const { supabase, userId } = await requireUser();
  if (!idSchema.safeParse(workoutId).success) return { ok: false, error: "workoutNotFound" };
  const parsedNotes = notesSchema.safeParse(typeof notes === "string" ? notes.trim() : "");
  if (!parsedNotes.success) return { ok: false, error: "notesTooLong" };

  const { data: workout, error: loadError } = await supabase
    .from("workouts")
    .select("id, status, started_at")
    .eq("id", workoutId)
    .eq("user_id", userId)
    .maybeSingle();
  if (loadError) {
    console.error("finishWorkout: load", loadError);
    return { ok: false, error: "workoutFinishFailed" };
  }
  if (!workout) return { ok: false, error: "workoutNotFound" };

  if (workout.status === "in_progress" && auto) {
    const { count, error: countError } = await supabase
      .from("workout_sets")
      .select("id", { count: "exact", head: true })
      .eq("workout_id", workoutId)
      .eq("is_completed", true);
    if (countError) {
      console.error("finishWorkout: count sets", countError);
      return { ok: false, error: "workoutFinishFailed" };
    }
    if (!count) {
      const { error: discardError } = await supabase
        .from("workouts")
        .delete()
        .eq("id", workoutId)
        .eq("user_id", userId)
        .eq("status", "in_progress");
      if (discardError) {
        console.error("finishWorkout: auto discard", discardError);
        return { ok: false, error: "workoutFinishFailed" };
      }
      revalidatePath("/");
      revalidatePath("/workouts");
      return { ok: true };
    }
  }

  if (workout.status === "in_progress") {
    const { error: deleteError } = await supabase
      .from("workout_sets")
      .delete()
      .eq("workout_id", workoutId)
      .eq("is_completed", false);
    if (deleteError) {
      console.error("finishWorkout: delete sets", deleteError);
      return { ok: false, error: "workoutFinishFailed" };
    }

    const { error: updateError } = await supabase
      .from("workouts")
      .update({
        status: "completed",
        finished_at: clampClientTime(finishedAt, workout.started_at),
        notes: parsedNotes.data || null,
        ...(auto && { auto_finished: true }),
      })
      .eq("id", workoutId)
      .eq("status", "in_progress");
    if (updateError) {
      console.error("finishWorkout: update", updateError);
      return { ok: false, error: "workoutFinishFailed" };
    }
  }

  revalidatePath("/");
  revalidatePath("/workouts");
  revalidatePath("/progress");
  revalidatePath(`/workout/${workoutId}/summary`);
  return { ok: true };
}

export type AutoFinishNotice = {
  /** Завершені автоматично (зараз або раніше, зокрема pg_cron) — для одноразового toast. */
  finished: { id: string; name: string; finishedAt: string }[];
  /** Щойно скасовані (без виконаних підходів). */
  discarded: { id: string; name: string }[];
  /** Щось змінилось саме зараз — клієнт оновлює сторінку (банер "Тренування триває"). */
  changed: boolean;
};

/**
 * Перевірка забутого тренування при відкритті застосунку (AutoFinishNotice
 * у layout): завершує / скасовує забуті тренування і повертає нещодавно
 * завершені автоматично — клієнт покаже toast один раз (пам'ятає id).
 * Назви — мовою інтерфейсу.
 */
export async function autoFinishStaleWorkout(): Promise<AutoFinishNotice> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) return { finished: [], discarded: [], changed: false };

  const now = Date.now();
  const changed = await finishStaleWorkouts(supabase, userId, now);
  const [recent, names, locale] = await Promise.all([
    recentAutoFinished(supabase, userId, now),
    getTemplateNames(supabase),
    getLocale(),
  ]);
  if (changed.length > 0) {
    revalidatePath("/");
    revalidatePath("/workouts");
    revalidatePath("/progress");
  }
  const tn = (name: string) => templateName(name, names, locale);
  return {
    finished: recent.map((w) => ({ ...w, name: tn(w.name) })),
    discarded: changed.filter((w) => w.outcome === "discard").map((w) => ({ id: w.id, name: tn(w.name) })),
    changed: changed.length > 0,
  };
}

const createWorkoutSchema = z.object({
  id: z.guid(),
  programDayId: z.guid().nullable(),
  name: z.string().trim().min(1).max(80),
  startedAt: z.string(),
  gymId: z.guid().nullish(),
});

/**
 * Створення рядка тренування, почато без мережі (id згенеровано на
 * клієнті через crypto.randomUUID). Викликає черга синхронізації перед
 * першими підходами. Ідемпотентно: рядок з таким id уже є — нічого не
 * робимо (insert … on conflict do nothing).
 * Назва й склад — з дня програми (як у startWorkout); якщо день уже
 * видалено — назва з клієнта, склад дозапише черга (saveExercisePlan).
 */
export async function createWorkout(input: {
  id: string;
  programDayId: string | null;
  name: string;
  startedAt: string;
  /** Зал, вибраний на пристрої (видалений — активний зал). */
  gymId?: string | null;
}): Promise<PlanActionResult> {
  const { supabase, userId } = await requireUser();
  const parsed = createWorkoutSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "workoutNotFound" };
  const { id, programDayId, name, startedAt } = parsed.data;
  let gymId: string | null = null;
  try {
    gymId = await gymForNewWorkout(supabase, userId, parsed.data.gymId);
  } catch (gymError) {
    console.error("createWorkout: gym", gymError);
    return { ok: false, error: "workoutStartFailed" };
  }

  const { data: day, error: dayError } = programDayId
    ? await supabase
        .from("program_days")
        .select("id, name, program_exercises ( position, exercise_id, target_sets, rep_min, rep_max, rest_seconds )")
        .eq("id", programDayId)
        .maybeSingle()
    : { data: null, error: null };
  if (dayError) {
    console.error("createWorkout: day", dayError);
    return { ok: false, error: "workoutStartFailed" };
  }

  const plan = day ? planFromDay([...day.program_exercises].sort((a, b) => a.position - b.position)) : [];
  const { error } = await supabase.from("workouts").upsert(
    {
      id,
      user_id: userId,
      name: day?.name ?? name,
      program_day_id: day?.id ?? null,
      ...(gymId ? { gym_id: gymId } : {}),
      status: "in_progress",
      started_at: clampClientTime(startedAt),
      exercise_plan: plan.length > 0 ? plan : null,
    },
    { onConflict: "id", ignoreDuplicates: true },
  );
  if (error) {
    console.error("createWorkout", error);
    return { ok: false, error: "workoutStartFailed" };
  }

  revalidatePath("/");
  revalidatePath("/workouts");
  return { ok: true };
}

/**
 * Дані активної програми для старту тренування без мережі: дні з
 * вправами та історією (підказки ваги, "Минулого разу"). Клієнт кладе
 * їх у localStorage після відвідин дашборда. null — програми немає.
 */
export async function getOfflineKit(): Promise<OfflineKit | null> {
  const { supabase, userId } = await requireUser();
  const locale = await getLocale();
  // Досвід — для профілю прогресії вправ (поза try: redirect не ковтаємо).
  const { experience } = await getCurrentUser();
  try {
    return await loadOfflineKit(supabase, userId, locale, experience);
  } catch (error) {
    console.error("getOfflineKit", error);
    return null;
  }
}

export type NotesActionResult = { ok: true; notes: string } | { ok: false; error: string };

/** Редагування нотатки завершеного тренування (екран підсумку). */
export async function updateWorkoutNotes(
  workoutId: string,
  notes: string,
): Promise<NotesActionResult> {
  const { supabase, userId } = await requireUser();
  if (!idSchema.safeParse(workoutId).success) return { ok: false, error: "workoutNotFound" };
  const parsed = notesSchema.safeParse(typeof notes === "string" ? notes.trim() : "");
  if (!parsed.success) return { ok: false, error: "notesTooLong" };

  const { data, error } = await supabase
    .from("workouts")
    .update({ notes: parsed.data || null })
    .eq("id", workoutId)
    .eq("user_id", userId)
    .eq("status", "completed")
    .select("id");
  if (error) {
    console.error("updateWorkoutNotes", error);
    return { ok: false, error: "noteSaveFailed" };
  }
  if (data.length === 0) return { ok: false, error: "workoutNotFound" };

  revalidatePath(`/workout/${workoutId}/summary`);
  return { ok: true, notes: parsed.data };
}

/**
 * Скасування тренування: видаляє його разом з підходами (on delete cascade).
 * redirectTo — лише з білого списку (екран тренування → "/", хаб → "/workouts").
 */
export async function discardWorkout(
  workoutId: string,
  redirectTo: "/" | "/workouts" = "/",
): Promise<WorkoutActionResult> {
  const { supabase, userId } = await requireUser();
  if (!idSchema.safeParse(workoutId).success) return { error: "workoutNotFound" };

  const { error } = await supabase
    .from("workouts")
    .delete()
    .eq("id", workoutId)
    .eq("user_id", userId)
    .eq("status", "in_progress");
  if (error) {
    console.error("discardWorkout", error);
    return { error: "workoutDiscardFailed" };
  }

  const target = redirectTo === "/workouts" ? "/workouts" : "/";
  revalidatePath("/");
  revalidatePath("/workouts");
  redirect(target);
}

export type PlanActionResult = { ok: true } | { ok: false; error: string };

/**
 * Склад активного тренування (додали / прибрали вправу). Викликає черга
 * синхронізації (sync.ts) — повторна відправка того самого складу безпечна.
 * Завершене тренування не змінюємо, але й не вважаємо це помилкою:
 * інакше черга повторювала б запит без кінця.
 */
export async function saveExercisePlan(workoutId: string, plan: unknown): Promise<PlanActionResult> {
  const { supabase, userId } = await requireUser();
  if (!idSchema.safeParse(workoutId).success) return { ok: false, error: "workoutNotFound" };
  const parsed = exercisePlanSchema.safeParse(plan);
  if (!parsed.success) return { ok: false, error: "workoutPlanInvalid" };

  const { error } = await supabase
    .from("workouts")
    .update({ exercise_plan: parsed.data })
    .eq("id", workoutId)
    .eq("user_id", userId)
    .eq("status", "in_progress");
  if (error) {
    console.error("saveExercisePlan", error);
    return { ok: false, error: "workoutPlanSaveFailed" };
  }
  return { ok: true };
}

/**
 * «Оновити день у програмі» з екрана підсумку: додані під час тренування
 * вправи — у кінець дня, прибрані — з дня. Зміни рахуються тут заново
 * (клієнту не довіряємо), зберігається вся програма через save_program
 * (одна транзакція). Лише власні програми — шаблони не змінюються.
 */
export async function applyWorkoutChangesToProgram(workoutId: string): Promise<PlanActionResult> {
  const { supabase, userId } = await requireUser();
  if (!idSchema.safeParse(workoutId).success) return { ok: false, error: "workoutNotFound" };

  const { data: workout, error: loadError } = await supabase
    .from("workouts")
    .select(
      `id, status, exercise_plan, program_day_id,
       program_day:program_days ( id, program:programs ( id, name, owner_id,
         program_days ( id, name, position,
           program_exercises ( id, position, exercise_id, target_sets, rep_min, rep_max, rest_seconds, transition_rest_seconds ) ) ) )`,
    )
    .eq("id", workoutId)
    .eq("user_id", userId)
    .maybeSingle();
  if (loadError) {
    console.error("applyWorkoutChangesToProgram: load", loadError);
    return { ok: false, error: "programSaveFailed" };
  }
  const program = workout?.program_day?.program;
  if (!workout || workout.status !== "completed" || !program) return { ok: false, error: "workoutNotFound" };
  if (program.owner_id !== userId) return { ok: false, error: "programNotFound" };

  const days = [...program.program_days].sort((a, b) => a.position - b.position);
  const toPayloadExercises = (d: (typeof days)[number]) =>
    [...d.program_exercises]
      .sort((a, b) => a.position - b.position)
      .map((pe) => ({
        id: pe.id,
        exercise_id: pe.exercise_id,
        target_sets: pe.target_sets,
        rep_min: pe.rep_min,
        rep_max: pe.rep_max,
        rest_seconds: pe.rest_seconds,
        transition_rest_seconds: pe.transition_rest_seconds,
      }));

  const day = days.find((d) => d.id === workout.program_day_id);
  if (!day) return { ok: false, error: "programNotFound" };
  const current = toPayloadExercises(day);
  const changes = planChanges(
    parsePlan(workout.exercise_plan),
    current.map((e) => e.exercise_id),
  );
  // Уже оновлено (або змін не було) — нічого не робимо.
  if (!hasPlanChanges(changes)) return { ok: true };

  const parsed = saveProgramSchema.safeParse({
    name: program.name,
    days: days.map((d) => ({
      id: d.id,
      name: d.name,
      exercises: d.id === day.id ? applyChangesToDay(current, changes) : toPayloadExercises(d),
    })),
  });
  if (!parsed.success) {
    console.error("applyWorkoutChangesToProgram: payload", parsed.error.issues[0]);
    return { ok: false, error: "programInvalid" };
  }

  const { error } = await supabase.rpc("save_program", { p_program_id: program.id, p_payload: parsed.data });
  if (error) {
    console.error("applyWorkoutChangesToProgram: save", error);
    return { ok: false, error: error.code === "P0002" ? "programNotFound" : "programSaveFailed" };
  }

  revalidatePath("/programs");
  revalidatePath(`/programs/${program.id}`);
  revalidatePath("/");
  revalidatePath("/workouts");
  revalidatePath(`/workout/${workoutId}/summary`);
  return { ok: true };
}

export type ChangeGymResult =
  | { ok: true; gymId: string; updates: Record<string, GymExerciseUpdate> }
  | { ok: false; error: string };

/**
 * "Змінити зал" на екрані тренування: workouts.gym_id → новий зал і нові
 * історія / крок вправ (тренажери й блоки рахуються окремо в кожному залі).
 * Рядка тренування ще може не бути (почато без мережі) — тоді зал запише
 * createWorkout із черги синхронізації. Завершене тренування не змінюється.
 */
export async function changeWorkoutGym(
  workoutId: string,
  gymId: string,
  exerciseIds: string[],
): Promise<ChangeGymResult> {
  const { supabase, userId } = await requireUser();
  if (!idSchema.safeParse(workoutId).success) return { ok: false, error: "workoutNotFound" };
  if (!idSchema.safeParse(gymId).success) return { ok: false, error: "gymNotFound" };
  const ids = z.array(z.guid()).max(100).safeParse(exerciseIds);
  if (!ids.success) return { ok: false, error: "workoutPlanInvalid" };

  try {
    const ctx = await loadGyms(supabase, userId);
    if (!ctx.gyms.some((g) => g.id === gymId)) return { ok: false, error: "gymNotFound" };

    const { error } = await supabase
      .from("workouts")
      .update({ gym_id: gymId })
      .eq("id", workoutId)
      .eq("user_id", userId)
      .eq("status", "in_progress");
    if (error) throw error;

    const updates = await loadExercisesForGym(supabase, ctx, ids.data, gymId);
    return { ok: true, gymId, updates };
  } catch (error) {
    console.error("changeWorkoutGym", error);
    return { ok: false, error: "gymSaveFailed" };
  }
}
