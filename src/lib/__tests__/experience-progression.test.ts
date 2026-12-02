import { describe, expect, it } from "vitest";

import {
  awaitingConfirmation,
  increaseStep,
  sessionsToConfirm,
  suggestNextWeight,
  type ProgressionInput,
  type Session,
} from "../progression";
import { explainSuggestion } from "../progression-explain";
import { progressionTuning } from "../training/experience-profile";
import { recommendTemplateId, TEMPLATE_IDS } from "../programs/templates";
import { nextInput } from "../programs/next";
import { progressionInput } from "../workout/derive";
import type { WorkoutExercise } from "../workout/types";

const DATE = "2026-11-19T10:00:00.000Z";
const session = (weight: number, reps: number[], startedAt?: string): Session => ({
  sets: reps.map((r) => ({ weight, reps: r, isCompleted: true })),
  ...(startedAt && { startedAt }),
});
const input = (history: Session[], extra: Partial<ProgressionInput> = {}): ProgressionInput => ({
  history,
  repMin: 8,
  repMax: 12,
  targetSets: 3,
  increment: 2.5,
  equipment: "barbell",
  ...extra,
});
const top = (w = 100) => session(w, [12, 12, 12]);
const mid = (w = 100) => session(w, [10, 9, 9]);

// Вправи для профілю досвіду.
const SQUAT = { isCompound: true, muscleGroup: "quads", name: "Back Squat" };
const RDL = { isCompound: true, muscleGroup: "hamstrings", name: "Romanian Deadlift" };
const HIP_THRUST = { isCompound: true, muscleGroup: "glutes", name: "Hip Thrust" };
const DEADLIFT = { isCompound: true, muscleGroup: "back", name: "Deadlift" };
const DEADLIFT_UK = { isCompound: true, muscleGroup: "back", name: "Станова тяга (власна)" };
const BENCH = { isCompound: true, muscleGroup: "chest", name: "Bench Press" };
const ROW = { isCompound: true, muscleGroup: "back", name: "Barbell Row" };
const LEG_EXT = { isCompound: false, muscleGroup: "quads", name: "Leg Extension" };

describe("progressionTuning — профіль досвіду", () => {
  it("beginner: ×2 для базових вправ на ноги і станової", () => {
    for (const ex of [SQUAT, RDL, HIP_THRUST, DEADLIFT, DEADLIFT_UK]) {
      expect(progressionTuning("beginner", ex)).toEqual({ incrementMultiplier: 2 });
    }
  });

  it("beginner: решта вправ (верх тіла, ізолюючі на ноги) — без змін", () => {
    for (const ex of [BENCH, ROW, LEG_EXT]) expect(progressionTuning("beginner", ex)).toEqual({});
  });

  it("intermediate / без досвіду — поведінка за замовчуванням (порожньо)", () => {
    expect(progressionTuning("intermediate", SQUAT)).toEqual({});
    expect(progressionTuning(null, SQUAT)).toEqual({});
    expect(progressionTuning(undefined, BENCH)).toEqual({});
  });

  it("advanced: підтвердження 2 тренуваннями, крок без множника", () => {
    expect(progressionTuning("advanced", SQUAT)).toEqual({ confirmSessions: 2 });
    expect(progressionTuning("advanced", BENCH)).toEqual({ confirmSessions: 2 });
  });

  it("неповні дані вправи — не базова на ноги", () => {
    expect(progressionTuning("beginner", {})).toEqual({});
  });
});

