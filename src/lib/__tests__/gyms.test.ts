import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  exerciseIncrement,
  gymDependent,
  gymScope,
  resolveGymId,
  sessionsForGym,
  splitByGym,
  type GymScope,
} from "../gyms/rules";
import { analyzeByGym } from "../history/derive";
import { suggestNextWeight, type SetResult } from "../progression";
import { buildExerciseHistories, personalRecords } from "../progress/derive";
import { getSuggestion } from "../workout/derive";
import { toExerciseHistory, toWorkoutExercise } from "../workout/queries";
import type { ExerciseSession } from "../workout/records";

// ───────────── Дані ─────────────

const MY_GYM = "00000000-0000-4000-8000-000000000001"; // "Мій зал" — перший створений
const SPORT_LIFE = "00000000-0000-4000-8000-000000000002";
const NEW_GYM = "00000000-0000-4000-8000-000000000003";
const GYMS = [
  { id: MY_GYM, name: "Мій зал", machineIncrement: 5 },
  { id: SPORT_LIFE, name: "Sport Life", machineIncrement: 10 },
  { id: NEW_GYM, name: "Новий", machineIncrement: 5 },
];

const LEG_PRESS = "leg-press"; // machine
const BENCH = "bench"; // barbell
const EQUIPMENT = new Map([
  [LEG_PRESS, "machine"],
  [BENCH, "barbell"],
]);

const sets = (weight: number, ...reps: number[]): SetResult[] =>
  reps.map((r) => ({ weight, reps: r, isCompleted: true }));

let n = 0;
/** Сесія; день — щоб порядок "від найновішого" був очевидним. */
const session = (day: number, gymId: string | null, s: SetResult[]): ExerciseSession => ({
  workoutId: `w${++n}`,
  startedAt: `2026-11-${String(day).padStart(2, "0")}T10:00:00Z`,
  gymId,
  sets: s,
});

const scope = (gymId: string): GymScope => gymScope(GYMS, gymId)!;

const machineRow = {
  id: LEG_PRESS,
  name: "Leg press",
  name_uk: null,
  muscle_group: "quads" as const,
  equipment: "machine" as const,
  weight_increment: 5,
  image_path: null,
  owner_id: null,
  is_compound: true,
};
const params = { targetSets: 3, repMin: 8, repMax: 12, restSeconds: 90 };

// ───────────── Правило ─────────────

describe("gymDependent", () => {
  it("тренажер і блок — так; вільні ваги й власна вага — ні", () => {
    expect(gymDependent("machine")).toBe(true);
    expect(gymDependent({ equipment: "cable" })).toBe(true);
    for (const e of ["barbell", "dumbbell", "kettlebell", "bodyweight"]) expect(gymDependent(e)).toBe(false);
    expect(gymDependent(undefined)).toBe(false);
  });
});

describe("історія за залом", () => {
  const legPress = [
    session(20, SPORT_LIFE, sets(80, 10, 10, 10)),
    session(18, MY_GYM, sets(45, 12, 12, 12)),
  ];
  const bench = [session(20, SPORT_LIFE, sets(70, 8, 8, 8)), session(18, MY_GYM, sets(67.5, 8, 8, 8))];
  const all = new Map([
    [LEG_PRESS, legPress],
    [BENCH, bench],
  ]);

  it("тренажер — лише тренування поточного залу", () => {
    const mine = toExerciseHistory(all, EQUIPMENT, scope(MY_GYM)).get(LEG_PRESS)!;
    expect(mine.history.map((s) => s.sets[0].weight)).toEqual([45]);
    expect(mine.best?.maxWeight).toBe(45);
    const sl = toExerciseHistory(all, EQUIPMENT, scope(SPORT_LIFE)).get(LEG_PRESS)!;
    expect(sl.history.map((s) => s.sets[0].weight)).toEqual([80]);
  });

  it("штанга — усі зали (однаково в обох залах)", () => {
    const mine = toExerciseHistory(all, EQUIPMENT, scope(MY_GYM)).get(BENCH)!;
    const sl = toExerciseHistory(all, EQUIPMENT, scope(SPORT_LIFE)).get(BENCH)!;
    expect(mine.history.map((s) => s.sets[0].weight)).toEqual([70, 67.5]);
    expect(sl).toEqual(mine);
  });

  it("без scope (залів немає) — усе, як раніше", () => {
    expect(toExerciseHistory(all).get(LEG_PRESS)!.history).toHaveLength(2);
  });
});

