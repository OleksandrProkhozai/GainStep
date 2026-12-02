import { describe, expect, it } from "vitest";

import { topExercises, type TopExerciseInput } from "../dashboard/progress-card";
import { buildExerciseHistories, type ExerciseSession, type ProgressSet } from "../progress/derive";
import { epley1RM } from "../metrics";

const NOW = Date.parse("2026-12-02T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

/** Тренування "N днів тому" з найкращим підходом weight × reps. */
const s = (daysAgo: number, weight: number, reps = 10): ExerciseSession => ({
  t: NOW - daysAgo * DAY,
  workingWeight: weight,
  bestSet: { weight, reps },
  e1rm: epley1RM(weight, reps),
  change: null,
});

const ex = (id: string, sessions: ExerciseSession[], extra: Partial<TopExerciseInput> = {}): TopExerciseInput => ({
  id,
  name: id,
  muscleGroup: "chest",
  sessions,
  ...extra,
});

const ids = (list: { id: string }[]) => list.map((e) => e.id);

describe("topExercises — сортування", () => {
  it("більше тренувань за період — вище", () => {
    const top = topExercises(
      [ex("curl", [s(3, 12)]), ex("bench", [s(20, 60), s(10, 62.5), s(2, 65)]), ex("row", [s(15, 50), s(5, 52.5)])],
      "1M",
      3,
      NOW,
    );
    expect(ids(top)).toEqual(["bench", "row", "curl"]);
    expect(top.map((e) => e.workouts)).toEqual([3, 2, 1]);
  });

  it("рівна кількість — базова вправа (is_compound) вище", () => {
    const top = topExercises(
      [
        ex("fly", [s(10, 20), s(1, 22)], { isCompound: false }),
        ex("squat", [s(12, 100), s(5, 105)], { isCompound: true }),
      ],
      "1M",
      3,
      NOW,
    );
    expect(ids(top)).toEqual(["squat", "fly"]);
  });

  it("рівна кількість і тип — новіше останнє тренування вище", () => {
    const top = topExercises(
      [
        ex("ohp", [s(20, 40), s(9, 42.5)], { isCompound: true }),
        ex("bench", [s(18, 60), s(2, 62.5)], { isCompound: true }),
      ],
      "1M",
      3,
      NOW,
    );
    expect(ids(top)).toEqual(["bench", "ohp"]);
  });

  it("повертає щонайбільше limit вправ", () => {
    const list = ["a", "b", "c", "d"].map((id) => ex(id, [s(1, 10)]));
    expect(topExercises(list, "1M", 3, NOW)).toHaveLength(3);
    expect(topExercises(list, "1M", 2, NOW)).toHaveLength(2);
  });
});

describe("topExercises — період", () => {
  const history = [
    // 1 тренування за місяць, 4 — за рік
    ex("deadlift", [s(300, 120), s(200, 130), s(100, 135), s(5, 140)]),
    // 2 тренування за місяць
    ex("bench", [s(20, 60), s(3, 62.5)]),
  ];

  it("рахує лише тренування вибраного періоду", () => {
    expect(ids(topExercises(history, "1M", 3, NOW))).toEqual(["bench", "deadlift"]);
    expect(ids(topExercises(history, "1Y", 3, NOW))).toEqual(["deadlift", "bench"]);
  });

  it("3 місяці — тренування 100 днів тому вже не враховується", () => {
    const top = topExercises(history, "3M", 3, NOW);
    expect(top.find((e) => e.id === "deadlift")?.workouts).toBe(1);
  });

  it("вправа без тренувань у періоді — не потрапляє в топ", () => {
    expect(ids(topExercises([ex("old", [s(200, 50)])], "1M", 3, NOW))).toEqual([]);
  });
});

describe("topExercises — порожні дані й власна вага", () => {
  it("порожня історія → порожній топ", () => {
    expect(topExercises([], "1M", 3, NOW)).toEqual([]);
  });

  it("тренування без ваги не рахуються", () => {
    const top = topExercises(
      [ex("pushup", [s(10, 0, 20), s(5, 0, 25), s(1, 0, 30)]), ex("bench", [s(2, 60)])],
      "1M",
      3,
      NOW,
    );
    expect(ids(top)).toEqual(["bench"]);
  });

  it("підтягування з обтяженням рахуються лише за тренування з вагою (дані з buildExerciseHistories)", () => {
    const set = (workoutId: string, daysAgo: number, weight: number): ProgressSet => ({
      exerciseId: "pullup",
      exerciseName: "Pull-up",
      workoutId,
      startedAt: new Date(NOW - daysAgo * DAY).toISOString(),
      weight,
      reps: 8,
      equipment: "bodyweight",
      isCompound: true,
    });
    const histories = buildExerciseHistories([set("w1", 10, 0), set("w2", 5, 10), set("w3", 1, 0)]);
    const top = topExercises(histories, "1M", 3, NOW);
    expect(top).toHaveLength(1);
    expect(top[0]).toMatchObject({ id: "pullup", workouts: 1, isCompound: true });
  });
});

describe("topExercises — дані графіка й зміна за період", () => {
  it("точки від старих до нових і зміна перше → останнє", () => {
    // 1ПМ: 60×10 = 80, 62.5×10 ≈ 83.33, 66×10 = 88
    const [bench] = topExercises([ex("bench", [s(2, 66), s(20, 60), s(10, 62.5)])], "1M", 3, NOW);
    expect(bench.points.map((p) => p.e1rm)).toEqual([80, epley1RM(62.5, 10), 88]);
    expect(bench.change).toEqual({ kg: 8, percent: 10 });
    expect(bench.lastBestSet).toEqual({ weight: 66, reps: 10, e1rm: 88 });
  });

  it("зміна рахується лише в межах періоду", () => {
    const [bench] = topExercises([ex("bench", [s(200, 30), s(20, 60), s(2, 66)])], "1M", 3, NOW);
    expect(bench.change?.kg).toBe(8);
  });

  it("падіння — від'ємна зміна", () => {
    const [bench] = topExercises([ex("bench", [s(20, 66), s(2, 60)])], "1M", 3, NOW);
    expect(bench.change).toEqual({ kg: -8, percent: -9 });
  });

  it("одне тренування — зміни немає", () => {
    const [bench] = topExercises([ex("bench", [s(2, 55)])], "1M", 3, NOW);
    expect(bench.change).toBeNull();
    expect(bench.workouts).toBe(1);
    expect(bench.lastBestSet.e1rm).toBeCloseTo(73.33, 2);
  });
});