describe("suggestNextWeight — incrementMultiplier", () => {
  it("за замовчуванням (поля немає) і ×1 — звичайний крок", () => {
    expect(suggestNextWeight(input([top()])).weight).toBe(102.5);
    expect(suggestNextWeight(input([top()], { incrementMultiplier: 1 })).weight).toBe(102.5);
  });

  it("×2 для вільної ваги: +5 кг замість +2,5", () => {
    const s = suggestNextWeight(input([top()], { incrementMultiplier: 2 }));
    expect(s).toMatchObject({ action: "increase", weight: 105, delta: 5 });
  });

  it("×2 у lb: крок 5 lb → 10 lb (≈ 4,54 кг)", () => {
    const lb5 = 2.26796185;
    const s = suggestNextWeight(input([top(61.235)], { increment: lb5, incrementMultiplier: 2 }));
    expect(s.weight).toBeCloseTo(61.235 + 2 * lb5, 2);
  });

  it("тренажер і блок — крок стеку залу, множник ігнорується", () => {
    const machine = suggestNextWeight(input([top(100)], { equipment: "machine", increment: 5, incrementMultiplier: 2 }));
    expect(machine).toMatchObject({ action: "increase", weight: 105, delta: 5 });
    const cable = suggestNextWeight(input([top(40)], { equipment: "cable", increment: 2.5, incrementMultiplier: 2 }));
    expect(cable.weight).toBe(42.5);
  });

  it("множник не впливає на 'same' і розвантаження", () => {
    expect(suggestNextWeight(input([mid()], { incrementMultiplier: 2 }))).toMatchObject({ action: "same", weight: 100 });
    const failed = session(100, [5, 6, 6]);
    const deload = suggestNextWeight(input([failed, failed], { incrementMultiplier: 2 }));
    expect(deload).toEqual(suggestNextWeight(input([failed, failed])));
    expect(deload).toMatchObject({ action: "deload", weight: 90 });
  });

  it("некоректний множник (0, від'ємний, NaN) — звичайний крок", () => {
    for (const m of [0, -2, Number.NaN]) {
      expect(suggestNextWeight(input([top()], { incrementMultiplier: m })).weight).toBe(102.5);
    }
  });

  it("increaseStep", () => {
    expect(increaseStep({ increment: 2.5 })).toBe(2.5);
    expect(increaseStep({ increment: 2.5, incrementMultiplier: 2 })).toBe(5);
    expect(increaseStep({ increment: 5, incrementMultiplier: 2, equipment: "machine" })).toBe(5);
  });
});

describe("suggestNextWeight — confirmSessions («Профі»)", () => {
  it("за замовчуванням — одного тренування досить", () => {
    expect(suggestNextWeight(input([top()])).action).toBe("increase");
    expect(suggestNextWeight(input([top()], { confirmSessions: 1 })).action).toBe("increase");
  });

  it("2: верхня межа лише в одному (останньому) тренуванні → та сама вага", () => {
    const s = suggestNextWeight(input([top(), mid()], { confirmSessions: 2 }));
    expect(s).toMatchObject({ action: "same", weight: 100, delta: 0 });
  });

  it("2: в історії лише одне тренування → та сама вага", () => {
    const s = suggestNextWeight(input([top()], { confirmSessions: 2 }));
    expect(s).toMatchObject({ action: "same", weight: 100 });
  });

  it("2: верхня межа у двох тренуваннях поспіль → збільшення", () => {
    const s = suggestNextWeight(input([top(), top()], { confirmSessions: 2 }));
    expect(s).toMatchObject({ action: "increase", weight: 102.5, delta: 2.5 });
  });

  it("2: верхня межа двічі, але не поспіль (останнє — ні) → та сама вага", () => {
    expect(suggestNextWeight(input([mid(), top()], { confirmSessions: 2 })).action).toBe("same");
  });

  it("2: попереднє тренування на меншій вазі теж рахується (верхня межа на своїй вазі)", () => {
    const s = suggestNextWeight(input([top(100), top(97.5)], { confirmSessions: 2 }));
    expect(s).toMatchObject({ action: "increase", weight: 102.5 });
  });

  it("2: менше підходів, ніж ціль, в одному з тренувань → та сама вага", () => {
    const s = suggestNextWeight(input([top(), session(100, [12, 12])], { confirmSessions: 2 }));
    expect(s.action).toBe("same");
  });

  it("2: пропущене тренування (без виконаних підходів) не розриває серію", () => {
    const skipped: Session = { sets: [{ weight: 100, reps: 0, isCompleted: false }] };
    const s = suggestNextWeight(input([top(), skipped, top()], { confirmSessions: 2 }));
    expect(s.action).toBe("increase");
  });

  it("2: правило розвантаження не змінюється", () => {
    const failed = session(100, [5, 6, 6]);
    expect(suggestNextWeight(input([failed, failed], { confirmSessions: 2 }))).toEqual(
      suggestNextWeight(input([failed, failed])),
    );
  });

  it("2 + тренажер не на сітці: 'same' прив'язується до кроку", () => {
    const s = suggestNextWeight(input([top(42.5), mid(40)], { equipment: "machine", increment: 5, confirmSessions: 2 }));
    expect(s).toMatchObject({ action: "same", weight: 40 });
  });

  it("sessionsToConfirm і awaitingConfirmation", () => {
    expect(sessionsToConfirm({})).toBe(1);
    expect(sessionsToConfirm({ confirmSessions: 0 })).toBe(1);
    expect(sessionsToConfirm({ confirmSessions: 2.7 })).toBe(2);
    expect(awaitingConfirmation(input([top(), mid()], { confirmSessions: 2 }))).toBe(true);
    expect(awaitingConfirmation(input([top(), top()], { confirmSessions: 2 }))).toBe(false);
    expect(awaitingConfirmation(input([mid(), top()], { confirmSessions: 2 }))).toBe(false);
    expect(awaitingConfirmation(input([top()]))).toBe(false);
  });
});