describe("крок залу", () => {
  it("зал з кроком 10: 40 кг × 12/12/12 → 50 кг", () => {
    const history = new Map([[LEG_PRESS, [session(21, SPORT_LIFE, sets(40, 12, 12, 12))]]]);
    const h = toExerciseHistory(history, EQUIPMENT, scope(SPORT_LIFE)).get(LEG_PRESS);
    const exercise = toWorkoutExercise(machineRow, params, h, GYMS[1]);
    expect(exercise.increment).toBe(10);
    const s = getSuggestion(exercise);
    expect(s.action).toBe("increase");
    expect(s.weight).toBe(50);
  });

  it("новий зал без історії: 'немає історії' + орієнтир з іншого залу", () => {
    const history = new Map([[LEG_PRESS, [session(21, SPORT_LIFE, sets(40, 12, 12, 12))]]]);
    const h = toExerciseHistory(history, EQUIPMENT, scope(NEW_GYM)).get(LEG_PRESS);
    const exercise = toWorkoutExercise(machineRow, params, h, GYMS[2]);
    expect(exercise.history).toEqual([]);
    expect(getSuggestion(exercise).action).toBe("none");
    expect(exercise.otherGym).toEqual({ gymId: SPORT_LIFE, sets: sets(40, 12, 12, 12) });
  });

  it("крок: тренажер — крок залу, вільна вага — крок вправи", () => {
    expect(exerciseIncrement({ equipment: "cable", weightIncrement: 5 }, { machineIncrement: 10 })).toBe(10);
    expect(exerciseIncrement({ equipment: "barbell", weightIncrement: 2.5 }, { machineIncrement: 10 })).toBe(2.5);
    expect(exerciseIncrement({ equipment: "machine", weightIncrement: 5 }, null)).toBe(5);
  });
});

describe("deload тренажера — лише сесії поточного залу", () => {
  // Від найновішого: два провали в "Мій зал", між ними — нормальне тренування в Sport Life.
  const list = [
    session(24, MY_GYM, sets(50, 5, 5, 5)),
    session(22, SPORT_LIFE, sets(90, 10, 10, 10)),
    session(20, MY_GYM, sets(50, 5, 5, 5)),
  ];
  const input = (gymId: string) => ({
    history: sessionsForGym(list, "machine", scope(gymId)),
    repMin: 8,
    repMax: 12,
    targetSets: 3,
    increment: 5,
    equipment: "machine",
  });

  it("'Мій зал': два невдалі тренування поспіль → deload", () => {
    expect(suggestNextWeight(input(MY_GYM)).action).toBe("deload");
  });

  it("Sport Life: провали в іншому залі не враховуються", () => {
    expect(suggestNextWeight(input(SPORT_LIFE)).action).not.toBe("deload");
  });

  it("історія (позначки deload / рекордів) — теж окремо по залах", () => {
    // Після двох провалів у "Мій зал" — розвантаження 45 кг (−10%), між ними — Sport Life.
    const withDeload = [session(26, MY_GYM, sets(45, 12, 12, 12)), ...list];
    const params = () => ({ repMin: 8, repMax: 12, targetSets: 3, increment: 5, equipment: "machine" });
    const byDay = (sessions: ReturnType<typeof analyzeByGym>) =>
      Object.fromEntries(sessions.map((s) => [s.startedAt.slice(8, 10), s]));

    const split = byDay(analyzeByGym(withDeload, "machine", MY_GYM, params));
    expect(split["26"].deload).toBe(true);
    // 90 кг у Sport Life — перше тренування цього залу, не рекорд; 50 кг у "Мій зал" — не "мінус" до 90.
    expect(split["22"].prFlags.some(Boolean)).toBe(false);

    // Вільна вага з тими самими сесіями — одна історія: Sport Life розриває серію провалів.
    const shared = byDay(analyzeByGym(withDeload, "barbell", MY_GYM, params));
    expect(shared["26"].deload).toBe(false);
    expect(shared["22"].prFlags.some(Boolean)).toBe(true);
  });
});

