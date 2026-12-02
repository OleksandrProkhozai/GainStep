import { describe, expect, it } from "vitest";

import {
  adaptProgramPayload,
  draftTargetsFor,
  goalChanges,
  isLowerBodyCompound,
  targetsFor,
  type AdaptableProgram,
} from "../training/goal-profile";
import { saveProgramSchema } from "../programs/schema";
import { defaultProgressMetric, metricPoints, topExercises } from "../dashboard/progress-card";
import { buildExerciseHistories } from "../progress/derive";

const BENCH = { isCompound: true, muscleGroup: "chest", name: "Bench Press" };
const SQUAT = { isCompound: true, muscleGroup: "quads", name: "Back Squat" };
const DEADLIFT = { isCompound: true, muscleGroup: "back", name: "Deadlift" };
const CURL = { isCompound: false, muscleGroup: "biceps", name: "Barbell Curl" };
const LEG_EXT = { isCompound: false, muscleGroup: "quads", name: "Leg Extension" };

describe("targetsFor — параметри вправи за ціллю", () => {
  it("strength: базова 4 × 3–6, 3:00", () => {
    expect(targetsFor("strength", BENCH)).toEqual({ target_sets: 4, rep_min: 3, rep_max: 6, rest_seconds: 180 });
  });

  it("strength: ноги й станова — відпочинок 4:00", () => {
    expect(targetsFor("strength", SQUAT).rest_seconds).toBe(240);
    expect(targetsFor("strength", DEADLIFT).rest_seconds).toBe(240);
    expect(targetsFor("strength", { ...DEADLIFT, name: "Станова тяга" }).rest_seconds).toBe(240);
  });

  it("strength: ізолююча 3 × 8–12, 1:30 (і на ноги теж)", () => {
    const iso = { target_sets: 3, rep_min: 8, rep_max: 12, rest_seconds: 90 };
    expect(targetsFor("strength", CURL)).toEqual(iso);
    expect(targetsFor("strength", LEG_EXT)).toEqual(iso);
  });

  it("hypertrophy: базова 3 × 6–10, 2:30; ізолююча 3 × 10–15, 1:15", () => {
    expect(targetsFor("hypertrophy", SQUAT)).toEqual({ target_sets: 3, rep_min: 6, rep_max: 10, rest_seconds: 150 });
    expect(targetsFor("hypertrophy", CURL)).toEqual({ target_sets: 3, rep_min: 10, rep_max: 15, rest_seconds: 75 });
  });

  it("ціль не задана — як hypertrophy", () => {
    for (const ex of [BENCH, SQUAT, CURL]) {
      expect(targetsFor(null, ex)).toEqual(targetsFor("hypertrophy", ex));
      expect(targetsFor(undefined, ex)).toEqual(targetsFor("hypertrophy", ex));
    }
  });

  it("draftTargetsFor — ті самі значення в полях клієнта", () => {
    expect(draftTargetsFor("strength", SQUAT)).toEqual({ targetSets: 4, repMin: 3, repMax: 6, restSeconds: 240 });
  });

  it("isLowerBodyCompound", () => {
    expect(isLowerBodyCompound(SQUAT)).toBe(true);
    expect(isLowerBodyCompound(DEADLIFT)).toBe(true);
    expect(isLowerBodyCompound(BENCH)).toBe(false);
    expect(isLowerBodyCompound(LEG_EXT)).toBe(false);
    expect(isLowerBodyCompound({ isCompound: true, muscleGroup: "back", name: null })).toBe(false);
  });
});

const program: AdaptableProgram = {
  name: " Full Body ",
  days: [
    {
      id: "00000000-0000-4000-8000-000000000001",
      name: "Day A",
      exercises: [
        {
          id: "00000000-0000-4000-8000-0000000000a1",
          exercise_id: "00000000-0000-4000-8000-0000000000e1",
          target_sets: 3,
          rep_min: 8,
          rep_max: 12,
          rest_seconds: 120,
          transition_rest_seconds: 300,
          exercise: SQUAT,
        },
        {
          id: "00000000-0000-4000-8000-0000000000a2",
          exercise_id: "00000000-0000-4000-8000-0000000000e2",
          target_sets: 3,
          rep_min: 8,
          rep_max: 12,
          rest_seconds: 90,
          transition_rest_seconds: null,
          exercise: CURL,
        },
      ],
    },
  ],
};

