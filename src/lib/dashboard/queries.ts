import type { SupabaseClient } from "@supabase/supabase-js";
import { localizedName } from "@/lib/i18n/names";
import { getTemplateNames, templateName } from "@/lib/programs/template-names";
import { addDays, startOfWeek, toDayKey } from "@/lib/dates";
import { sessionVolume } from "@/lib/metrics";
import { isPureBodyweight, suggestNextWeight, type Suggestion } from "@/lib/progression";
import { progressionIncrementKg, type WeightUnit } from "@/lib/units";
import { listMyPrograms } from "@/lib/programs/active";
import { loadSessionData, scopeSessions } from "@/lib/workout/queries";
import { groupSessionRows } from "@/lib/workout/history";
import { ADDED_EXERCISE_DEFAULTS } from "@/lib/workout/types";
import { progressionTuning, type ExperienceLevel } from "@/lib/training/experience-profile";
import { activeScope, findGym, loadGyms } from "@/lib/gyms/queries";
import { defaultGym, exerciseIncrement, sessionsForGym, splitByGym, type Gym, type GymScope } from "@/lib/gyms/rules";
import { countPRExercisesInWorkouts, type ExerciseSession } from "@/lib/workout/records";
import { getAllCompletedSets } from "@/lib/progress/queries";
import { buildExerciseHistories, type ProgressSet } from "@/lib/progress/derive";
import { PERIOD_DAYS, type TopExerciseInput } from "./progress-card";
import { finishStaleWorkouts } from "@/lib/workout/auto-finish-server";
import type { Database } from "@/types/database.types";

type Client = SupabaseClient<Database>;

/** Вправа для картки "Ваш прогрес": історія за рік + рекомендація на наступне тренування. */
export type ProgressExercise = TopExerciseInput & {
  /** suggestNextWeight для активного залу; null — рекомендації немає. */
  next: Pick<Suggestion, "action" | "weight"> | null;
};

/** Рекомендація алгоритму для вправи сьогоднішнього дня (картка "Smart progression"). */
export type SmartSuggestion = {
  exerciseId: string;
  name: string;
  /** Група м'язів — для мініатюри. */
  muscleGroup?: string;
  repMin: number;
  repMax: number;
  suggestion: Suggestion;
};

export type DashboardData = {
  /** Активна програма; null — її немає (наприклад, видалили): шаблон не підставляємо. */
  program: { id: string; name: string } | null;
  /** Власні програми — порожній стан «Виберіть активну програму». */
  myPrograms: { id: string; name: string }[];
  today: { id: string; name: string } | null;
  /** Незавершене тренування (кнопка "Continue workout"). */
  activeWorkout: { id: string; name: string } | null;
  /** prs — кількість вправ з рекордом у тренуваннях тижня. */
  week: { volumeKg: number; workouts: number; prs: number };
  /** Вправи сьогоднішнього дня з рекомендацією (без 'none'), у порядку дня. */
  smartProgression: SmartSuggestion[];
  streakWeeks: number;
  /** Вправи з вагою за останній рік; топ за періодом рахує клієнт (topExercises). */
  progressExercises: ProgressExercise[];
};

/** Скільки завершених тренувань читаємо для "сьогоднішнього дня" і серії. */
const RECENT_WORKOUTS_LIMIT = 500;
/** Графік показує максимум рік. */
const PROGRESS_DAYS = PERIOD_DAYS["1Y"];

/**
 * Усі дані дашборду, без N+1:
 *  1) профіль з активною програмою, днями й вправами + завершені тренування;
 *  2) паралельно: графік прогресу і ланцюжок «підходи поточного тижня →
 *     історія (одним запитом) для вправ тижня та сьогоднішнього дня».
 *     З історії рахуються рекомендації ("Smart progression") і рекорди тижня.
 */