describe("gym_id = null → 'Мій зал'", () => {
  it("resolveGymId: null → перший зал", () => {
    expect(resolveGymId(null, MY_GYM)).toBe(MY_GYM);
    expect(resolveGymId(SPORT_LIFE, MY_GYM)).toBe(SPORT_LIFE);
  });

  it("старі тренування без залу рахуються в 'Мій зал', а не в інших", () => {
    const list = [session(10, null, sets(45, 12)), session(12, SPORT_LIFE, sets(80, 10))];
    expect(sessionsForGym(list, "machine", scope(MY_GYM)).map((s) => s.gymId)).toEqual([null]);
    expect(sessionsForGym(list, "machine", scope(SPORT_LIFE)).map((s) => s.gymId)).toEqual([SPORT_LIFE]);
    expect(splitByGym(list, "machine", MY_GYM).map((g) => g.gymId)).toEqual([MY_GYM, SPORT_LIFE]);
  });

  it("невідомий / видалений зал → перший", () => {
    expect(gymScope(GYMS, "deleted")).toEqual({ gymId: MY_GYM, defaultGymId: MY_GYM });
    expect(gymScope([], MY_GYM)).toBeNull();
  });
});

describe("прогрес і рекорди тренажерів — по залах", () => {
  it("графік і рекорд тренажера — окремо в кожному залі; штанга — один", () => {
    const base = { exerciseName: "x", reps: 10 };
    const histories = buildExerciseHistories([
      { ...base, exerciseId: LEG_PRESS, equipment: "machine", workoutId: "a", startedAt: "2026-11-01T10:00:00Z", weight: 45, gymId: MY_GYM },
      { ...base, exerciseId: LEG_PRESS, equipment: "machine", workoutId: "b", startedAt: "2026-11-03T10:00:00Z", weight: 90, gymId: SPORT_LIFE },
      { ...base, exerciseId: BENCH, equipment: "barbell", workoutId: "a", startedAt: "2026-11-01T10:00:00Z", weight: 60, gymId: MY_GYM },
      { ...base, exerciseId: BENCH, equipment: "barbell", workoutId: "b", startedAt: "2026-11-03T10:00:00Z", weight: 62.5, gymId: SPORT_LIFE },
    ]);
    const legPress = histories.find((h) => h.id === LEG_PRESS)!;
    expect(legPress.gyms?.map((g) => [g.gymId, g.sessions.map((s) => s.workingWeight)])).toEqual([
      [MY_GYM, [45]],
      [SPORT_LIFE, [90]],
    ]);
    expect(histories.find((h) => h.id === BENCH)!.gyms).toBeUndefined();

    const records = personalRecords(histories);
    expect(records.filter((r) => r.exerciseId === LEG_PRESS).map((r) => [r.gymId, r.weight])).toEqual([
      [SPORT_LIFE, 90],
      [MY_GYM, 45],
    ]);
    expect(records.filter((r) => r.exerciseId === BENCH)).toHaveLength(1);
  });
});

// ───────────── Не можна видалити останній зал ─────────────

const db = vi.hoisted(() => ({
  gyms: [] as { id: string; name: string; machine_increment: number }[],
  deleted: [] as string[],
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    /** Ланцюжок запитів PostgREST: будь-який фільтр повертає той самий об'єкт. */
    const chain = (result: () => unknown, onDelete?: () => void) => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "order", "in", "neq"]) q[m] = () => q;
      q.maybeSingle = async () => ({ data: { active_gym_id: null }, error: null });
      q.delete = () => {
        onDelete?.();
        return q;
      };
      q.then = (resolve: (v: unknown) => void) => resolve(result());
      return q;
    };
    return {
      auth: { getClaims: async () => ({ data: { claims: { sub: "user-1" } } }) },
      from: (table: string) =>
        table === "gyms"
          ? chain(
              () => ({ data: db.gyms, error: null }),
              () => db.deleted.push("gyms"),
            )
          : chain(() => ({ data: null, error: null })),
    };
  },
}));

describe("видалення залу", () => {
  beforeEach(() => {
    db.deleted = [];
  });

  it("останній зал видалити не можна (без запиту delete)", async () => {
    const { deleteGym } = await import("../gyms/actions");
    db.gyms = [{ id: MY_GYM, name: "Мій зал", machine_increment: 5 }];
    expect(await deleteGym(MY_GYM)).toEqual({ ok: false, error: "gymLastCannotDelete" });
    expect(db.deleted).toEqual([]);
  });

  it("другий зал — можна", async () => {
    const { deleteGym } = await import("../gyms/actions");
    db.gyms = [
      { id: MY_GYM, name: "Мій зал", machine_increment: 5 },
      { id: SPORT_LIFE, name: "Sport Life", machine_increment: 10 },
    ];
    expect(await deleteGym(SPORT_LIFE)).toEqual({ ok: true });
    expect(db.deleted).toEqual(["gyms"]);
  });
});
