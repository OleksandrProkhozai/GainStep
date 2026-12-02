import type { SupabaseClient } from "@supabase/supabase-js";
import { DELOAD_SESSIONS, historyBest, withCompletedSets, type PersonalBest, type Session } from "@/lib/progression";
import type { Database } from "@/types/database.types";
import { getTemplateNames, templateName } from "@/lib/programs/template-names";
import { findGym, loadGyms, type GymContext } from "@/lib/gyms/queries";
import {
  exerciseIncrement,
  gymDependent,
  gymScope,
  inGymScope,
  resolveGymId,
  sessionsForGym,
  type Gym,
  type GymScope,
} from "@/lib/gyms/rules";
import { groupSessionRows, type SessionRow } from "./history";
import { parsePlan } from "./plan";
import { progressionTuning, type ExperienceLevel } from "@/lib/training/experience-profile";
import type { ExerciseSession } from "./records";
import {
  ADDED_EXERCISE_DEFAULTS,
  type Equipment,
  type MuscleGroup,
  type OtherGymHint,
  type SavedSet,
  type WorkoutExercise,
  type WorkoutInit,
} from "./types";

type Client = SupabaseClient<Database>;

/**
 * Скільки останніх тренувань вправи передаємо на клієнт — стільки, скільки
 * потрібно правилу розвантаження (DELOAD_SESSIONS невдалих поспіль).
 */
const RECENT_SESSIONS = DELOAD_SESSIONS;
/** Верхня межа рядків історії (рекорди рахуються в цих межах). */
const HISTORY_ROWS_LIMIT = 5000;

export type ExerciseHistory = {
  history: Session[];
  best: PersonalBest | null;
  /** Тренажер без історії в цьому залі — останнє тренування в іншому (орієнтир). */
  elsewhere?: OtherGymHint | null;
};

/** Зріз історії «на момент» тренування (для підсумку старого тренування). */
export type HistoryCutoff = {
  /** Лише тренування, що почалися не пізніше (started_at ≤). */
  startedAtOrBefore: string;
  /** Тренування, яке з історії виключаємо (саме поточне); без нього — нічого не виключаємо. */
  excludeWorkoutId?: string;
};

/** Сесії вправ + обладнання кожної вправи (для правил залів). */
export interface SessionData {
  sessions: Map<string, ExerciseSession[]>;
  equipment: Map<string, string>;
}

/**
 * Завершені тренування кожної вправи з набору — одним запитом (без N+1),
 * разом із залом тренування й обладнанням вправи. Працює і з серверним,
 * і з браузерним клієнтом: доступ до чужих тренувань відсікає RLS.
 * Тренування — від найновішого, підходи — за номером.
 * `cutoff` — лише історія ДО заданого тренування (екран підсумку).
 */
export async function loadSessionData(
  supabase: Client,
  exerciseIds: string[],
  cutoff?: HistoryCutoff,
): Promise<SessionData> {
  if (exerciseIds.length === 0) return { sessions: new Map(), equipment: new Map() };

  let query = supabase
    .from("workout_sets")
    .select(
      "exercise_id, workout_id, set_number, weight, reps, is_completed, workouts!inner ( started_at, status, gym_id ), exercise:exercises ( equipment )",
    )
    .in("exercise_id", exerciseIds)
    .eq("workouts.status", "completed");
  if (cutoff) {
    query = query.lte("workouts.started_at", cutoff.startedAtOrBefore);
    if (cutoff.excludeWorkoutId) query = query.neq("workout_id", cutoff.excludeWorkoutId);
  }
  const { data, error } = await query
    .order("workouts(started_at)", { ascending: false })
    .limit(HISTORY_ROWS_LIMIT);
  if (error) throw error;

  const equipment = new Map<string, string>();
  const rows: SessionRow[] = data.map((row) => {
    if (row.exercise) equipment.set(row.exercise_id, row.exercise.equipment);
    return {
      exerciseId: row.exercise_id,
      workoutId: row.workout_id,
      startedAt: row.workouts.started_at,
      gymId: row.workouts.gym_id,
      setNumber: row.set_number,
      weight: Number(row.weight),
      reps: row.reps,
      isCompleted: row.is_completed,
    };
  });
  return { sessions: groupSessionRows(rows), equipment };
}

