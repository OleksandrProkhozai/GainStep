import { describe, expect, it } from "vitest";

import {
  autoFinishOutcome,
  finishTimeFor,
  isStale,
  lastActivityAt,
  staleAt,
  toAutoFinishMinutes,
  validateWorkoutTimes,
} from "../workout/auto-finish";
import { checkWorkoutTimes } from "../history/edit-schema";

const START = "2026-12-01T16:00:00.000Z";
const at = (iso: string) => Date.parse(iso);
const MIN = 60_000;

const done = (completedAt: string) => ({ isCompleted: true, completedAt });
const open = { isCompleted: false, completedAt: null };

describe("lastActivityAt", () => {
  it("без підходів і позначок — початок тренування", () => {
    expect(lastActivityAt({ startedAt: START }, [])).toBe(at(START));
  });

  it("найпізніший completed_at виконаних підходів", () => {
    const sets = [done("2026-12-01T16:20:00.000Z"), done("2026-12-01T17:05:00.000Z"), done("2026-12-01T16:40:00.000Z")];
    expect(lastActivityAt({ startedAt: START }, sets)).toBe(at("2026-12-01T17:05:00.000Z"));
  });

  it("невиконані підходи часу не мають і не рахуються", () => {
    const sets = [done("2026-12-01T16:20:00.000Z"), { isCompleted: false, completedAt: "2026-12-01T19:00:00.000Z" }];
    expect(lastActivityAt({ startedAt: START }, sets)).toBe(at("2026-12-01T16:20:00.000Z"));
  });

  it("last_activity_at (зміна підходів, \"Продовжити\") пізніше за підходи — береться він", () => {
    const sets = [done("2026-12-01T16:20:00.000Z")];
    expect(lastActivityAt({ startedAt: START, lastActivityAt: "2026-12-01T16:50:00.000Z" }, sets)).toBe(
      at("2026-12-01T16:50:00.000Z"),
    );
  });

  it("last_activity_at раніше за підходи — береться підхід", () => {
    const sets = [done("2026-12-01T17:00:00.000Z")];
    expect(lastActivityAt({ startedAt: START, lastActivityAt: "2026-12-01T16:10:00.000Z" }, sets)).toBe(
      at("2026-12-01T17:00:00.000Z"),
    );
  });

  it("некоректні дати ігноруються", () => {
    expect(lastActivityAt({ startedAt: START, lastActivityAt: "not a date" }, [done("")])).toBe(at(START));
  });
});

describe("isStale", () => {
  const sets = [done("2026-12-01T17:00:00.000Z")];
  const last = at("2026-12-01T17:00:00.000Z");

  it("рівно межа — ще не забуте", () => {
    expect(isStale({ startedAt: START }, sets, 60, last + 60 * MIN)).toBe(false);
  });

  it("на мілісекунду після межі — забуте", () => {
    expect(isStale({ startedAt: START }, sets, 60, last + 60 * MIN + 1)).toBe(true);
  });

  it("до межі — ні", () => {
    expect(isStale({ startedAt: START }, sets, 90, last + 89 * MIN)).toBe(false);
  });

  it("вимкнено (null) — ніколи", () => {
    expect(isStale({ startedAt: START }, sets, null, last + 30 * 60 * MIN)).toBe(false);
    expect(staleAt({ startedAt: START }, sets, null)).toBeNull();
  });

  it("без підходів — рахується від початку", () => {
    expect(isStale({ startedAt: START }, [], 30, at(START) + 30 * MIN)).toBe(false);
    expect(isStale({ startedAt: START }, [], 30, at(START) + 31 * MIN)).toBe(true);
  });

  it("\"Продовжити\" відсуває межу", () => {
    const touched = { startedAt: START, lastActivityAt: "2026-12-01T17:50:00.000Z" };
    expect(isStale(touched, sets, 60, last + 61 * MIN)).toBe(false);
  });

  it("невідоме значення налаштування з бази — вимкнено", () => {
    expect(toAutoFinishMinutes(45)).toBeNull();
    expect(toAutoFinishMinutes(null)).toBeNull();
    expect(toAutoFinishMinutes(90)).toBe(90);
  });
});

describe("finishTimeFor", () => {
  it("час останньої активності, без додавання відпочинку", () => {
    const sets = [done("2026-12-01T16:30:00.000Z"), done("2026-12-01T17:42:00.000Z"), open];
    expect(finishTimeFor({ startedAt: START }, sets)).toBe("2026-12-01T17:42:00.000Z");
  });

  it("не раніше за started_at (підхід з годинником пристрою в минулому)", () => {
    const sets = [done("2026-12-01T15:00:00.000Z")];
    expect(finishTimeFor({ startedAt: START }, sets)).toBe(START);
  });

  it("без підходів — сам початок", () => {
    expect(finishTimeFor({ startedAt: START }, [])).toBe(START);
  });
});

describe("autoFinishOutcome", () => {
  it("без виконаних підходів — скасування", () => {
    expect(autoFinishOutcome([])).toBe("discard");
    expect(autoFinishOutcome([open, open])).toBe("discard");
  });

  it("хоч один виконаний — завершення", () => {
    expect(autoFinishOutcome([open, done("2026-12-01T16:30:00.000Z")])).toBe("finish");
  });
});

describe("validateWorkoutTimes (редагування)", () => {
  const now = at("2026-12-02T12:00:00.000Z");

  it("коректний час", () => {
    expect(validateWorkoutTimes(START, "2026-12-01T17:10:00.000Z", now)).toBeNull();
  });

  it("завершення раніше або рівно з початком", () => {
    expect(validateWorkoutTimes(START, "2026-12-01T15:59:00.000Z", now)).toBe("finishBeforeStart");
    expect(validateWorkoutTimes(START, START, now)).toBe("finishBeforeStart");
  });

  it("завершення в майбутньому", () => {
    expect(validateWorkoutTimes(START, "2026-12-02T12:01:00.000Z", now)).toBe("finishInFuture");
  });

  it("завершення рівно \"зараз\" — можна", () => {
    expect(validateWorkoutTimes(START, now, now)).toBeNull();
  });

  it("початок у майбутньому", () => {
    expect(validateWorkoutTimes("2026-12-03T10:00:00.000Z", "2026-12-03T11:00:00.000Z", now)).toBe("startInFuture");
  });

  it("некоректні дати", () => {
    expect(validateWorkoutTimes("x", START, now)).toBe("startInvalid");
    expect(validateWorkoutTimes(START, "x", now)).toBe("finishInvalid");
  });

  it("помилка → поле форми й код повідомлення", () => {
    expect(checkWorkoutTimes(START, "2026-12-01T15:00:00.000Z", now)).toEqual({
      field: "finish",
      code: "workoutFinishBeforeStart",
    });
    expect(checkWorkoutTimes(START, "2026-12-05T15:00:00.000Z", now)).toEqual({
      field: "finish",
      code: "workoutFinishFuture",
    });
    expect(checkWorkoutTimes(START, "2026-12-01T17:00:00.000Z", now)).toBeNull();
  });
});
