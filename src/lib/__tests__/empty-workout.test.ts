import { afterEach, describe, expect, it, vi } from "vitest";

import { pickNextDay } from "../dashboard/queries";
import { analyzeExerciseSessions, assembleWorkout, filterWorkouts, type RawHistoryWorkout } from "../history/derive";
import { buildTemplateNames, LEGACY_TEMPLATE_NAMES, templateName } from "../programs/template-names";
import { withTimeout } from "../supabase/timeout-fetch";
import { EMPTY_WORKOUT_NAME, emptyWorkoutName } from "../workout/empty";
import { ADDED_EXERCISE_DEFAULTS } from "../workout/types";
import { progressionParams } from "../workout/plan";
import { buildWorkoutSummary } from "../workout/summary";

// ───────────── Вільне тренування: назва ─────────────

describe("вільне тренування — назва мовою інтерфейсу", () => {
  const names = buildTemplateNames(LEGACY_TEMPLATE_NAMES);

  it("emptyWorkoutName: en / uk", () => {
    expect(emptyWorkoutName("en")).toBe("Empty workout");
    expect(emptyWorkoutName("uk")).toBe("Вільне тренування");
  });

  it("збережена англійська назва показується українською і навпаки (як назви шаблонів)", () => {
    expect(templateName(EMPTY_WORKOUT_NAME.name, names, "uk")).toBe("Вільне тренування");
    expect(templateName("Вільне тренування", names, "en")).toBe("Empty workout");
  });

  it("власна назва тренування не перекладається", () => {
    expect(templateName("Мій жим", names, "en")).toBe("Мій жим");
  });
});

// ───────────── pickNextDay ігнорує тренування без програми ─────────────

describe("pickNextDay — вільні тренування не зсувають день програми", () => {
  const days = [{ id: "a" }, { id: "b" }, { id: "c" }];

  it("найновіше — вільне (program_day_id = null): наступний після останнього дня програми", () => {
    const workouts = [{ program_day_id: null }, { program_day_id: null }, { program_day_id: "a" }];
    expect(pickNextDay(days, workouts)?.id).toBe("b");
  });

  it("лише вільні тренування — перший день програми", () => {
    expect(pickNextDay(days, [{ program_day_id: null }])?.id).toBe("a");
  });
});

// ───────────── Параметри прогресії без складу й дня ─────────────

describe("вільне тренування — параметри вправ", () => {
  it("без складу (exercise_plan = null) і без дня програми — значення доданої вправи", () => {
    const params = progressionParams(null, [])("bench");
    expect(params).toEqual({
      targetSets: ADDED_EXERCISE_DEFAULTS.targetSets,
      repMin: ADDED_EXERCISE_DEFAULTS.repMin,
      repMax: ADDED_EXERCISE_DEFAULTS.repMax,
    });
  });

  it("зі складом вільного тренування — параметри зі складу", () => {
    const plan = [{ exercise_id: "bench", target_sets: 4, rep_min: 6, rep_max: 10, rest_seconds: 120, source: "added" as const }];
    expect(progressionParams(plan, [])("bench")).toEqual({ targetSets: 4, repMin: 6, repMax: 10 });
  });
});

// ───────────── Підсумок ─────────────

describe("вільне тренування — підсумок", () => {
  it("рекомендація на наступний раз за історією вправи з усіх тренувань; порівняння з минулим днем немає", () => {
    const summary = buildWorkoutSummary({
      startedAt: "2026-11-27T10:00:00.000Z",
      finishedAt: "2026-11-27T10:40:00.000Z",
      exercises: [
        {
          exerciseId: "bench",
          name: "Bench",
          ...progressionParams(null, [])("bench"),
          increment: 2.5,
          history: [{ sets: [{ weight: 60, reps: 10, isCompleted: true }] }],
        },
      ],
      sets: [12, 12, 12].map((reps) => ({ exerciseId: "bench", weight: 60, reps, isCompleted: true })),
      previous: null,
    });
    expect(summary.setsDone).toBe(3);
    expect(summary.volumeChange).toBeNull();
    expect(summary.exercises[0].next).toMatchObject({ action: "increase", weight: 62.5, today: 60 });
  });
});

// ───────────── Історія ─────────────

describe("вільне тренування — історія", () => {
  const raw = (id: string, programId: string | null, name: string): RawHistoryWorkout => ({
    id,
    name,
    programId,
    programDayId: programId ? `${programId}-day` : null,
    startedAt: "2026-11-27T10:00:00.000Z",
    finishedAt: "2026-11-27T10:40:00.000Z",
    notes: null,
    dayKey: "2026-11-27",
    exercises: [
      {
        meta: { exerciseId: "bench", name: "Bench", nameUk: "Жим", muscleGroup: "chest", equipment: "barbell", imagePath: null, custom: false },
        sets: [{ setNumber: 1, weight: 60, reps: 10, isCompleted: true }],
      },
    ],
  });
  const analysis = new Map([
    ["bench", analyzeExerciseSessions([{ workoutId: "free", startedAt: "2026-11-27T10:00:00.000Z", sets: [{ weight: 60, reps: 10, isCompleted: true }] }])],
  ]);

  it("картка тренування без програми: назва замість дня, programId = null", () => {
    const w = assembleWorkout(raw("free", null, "Вільне тренування"), analysis);
    expect(w).toMatchObject({ name: "Вільне тренування", programId: null, programDayId: null });
    expect(w.exercises).toHaveLength(1);
  });

  it("фільтр за програмою вільне тренування не показує, без фільтра — показує; пошук за назвою знаходить", () => {
    const list = [
      assembleWorkout(raw("free", null, "Вільне тренування"), analysis),
      assembleWorkout(raw("prog", "p1", "Груди"), analysis),
    ];
    expect(filterWorkouts(list, { programId: "p1" }).map((w) => w.id)).toEqual(["prog"]);
    expect(filterWorkouts(list, {}).map((w) => w.id)).toEqual(["free", "prog"]);
    expect(filterWorkouts(list, { q: "вільне" }).map((w) => w.id)).toEqual(["free"]);
  });
});

// ───────────── Таймаут запитів ─────────────

describe("withTimeout", () => {
  afterEach(() => vi.restoreAllMocks());

  /** fetch, що відповідає лише після abort (як сервер, що не відповідає). */
  const hanging: typeof fetch = (_input, init) =>
    new Promise((_, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
    });

  it("обриває запит, що завис, помилкою таймауту", async () => {
    await expect(withTimeout(hanging, 20)("https://x.test/rest/v1/a")).rejects.toMatchObject({ name: "TimeoutError" });
  });

  it("власне скасування запиту теж діє", async () => {
    const controller = new AbortController();
    const pending = withTimeout(hanging, 10_000)("https://x.test/rest/v1/a", { signal: controller.signal });
    controller.abort(new DOMException("cancelled", "AbortError"));
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });

  it("швидка відповідь проходить без змін", async () => {
    const ok = withTimeout(async () => new Response("ok"), 1_000);
    await expect((await ok("https://x.test")).text()).resolves.toBe("ok");
  });
});