/** Сесії лише поточного залу: тренажери й блоки — фільтр, інші — усі зали. */
export function scopeSessions(data: SessionData, scope: GymScope | null | undefined): Map<string, ExerciseSession[]> {
  if (!scope) return data.sessions;
  const result = new Map<string, ExerciseSession[]>();
  for (const [exerciseId, list] of data.sessions) {
    const scoped = sessionsForGym(list, data.equipment.get(exerciseId), scope);
    if (scoped.length > 0) result.set(exerciseId, scoped);
  }
  return result;
}

/**
 * Завершені тренування кожної вправи з набору. `scope` — зал: для
 * тренажерів і блоків лишаються тренування лише цього залу (gym_id = null
 * — перший зал), вільні ваги — з усіх залів. Без scope — усі зали.
 */
export async function loadExerciseSessions(
  supabase: Client,
  exerciseIds: string[],
  cutoff?: HistoryCutoff,
  scope?: GymScope | null,
): Promise<Map<string, ExerciseSession[]>> {
  return scopeSessions(await loadSessionData(supabase, exerciseIds, cutoff), scope);
}

/**
 * Тренування вправ → два останні (від найновішого) + найкращі показники за всю історію.
 * Історія — по вправі з УСІХ завершених тренувань (незалежно від програми);
 * тренування, де вправу пропустили (жодного виконаного підходу), відкидаються
 * ДО обрізання до двох, а невиконані підходи — прибираються ("Минулого разу").
 */
export function toExerciseHistory(
  sessions: Map<string, ExerciseSession[]>,
  /** Обладнання вправ — потрібне лише разом зі scope. */
  equipment?: ReadonlyMap<string, string>,
  /** Зал: тренажери й блоки — лише його тренування (gyms/rules.ts). */
  scope?: GymScope | null,
) {
  const result = new Map<string, ExerciseHistory>();
  for (const [exerciseId, all] of sessions) {
    const eq = equipment?.get(exerciseId);
    const list = sessionsForGym(all, eq, scope);
    const history = withCompletedSets(list).slice(0, RECENT_SESSIONS);
    let elsewhere: OtherGymHint | null = null;
    // Тренажер без історії в цьому залі — останнє тренування деінде як орієнтир.
    if (scope && gymDependent(eq) && history.length === 0) {
      // Сесії — від найновішої: перша з виконаним підходом в іншому залі.
      const last = all.find((s) => !inGymScope(s, eq, scope) && s.sets.some((x) => x.isCompleted));
      if (last) {
        elsewhere = {
          gymId: resolveGymId(last.gymId, scope.defaultGymId),
          sets: last.sets.filter((x) => x.isCompleted),
        };
      }
    }
    result.set(exerciseId, { history, best: historyBest(list), elsewhere });
  }
  return result;
}

/**
 * Історія ЗАВЕРШЕНИХ тренувань для набору вправ — одним запитом (без N+1):
 * для кожної вправи два останні тренування і найкращі показники за всю історію.
 */
export async function loadExerciseHistory(
  supabase: Client,
  exerciseIds: string[],
  cutoff?: HistoryCutoff,
  /** Зал: тренажери й блоки — лише його історія (gyms/rules.ts). */
  scope?: GymScope | null,
): Promise<Map<string, ExerciseHistory>> {
  const data = await loadSessionData(supabase, exerciseIds, cutoff);
  return toExerciseHistory(data.sessions, data.equipment, scope);
}

type ExerciseRow = {
  id: string;
  name: string;
  name_uk: string | null;
  muscle_group: MuscleGroup;
  equipment: Equipment;
  weight_increment: number;
  image_path: string | null;
  owner_id: string | null;
  is_compound: boolean;
};

