import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";

import { finishStaleWorkouts } from "../workout/auto-finish-server";

/** Фейк Supabase (як в active-program.test.ts): записує виклики, дані віддає resolver таблиці. */
type Op = [method: string, ...args: unknown[]];
type Resolver = (ops: Op[]) => unknown;

function fakeSupabase(resolvers: Record<string, Resolver>, log: { table: string; ops: Op[] }[] = []) {
  const from = (table: string) => {
    const ops: Op[] = [];
    log.push({ table, ops });
    const result = () => Promise.resolve({ data: resolvers[table]?.(ops) ?? null, error: null });
    const chain: Record<string, unknown> = {
      then: (ok: (v: unknown) => unknown, fail?: (e: unknown) => unknown) => result().then(ok, fail),
      maybeSingle: result,
      single: result,
    };
    for (const m of ["select", "eq", "is", "in", "order", "limit", "update", "insert", "delete"]) {
      chain[m] = (...args: unknown[]) => {
        ops.push([m, ...args]);
        return chain;
      };
    }
    return chain;
  };
  return { from } as unknown as SupabaseClient<Database>;
}

const has = (ops: Op[], method: string, ...args: unknown[]) =>
  ops.some(([m, ...a]) => m === method && args.every((x, i) => a[i] === x));
const isWrite = (ops: Op[]) => has(ops, "update") || has(ops, "delete");

const NOW = Date.parse("2026-12-02T12:00:00.000Z");
const workout = (sets: { is_completed: boolean; completed_at: string | null }[], startedAt = "2026-12-01T06:00:00.000Z") => ({
  id: "w1",
  name: "Upper A",
  started_at: startedAt,
  last_activity_at: null,
  workout_sets: sets,
});

function setup(minutes: number | null, rows: ReturnType<typeof workout>[]) {
  const log: { table: string; ops: Op[] }[] = [];
  const supabase = fakeSupabase(
    {
      profiles: () => ({ auto_finish_minutes: minutes }),
      // Читання незавершених — рядки; умовний update повертає змінені id.
      workouts: (ops) => (has(ops, "update") ? [{ id: "w1" }] : isWrite(ops) ? null : rows),
      workout_sets: () => null,
    },
    log,
  );
  return { supabase, log };
}

describe("finishStaleWorkouts", () => {
  it("забуте тренування з виконаними підходами → completed часом останнього підходу, auto_finished", async () => {
    const { supabase, log } = setup(60, [
      workout([
        { is_completed: true, completed_at: "2026-12-01T07:10:00.000Z" },
        { is_completed: false, completed_at: null },
      ]),
    ]);
    const result = await finishStaleWorkouts(supabase, "user-1", NOW);

    expect(result).toEqual([
      { id: "w1", name: "Upper A", outcome: "finish", finishedAt: "2026-12-01T07:10:00.000Z" },
    ]);
    const update = log.find((l) => l.table === "workouts" && has(l.ops, "update"))!;
    expect(update.ops.find(([m]) => m === "update")?.[1]).toEqual({
      status: "completed",
      finished_at: "2026-12-01T07:10:00.000Z",
      auto_finished: true,
    });
    // Лише незавершене тренування (повторний виклик / pg_cron нічого не зламає).
    expect(has(update.ops, "eq", "status", "in_progress")).toBe(true);
    // Невиконані підходи прибираються, як у finishWorkout.
    const cleanup = log.find((l) => l.table === "workout_sets")!;
    expect(has(cleanup.ops, "delete")).toBe(true);
    expect(has(cleanup.ops, "eq", "is_completed", false)).toBe(true);
  });

  it("без жодного виконаного підходу → тренування скасовується (видаляється)", async () => {
    const { supabase, log } = setup(60, [workout([{ is_completed: false, completed_at: null }])]);
    const result = await finishStaleWorkouts(supabase, "user-1", NOW);

    expect(result).toEqual([{ id: "w1", name: "Upper A", outcome: "discard", finishedAt: null }]);
    const del = log.find((l) => l.table === "workouts" && has(l.ops, "delete"))!;
    expect(has(del.ops, "eq", "status", "in_progress")).toBe(true);
    expect(log.some((l) => l.table === "workouts" && has(l.ops, "update"))).toBe(false);
  });

  it("ще не забуте — нічого не змінює", async () => {
    const recent = workout([{ is_completed: true, completed_at: "2026-12-02T11:30:00.000Z" }], "2026-12-02T11:00:00.000Z");
    const { supabase, log } = setup(60, [recent]);
    await expect(finishStaleWorkouts(supabase, "user-1", NOW)).resolves.toEqual([]);
    expect(log.some((l) => isWrite(l.ops))).toBe(false);
  });

  it("автозавершення вимкнене — нічого не змінює", async () => {
    const { supabase, log } = setup(null, [workout([])]);
    await expect(finishStaleWorkouts(supabase, "user-1", NOW)).resolves.toEqual([]);
    expect(log.some((l) => isWrite(l.ops))).toBe(false);
  });
});