describe("explainSuggestion — тексти профілю досвіду", () => {
  const explain = (i: ProgressionInput, locale = "uk") => explainSuggestion(i, suggestNextWeight(i), locale);

  it("«Профі»: верхня межа взята вперше", () => {
    const i = input([session(60, [12, 12, 12], DATE), session(60, [11, 10, 10])], { confirmSessions: 2 });
    expect(explain(i)).toBe(
      "Минулого разу (19 лист.): 60 кг × 12, 12, 12. Верхня межа взята вперше — ще раз, і вага зросте (режим «Профі»). Поки та сама вага, 60 кг.",
    );
    expect(explain(i, "en")).toBe(
      "Last time (19 Nov): 60 kg × 12, 12, 12. Top of the range for the first time — hit it once more and the weight goes up (Advanced mode). Same weight for now, 60 kg.",
    );
  });

  it("«Профі»: два тренування поспіль → збільшення", () => {
    const i = input([session(60, [12, 12, 12], DATE), session(60, [12, 12, 12])], { confirmSessions: 2 });
    expect(explain(i)).toBe(
      "Минулого разу (19 лист.): 60 кг × 12, 12, 12. Ціль 3 × 8–12 — усі підходи на верхній межі 2 тренування поспіль → +2,5 кг (режим «Профі»).",
    );
  });

  it("Початківець: подвійний крок → +5 кг", () => {
    const i = input([session(100, [12, 12, 12], DATE)], { incrementMultiplier: 2 });
    expect(explain(i)).toBe(
      "Минулого разу (19 лист.): 100 кг × 12, 12, 12. Ціль 3 × 8–12 — усі підходи на верхній межі → +5 кг. Початківець: базова вправа на ноги — подвійний крок ваги.",
    );
    expect(explain(i, "en")).toContain("+5 kg. Beginner: lower-body compound lift — double weight step.");
  });

  it("Початківець на тренажері — звичайний текст (множник не застосовано)", () => {
    const i = input([session(100, [12, 12, 12], DATE)], { incrementMultiplier: 2, equipment: "machine", increment: 5 });
    expect(explain(i)).toBe(
      "Минулого разу (19 лист.): 100 кг × 12, 12, 12. Ціль 3 × 8–12 — усі підходи на верхній межі → +5 кг.",
    );
  });
});

describe("адаптери входу алгоритму — профіль досвіду", () => {
  const exercise = (extra: Partial<WorkoutExercise> = {}): WorkoutExercise => ({
    exerciseId: "squat",
    name: "Back Squat",
    muscleGroup: "quads",
    equipment: "barbell",
    increment: 2.5,
    targetSets: 3,
    repMin: 8,
    repMax: 12,
    restSeconds: 120,
    isCompound: true,
    history: [top()],
    best: null,
    ...extra,
  });

  it("progressionInput: без полів профілю — вхід як раніше", () => {
    expect(progressionInput(exercise())).not.toHaveProperty("incrementMultiplier");
    expect(progressionInput(exercise())).not.toHaveProperty("confirmSessions");
  });

  it("progressionInput: поля профілю передаються алгоритму", () => {
    expect(progressionInput(exercise({ incrementMultiplier: 2 }))).toMatchObject({ incrementMultiplier: 2 });
    expect(progressionInput(exercise({ confirmSessions: 2 }))).toMatchObject({ confirmSessions: 2 });
  });

  it("nextInput (чип Next): досвід → профіль", () => {
    const row = {
      exerciseId: "squat",
      equipment: "barbell" as const,
      targetSets: 3,
      repMin: 8,
      repMax: 12,
      incrementKg: 2.5,
      isCompound: true,
      muscleGroup: "quads" as const,
      name: "Back Squat",
    };
    const history = { squat: [top()] };
    expect(nextInput(row, history)).not.toHaveProperty("incrementMultiplier");
    expect(nextInput(row, history, "kg", "beginner")).toMatchObject({ incrementMultiplier: 2 });
    expect(nextInput(row, history, "kg", "advanced")).toMatchObject({ confirmSessions: 2 });
  });
});

describe("recommendTemplateId(experience, goal)", () => {
  it("рекомендація за досвідом; ціль її не змінює", () => {
    for (const goal of ["strength", "hypertrophy", null]) {
      expect(recommendTemplateId("beginner", goal)).toBe(TEMPLATE_IDS.fullBody);
      expect(recommendTemplateId("intermediate", goal)).toBe(TEMPLATE_IDS.upperLower);
      expect(recommendTemplateId("advanced", goal)).toBe(TEMPLATE_IDS.pushPullLegs);
    }
    expect(recommendTemplateId(null, "strength")).toBeNull();
  });
});