/** Рядок exercises + параметри дня → вправа тренування (поки без історії). */
export function toWorkoutExercise(
  exercise: ExerciseRow,
  params: Pick<WorkoutExercise, "targetSets" | "repMin" | "repMax" | "restSeconds"> &
    Partial<Pick<WorkoutExercise, "transitionRestSeconds" | "source">>,
  history?: ExerciseHistory,
  /** Зал тренування: крок тренажерів і блоків — gyms.machine_increment. */
  gym?: Pick<Gym, "machineIncrement"> | null,
  /** Досвід користувача — профіль прогресії (experience-profile.ts). */
  experience?: ExperienceLevel | null,
): WorkoutExercise {
  return {
    exerciseId: exercise.id,
    name: exercise.name,
    nameUk: exercise.name_uk,
    muscleGroup: exercise.muscle_group,
    equipment: exercise.equipment,
    increment: exerciseIncrement(
      { equipment: exercise.equipment, weightIncrement: Number(exercise.weight_increment) },
      gym,
    ),
    imagePath: exercise.image_path,
    custom: exercise.owner_id !== null,
    isCompound: exercise.is_compound,
    transitionRestSeconds: null,
    ...params,
    history: history?.history ?? [],
    best: history?.best ?? null,
    otherGym: history?.elsewhere ?? null,
    ...progressionTuning(experience, {
      isCompound: exercise.is_compound,
      muscleGroup: exercise.muscle_group,
      name: exercise.name,
    }),
  };
}

const EXERCISE_COLUMNS = "id, name, name_uk, muscle_group, equipment, weight_increment, image_path, owner_id, is_compound";

/** День активної програми, готовий до старту тренування без мережі. */
export interface OfflineKitDay {
  id: string;
  name: string;
  /** Вправи дня з історією (підказки ваги, "Минулого разу"). */
  exercises: WorkoutExercise[];
}

/** Активна програма для офлайн-старту (кешується на клієнті після дашборда). */
export interface OfflineKit {
  programId: string;
  programName: string;
  days: OfflineKitDay[];
  /** Активний зал на момент збирання: історія й крок тренажерів — для нього. */
  gymId?: string | null;
  /** Зали користувача (назви й кроки для екрана тренування без мережі). */
  gyms?: Gym[];
  /** Коли зібрано, ISO. */
  loadedAt: string;
}

/**
 * Активна програма з днями, вправами та історією — щоб тренування можна
 * було почати без мережі. Історія — одним запитом для всіх вправ програми.
 */
export async function loadOfflineKit(
  supabase: Client,
  userId: string,
  locale = "en",
  /** Досвід користувача — профіль прогресії вправ. */
  experience?: ExperienceLevel | null,
): Promise<OfflineKit | null> {
  const [profileRes, templateNames, gymCtx] = await Promise.all([
    supabase
      .from("profiles")
      .select(
        `program:programs!profiles_active_program_id_fkey (
           id, name,
           program_days ( id, name, position,
             program_exercises ( position, target_sets, rep_min, rep_max, rest_seconds, transition_rest_seconds,
               exercise:exercises ( ${EXERCISE_COLUMNS} ) ) )
         )`,
      )
      .eq("id", userId)
      .maybeSingle(),
    getTemplateNames(supabase),
    loadGyms(supabase, userId),
  ]);
  if (profileRes.error) throw profileRes.error;
  const program = profileRes.data?.program;
  if (!program) return null;

  const days = [...program.program_days].sort((a, b) => a.position - b.position);
  const exerciseIds = new Set<string>();
  for (const d of days) for (const pe of d.program_exercises) if (pe.exercise) exerciseIds.add(pe.exercise.id);
  const scope = gymScope(gymCtx.gyms, gymCtx.activeId);
  const gym = findGym(gymCtx, gymCtx.activeId);
  const history = await loadExerciseHistory(supabase, [...exerciseIds], undefined, scope);

  return {
    programId: program.id,
    programName: templateName(program.name, templateNames, locale),
    gymId: scope?.gymId ?? null,
    gyms: gymCtx.gyms,
    loadedAt: new Date().toISOString(),
    days: days.map((d) => {
      const seen = new Set<string>();
      const exercises: WorkoutExercise[] = [];
      for (const pe of [...d.program_exercises].sort((a, b) => a.position - b.position)) {
        if (!pe.exercise || seen.has(pe.exercise.id)) continue;
        seen.add(pe.exercise.id);
        exercises.push(
          toWorkoutExercise(
            pe.exercise,
            {
              targetSets: pe.target_sets,
              repMin: pe.rep_min,
              repMax: pe.rep_max,
              restSeconds: pe.rest_seconds,
              transitionRestSeconds: pe.transition_rest_seconds,
              source: "program",
            },
            history.get(pe.exercise.id),
            gym,
            experience,
          ),
        );
      }
      return { id: d.id, name: templateName(d.name, templateNames, locale), exercises };
    }),
  };
}