export async function getDashboardData(
  supabase: Client,
  userId: string,
  now = new Date(),
  /** Мова назв системних вправ (name_uk). */
  locale = "en",
  /** Одиниці користувача — крок прогресії (lb: 5 lb). */
  unit: WeightUnit = "kg",
  /** Досвід користувача — профіль прогресії рекомендацій. */
  experience?: ExperienceLevel | null,
): Promise<DashboardData> {
  // Забуте тренування завершується до пошуку активного (банер "Continue workout").
  await finishStaleWorkouts(supabase, userId, now.getTime());
  const [profileRes, workoutsRes, activeRes, templateNames, myPrograms, gymCtx] = await Promise.all([
    supabase
      .from("profiles")
      .select(
        `program:programs!profiles_active_program_id_fkey (
           id, name,
           program_days ( id, name, position,
             program_exercises ( position, exercise_id, target_sets, rep_min, rep_max,
               exercises ( name, name_uk, weight_increment, muscle_group, equipment, is_compound ) )
           )
         )`,
      )
      .eq("id", userId)
      .maybeSingle(),
    supabase
      .from("workouts")
      .select("id, program_day_id, started_at")
      .eq("user_id", userId)
      .eq("status", "completed")
      .order("started_at", { ascending: false })
      .limit(RECENT_WORKOUTS_LIMIT),
    supabase
      .from("workouts")
      .select("id, name")
      .eq("user_id", userId)
      .eq("status", "in_progress")
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    getTemplateNames(supabase),
    listMyPrograms(supabase, userId),
    loadGyms(supabase, userId),
  ]);
  // Підказки — для активного залу (тренажери й блоки рахуються окремо).
  const scope = activeScope(gymCtx);
  const gym = findGym(gymCtx, gymCtx.activeId);
  if (profileRes.error) throw profileRes.error;
  // Стандартні назви копій шаблонів і тренувань — мовою інтерфейсу.
  const tn = (name: string) => templateName(name, templateNames, locale);
  if (workoutsRes.error) throw workoutsRes.error;
  if (activeRes.error) throw activeRes.error;

  const profile = profileRes.data;
  const workouts = workoutsRes.data;
  const program = profile?.program ?? null;
  const days = [...(program?.program_days ?? [])].sort(
    (a, b) => a.position - b.position,
  );

  // --- Сьогоднішній день: наступний по колу після останнього тренування програми
  const todayDay = pickNextDay(days, workouts);

  // --- Тиждень і серія (тижні з понеділка, у поясі користувача)
  const currentWeek = startOfWeek(toDayKey(now));
  const weeksWithWorkouts = new Set<string>();
  const thisWeekIds: string[] = [];
  for (const w of workouts) {
    const week = startOfWeek(toDayKey(w.started_at));
    weeksWithWorkouts.add(week);
    if (week === currentWeek) thisWeekIds.push(w.id);
  }
  const streakWeeks = countWeekStreak(weeksWithWorkouts, currentWeek);

  // --- Вправи сьогоднішнього дня
  const todayExercises = [...(todayDay?.program_exercises ?? [])].sort(
    (a, b) => a.position - b.position,
  );
  const progressSince = new Date(
    now.getTime() - PROGRESS_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();

  const [weekData, progress] = await Promise.all([
    getWeekSets(supabase, thisWeekIds).then(async (weekSets) => {
      const ids = new Set([
        ...todayExercises.map((pe) => pe.exercise_id),
        ...weekSets.map((s) => s.exercise_id),
      ]);
      const data = await loadSessionData(supabase, [...ids]);
      return { weekSets, data };
    }),
    workouts.length > 0
      ? getAllCompletedSets(supabase, userId, locale, defaultGym(gymCtx.gyms)?.id ?? null, progressSince).then(
          (sets) => buildProgressExercises(sets, programRepRanges(days), scope, gym, unit, experience),
        )
      : Promise.resolve([]),
  ]);

  return {
    program: program ? { id: program.id, name: tn(program.name) } : null,
    myPrograms: myPrograms.map((p) => ({ id: p.id, name: tn(p.name) })),
    today: todayDay ? { id: todayDay.id, name: tn(todayDay.name) } : null,
    activeWorkout: activeRes.data ? { id: activeRes.data.id, name: tn(activeRes.data.name) } : null,
    week: {
      volumeKg: sessionVolume(weekData.weekSets),
      workouts: thisWeekIds.length,
      prs: countPRExercisesInWorkouts(
        perGymSessions(weekData.data.sessions, weekData.data.equipment, scope),
        new Set(thisWeekIds),
      ),
    },
    smartProgression: buildSmartProgression(
      todayExercises.map((pe) => ({
        exerciseId: pe.exercise_id,
        name: pe.exercises ? localizedName(pe.exercises, locale) : "—",
        muscleGroup: pe.exercises?.muscle_group,
        repMin: pe.rep_min,
        repMax: pe.rep_max,
        targetSets: pe.target_sets,
        increment: exerciseIncrement(
          { equipment: pe.exercises?.equipment, weightIncrement: Number(pe.exercises?.weight_increment ?? 2.5) },
          gym,
        ),
        equipment: pe.exercises?.equipment,
        ...progressionTuning(experience, {
          isCompound: pe.exercises?.is_compound,
          muscleGroup: pe.exercises?.muscle_group,
          name: pe.exercises?.name,
        }),
      })),
      scopeSessions(weekData.data, scope),
      unit,
    ),
    streakWeeks,
    progressExercises: progress,
  };
}

/**
 * Історії для підрахунку рекордів: вільні ваги — одна на вправу,
 * тренажери й блоки — окремо по кожному залу (рекорд у залі — відносно
 * історії цього залу).
 */
function perGymSessions(
  sessions: Map<string, ExerciseSession[]>,
  equipment: ReadonlyMap<string, string>,
  scope: GymScope | null,
): ExerciseSession[][] {
  if (!scope) return [...sessions.values()];
  return [...sessions.entries()].flatMap(([id, list]) =>
    splitByGym(list, equipment.get(id), scope.defaultGymId).map((g) => g.sessions),
  );
}

/**
 * "Сьогоднішній" день програми: наступний по колу після дня останнього
 * завершеного тренування цієї програми; без таких тренувань — перший день.
 * @param days дні програми, відсортовані за position
 * @param workouts завершені тренування від найновішого (досить тих, що з днями програми)
 */
export function pickNextDay<D extends { id: string }>(
  days: D[],
  workouts: { program_day_id: string | null }[],
): D | null {
  if (days.length === 0) return null;
  const dayIndexById = new Map(days.map((d, i) => [d.id, i]));
  const last = workouts.find(
    (w) => w.program_day_id !== null && dayIndexById.has(w.program_day_id),
  );
  return last ? days[(dayIndexById.get(last.program_day_id!)! + 1) % days.length] : days[0];
}

/**
 * Кількість тижнів поспіль із хоча б одним тренуванням. Рахуємо від
 * поточного тижня, а якщо в ньому ще не тренувались — від попереднього
 * (серія не обривається в понеділок зранку).
 */
export function countWeekStreak(weeks: Set<string>, currentWeek: string) {
  let week = weeks.has(currentWeek) ? currentWeek : addDays(currentWeek, -7);
  let streak = 0;
  while (weeks.has(week)) {
    streak++;
    week = addDays(week, -7);
  }
  return streak;
}

/**
 * Рекомендації алгоритму подвійної прогресії для вправ дня.
 * Вправи без історії ('none') пропускаються; порядок — як у дні.
 * @param sessions завершені тренування кожної вправи, від найновішого
 */
export function buildSmartProgression(
  exercises: {
    exerciseId: string;
    name: string;
    muscleGroup?: string;
    repMin: number;
    repMax: number;
    targetSets: number;
    increment: number;
    /** Обладнання вправи — тренажер / блок прив'язується до сітки кроку. */
    equipment?: string;
    /** Профіль досвіду (experience-profile.ts); немає — за замовчуванням. */
    incrementMultiplier?: number;
    confirmSessions?: number;
  }[],
  sessions: Map<string, ExerciseSession[]>,
  unit: WeightUnit = "kg",
): SmartSuggestion[] {
  const result: SmartSuggestion[] = [];
  const seen = new Set<string>();
  for (const ex of exercises) {
    if (seen.has(ex.exerciseId)) continue;
    seen.add(ex.exerciseId);
    const history = sessions.get(ex.exerciseId) ?? [];
    // Вправа з власною вагою — рекомендувати нічого (вага не змінюється).
    if (isPureBodyweight(ex.equipment, history)) continue;
    const suggestion = suggestNextWeight({
      history,
      repMin: ex.repMin,
      repMax: ex.repMax,
      targetSets: ex.targetSets,
      increment: progressionIncrementKg(ex.increment, unit),
      equipment: ex.equipment,
      ...(ex.incrementMultiplier !== undefined && { incrementMultiplier: ex.incrementMultiplier }),
      ...(ex.confirmSessions !== undefined && { confirmSessions: ex.confirmSessions }),
    });
    if (suggestion.action === "none") continue;
    result.push({
      exerciseId: ex.exerciseId,
      name: ex.name,
      muscleGroup: ex.muscleGroup,
      repMin: ex.repMin,
      repMax: ex.repMax,
      suggestion,
    });
  }
  return result;
}

/** Виконані підходи заданих (завершених) тренувань — для тоннажу і списку вправ тижня. */
async function getWeekSets(supabase: Client, workoutIds: string[]) {
  if (workoutIds.length === 0) return [];
  const { data, error } = await supabase
    .from("workout_sets")
    .select("exercise_id, weight, reps")
    .in("workout_id", workoutIds)
    .eq("is_completed", true);
  if (error) throw error;
  return data.map((s) => ({
    exercise_id: s.exercise_id,
    weight: Number(s.weight),
    reps: s.reps,
    isCompleted: true,
  }));
}

type RepRange = { repMin: number; repMax: number; targetSets: number };

/** Діапазони повторень вправ активної програми (перша поява вправи). */
function programRepRanges(
  days: readonly { program_exercises: readonly { exercise_id: string; rep_min: number; rep_max: number; target_sets: number }[] }[],
): Map<string, RepRange> {
  const ranges = new Map<string, RepRange>();
  for (const day of days) {
    for (const pe of day.program_exercises) {
      if (!ranges.has(pe.exercise_id)) {
        ranges.set(pe.exercise_id, { repMin: pe.rep_min, repMax: pe.rep_max, targetSets: pe.target_sets });
      }
    }
  }
  return ranges;
}

/**
 * Вправи картки "Ваш прогрес": історія 1ПМ по тренуваннях (buildExerciseHistories,
 * вправи без ваги відкинуто) і рекомендація на наступне тренування — тим самим
 * алгоритмом, що й "Smart progression" (діапазон з програми або типовий).
 */
export function buildProgressExercises(
  sets: readonly ProgressSet[],
  ranges: ReadonlyMap<string, RepRange>,
  scope: GymScope | null,
  gym: Pick<Gym, "machineIncrement"> | null,
  unit: WeightUnit = "kg",
  experience?: ExperienceLevel | null,
): ProgressExercise[] {
  const histories = buildExerciseHistories(sets);
  if (histories.length === 0) return [];

  // Підходи → тренування кожної вправи (від найновішого) для suggestNextWeight.
  const meta = new Map<string, { equipment?: string; increment: number }>();
  const grouped = groupSessionRows(
    sets.map((s, i) => {
      if (!meta.has(s.exerciseId)) {
        meta.set(s.exerciseId, { equipment: s.equipment, increment: s.weightIncrement ?? 2.5 });
      }
      return {
        exerciseId: s.exerciseId,
        workoutId: s.workoutId,
        startedAt: s.startedAt,
        gymId: s.gymId,
        setNumber: i,
        weight: s.weight,
        reps: s.reps,
        isCompleted: true,
      };
    }),
  );
  const sessions = new Map<string, ExerciseSession[]>();
  for (const [id, list] of grouped) sessions.set(id, sessionsForGym(list, meta.get(id)?.equipment, scope));

  const suggestions = buildSmartProgression(
    histories.map((h) => {
      const range = ranges.get(h.id) ?? ADDED_EXERCISE_DEFAULTS;
      const m = meta.get(h.id);
      return {
        exerciseId: h.id,
        name: h.name,
        repMin: range.repMin,
        repMax: range.repMax,
        targetSets: range.targetSets,
        increment: exerciseIncrement({ equipment: m?.equipment, weightIncrement: m?.increment ?? 2.5 }, gym),
        equipment: m?.equipment,
        ...progressionTuning(experience, { isCompound: h.isCompound, muscleGroup: h.muscleGroup, name: h.name }),
      };
    }),
    sessions,
    unit,
  );
  const next = new Map(suggestions.map((s) => [s.exerciseId, s.suggestion]));

  return histories.map((h) => {
    const suggestion = next.get(h.id);
    return {
      id: h.id,
      name: h.name,
      muscleGroup: h.muscleGroup,
      isCompound: h.isCompound,
      imagePath: h.imagePath,
      custom: h.custom,
      sessions: h.sessions,
      next: suggestion ? { action: suggestion.action, weight: suggestion.weight } : null,
    };
  });
}