describe("adaptProgramPayload — payload save_program під ціль", () => {
  it("змінює лише підходи, повторення й відпочинок; id і перехід — як були", () => {
    const payload = adaptProgramPayload(program, "strength");
    expect(payload).toEqual({
      name: "Full Body",
      days: [
        {
          id: program.days[0].id,
          name: "Day A",
          exercises: [
            {
              id: program.days[0].exercises[0].id,
              exercise_id: program.days[0].exercises[0].exercise_id,
              target_sets: 4,
              rep_min: 3,
              rep_max: 6,
              rest_seconds: 240,
              transition_rest_seconds: 300,
            },
            {
              id: program.days[0].exercises[1].id,
              exercise_id: program.days[0].exercises[1].exercise_id,
              target_sets: 3,
              rep_min: 8,
              rep_max: 12,
              rest_seconds: 90,
              transition_rest_seconds: null,
            },
          ],
        },
      ],
    });
    // Той самий payload проходить серверну валідацію save_program.
    expect(saveProgramSchema.safeParse(payload).success).toBe(true);
  });
});

describe("goalChanges — перелік змін для діалогу", () => {
  const rows = program.days[0].exercises;

  it("strength: змінюється лише присід (ізолююча вже 3 × 8–12, 1:30)", () => {
    const changes = goalChanges(rows, "strength");
    expect(changes).toHaveLength(1);
    expect(changes[0].row).toBe(rows[0]);
    expect(changes[0].from).toEqual({ target_sets: 3, rep_min: 8, rep_max: 12, rest_seconds: 120 });
    expect(changes[0].to).toEqual({ target_sets: 4, rep_min: 3, rep_max: 6, rest_seconds: 240 });
  });

  it("hypertrophy: змінюються обидві", () => {
    expect(goalChanges(rows, "hypertrophy")).toHaveLength(2);
  });

  it("програма вже під ціль — змін немає", () => {
    const adapted = rows.map((r) => ({ ...r, ...targetsFor("hypertrophy", r.exercise) }));
    expect(goalChanges(adapted, "hypertrophy")).toEqual([]);
  });
});

describe("картка «Ваш прогрес» — показник за ціллю", () => {
  it("strength → 1ПМ, hypertrophy → тоннаж, без цілі → 1ПМ", () => {
    expect(defaultProgressMetric("strength")).toBe("e1rm");
    expect(defaultProgressMetric("hypertrophy")).toBe("volume");
    expect(defaultProgressMetric(null)).toBe("e1rm");
  });

  it("тоннаж тренування: Σ вага × повторення", () => {
    const NOW = Date.parse("2026-12-02T12:00:00Z");
    const set = (workoutId: string, startedAt: string, weight: number, reps: number) => ({
      exerciseId: "bench",
      exerciseName: "Bench",
      workoutId,
      startedAt,
      weight,
      reps,
    });
    const histories = buildExerciseHistories([
      set("w1", "2026-11-20T10:00:00Z", 60, 10),
      set("w1", "2026-11-20T10:00:00Z", 60, 8),
      set("w2", "2026-11-27T10:00:00Z", 62.5, 10),
    ]);
    expect(histories[0].sessions.map((s) => s.volume)).toEqual([1080, 625]);
    const [bench] = topExercises(histories, "1M", 3, NOW);
    expect(metricPoints(bench, "volume").map((p) => p.value)).toEqual([1080, 625]);
    expect(metricPoints(bench, "e1rm").map((p) => p.value)).toEqual(bench.points.map((p) => p.e1rm));
  });
});