export type LoadWorkoutResult =
  | { kind: "ok"; data: WorkoutInit }
  | { kind: "not-found" }
  | { kind: "completed" };

/**
 * Дані екрана активного тренування. Дві хвилі запитів:
 *  1) тренування з днем програми та його вправами, уже збережені
 *     підходи цього тренування (одиниці — з useUnit() на клієнті);
 *  2) історія завершених тренувань для всіх вправ — одним запитом.
 */
export async function loadWorkout(
  supabase: Client,
  workoutId: string,
  userId: string,
  /** Мова стандартних назв шаблонів (назва тренування, програми). */
  locale = "en",
  /** Досвід користувача — профіль прогресії вправ. */
  experience?: ExperienceLevel | null,
): Promise<LoadWorkoutResult> {
  const [workoutRes, setsRes, templateNames, gymCtx] = await Promise.all([
    supabase
      .from("workouts")
      .select(
        `id, name, status, started_at, last_activity_at, notes, exercise_plan, gym_id,
         program_day:program_days (
           name,
           program:programs ( name ),
           program_exercises ( position, target_sets, rep_min, rep_max, rest_seconds, transition_rest_seconds,
             exercise:exercises ( ${EXERCISE_COLUMNS} ) )
         )`,
      )
      .eq("id", workoutId)
      .eq("user_id", userId)
      .maybeSingle(),
    supabase
      .from("workout_sets")
      .select(
        `exercise_id, exercise_position, set_number, weight, reps, is_completed, completed_at,
         exercise:exercises ( ${EXERCISE_COLUMNS} )`,
      )
      .eq("workout_id", workoutId)
      .order("exercise_position")
      .order("set_number"),
    getTemplateNames(supabase),
    loadGyms(supabase, userId),
  ]);
  if (workoutRes.error) throw workoutRes.error;
  if (setsRes.error) throw setsRes.error;

  const workout = workoutRes.data;
  if (!workout) return { kind: "not-found" };
  if (workout.status === "completed") return { kind: "completed" };
  const programName = workout.program_day?.program?.name;
  // Зал тренування (null → перший): історія тренажерів і їхній крок — для нього.
  const scope = gymScope(gymCtx.gyms, workout.gym_id);
  const gym = findGym(gymCtx, scope?.gymId);

  // Склад тренування: workouts.exercise_plan (додані / прибрані вправи), а для
  // старих тренувань без нього — вправи дня (за position). В обох випадках
  // дописуємо вправи, що мають підходи, але відсутні в складі (склад ще не
  // встиг синхронізуватися з іншого пристрою). Одна вправа — один раз.
  const plan = parsePlan(workout.exercise_plan);
  const dayExercises = [...(workout.program_day?.program_exercises ?? [])].sort(
    (a, b) => a.position - b.position,
  );
  const dayById = new Map(
    dayExercises.filter((pe) => pe.exercise).map((pe) => [pe.exercise!.id, pe]),
  );

  type Planned = { exerciseId: string; params: Parameters<typeof toWorkoutExercise>[1] };
  const planned: Planned[] = [];
  const seen = new Set<string>();
  const push = (item: Planned) => {
    if (seen.has(item.exerciseId)) return;
    seen.add(item.exerciseId);
    planned.push(item);
  };

  if (plan) {
    for (const p of plan) {
      push({
        exerciseId: p.exercise_id,
        params: {
          targetSets: p.target_sets,
          repMin: p.rep_min,
          repMax: p.rep_max,
          restSeconds: p.rest_seconds,
          transitionRestSeconds: dayById.get(p.exercise_id)?.transition_rest_seconds ?? null,
          source: p.source,
        },
      });
    }
  } else {
    for (const pe of dayExercises) {
      if (!pe.exercise) continue;
      push({
        exerciseId: pe.exercise.id,
        params: {
          targetSets: pe.target_sets,
          repMin: pe.rep_min,
          repMax: pe.rep_max,
          restSeconds: pe.rest_seconds,
          transitionRestSeconds: pe.transition_rest_seconds,
          source: "program",
        },
      });
    }
  }
  for (const s of setsRes.data) {
    if (!s.exercise) continue;
    push({ exerciseId: s.exercise.id, params: { ...ADDED_EXERCISE_DEFAULTS, source: "added" } });
  }

  // Рядки exercises: з дня й з підходів уже є, решту (додані вправи без
  // підходів) — окремим запитом, паралельно з історією.
  const rows = new Map<string, ExerciseRow>();
  for (const pe of dayExercises) if (pe.exercise) rows.set(pe.exercise.id, pe.exercise);
  for (const s of setsRes.data) if (s.exercise) rows.set(s.exercise.id, s.exercise);
  const missing = [...seen].filter((id) => !rows.has(id));

  const [history, missingRes] = await Promise.all([
    loadExerciseHistory(supabase, [...seen], undefined, scope),
    missing.length > 0
      ? supabase.from("exercises").select(EXERCISE_COLUMNS).in("id", missing)
      : Promise.resolve({ data: [] as ExerciseRow[], error: null }),
  ]);
  if (missingRes.error) throw missingRes.error;
  for (const row of missingRes.data ?? []) rows.set(row.id, row);

  // Вправа, яку видалили з бібліотеки, з складу випадає.
  const ordered = planned.flatMap((p) => {
    const exercise = rows.get(p.exerciseId);
    return exercise ? [{ exercise, params: p.params }] : [];
  });

  const savedSets: SavedSet[] = setsRes.data.map((s) => ({
    exerciseId: s.exercise_id,
    setNumber: s.set_number,
    weightKg: Number(s.weight),
    reps: s.reps,
    isCompleted: s.is_completed,
    completedAt: s.completed_at,
  }));

  return {
    kind: "ok",
    data: {
      workoutId: workout.id,
      name: templateName(workout.name, templateNames, locale),
      programName: programName ? templateName(programName, templateNames, locale) : null,
      startedAt: workout.started_at,
      lastActivityAt: workout.last_activity_at,
      notes: workout.notes ?? "",
      exercises: ordered.map((o) =>
        toWorkoutExercise(o.exercise, o.params, history.get(o.exercise.id), gym, experience),
      ),
      savedSets,
      planStored: plan !== null,
      gymId: scope?.gymId ?? null,
      gyms: gymCtx.gyms,
    },
  };
}

/** Що змінюється у вправи тренування при зміні залу. */
export type GymExerciseUpdate = Pick<WorkoutExercise, "increment" | "history" | "best" | "otherGym">;

/**
 * "Змінити зал" на екрані тренування: історія, рекорди і крок вправ для
 * іншого залу. Перераховуються лише тренажери й блоки — вільні ваги від
 * залу не залежать, але повертаються теж (однаково для всіх залів).
 */
export async function loadExercisesForGym(
  supabase: Client,
  ctx: GymContext,
  exerciseIds: string[],
  gymId: string,
): Promise<Record<string, GymExerciseUpdate>> {
  if (exerciseIds.length === 0) return {};
  const scope = gymScope(ctx.gyms, gymId);
  const gym = findGym(ctx, scope?.gymId);
  const [rowsRes, history] = await Promise.all([
    supabase.from("exercises").select("id, equipment, weight_increment").in("id", exerciseIds),
    loadExerciseHistory(supabase, exerciseIds, undefined, scope),
  ]);
  if (rowsRes.error) throw rowsRes.error;
  const result: Record<string, GymExerciseUpdate> = {};
  for (const row of rowsRes.data) {
    const h = history.get(row.id);
    result[row.id] = {
      increment: exerciseIncrement({ equipment: row.equipment, weightIncrement: Number(row.weight_increment) }, gym),
      history: h?.history ?? [],
      best: h?.best ?? null,
      otherGym: h?.elsewhere ?? null,
    };
  }
  return result;
}
