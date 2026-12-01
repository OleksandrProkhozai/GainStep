"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { loadGyms } from "./queries";
import type { Gym } from "./rules";
import { createGymSchema, updateGymSchema, type CreateGymInput, type UpdateGymInput } from "./schema";

/** error — код повідомлення (errors.*); текст підставляє клієнт. */
export type GymResult = { ok: true; gym: Gym } | { ok: false; error: string };
export type GymActionResult = { ok: true } | { ok: false; error: string };

const idSchema = z.guid();

async function requireUser() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  return userId ? { supabase, userId } : null;
}

/** Зал впливає на тренування, історію, прогрес і програми — інвалідуємо весь layout. */
function revalidateEverything() {
  revalidatePath("/", "layout");
}

/** Помилка запису → код errors.*. */
function writeError(error: { code?: string; hint?: string | null }, action: string) {
  console.error(action, error);
  if (error.code === "23505") return "gymNameTaken";
  if (error.code === "23514" && error.hint === "last_gym") return "gymLastCannotDelete";
  if (error.code === "23514") return "gymNameMax";
  if (error.code === "42P01" || error.code === "PGRST205") return "gymsNotSetUp";
  return "gymSaveFailed";
}

const toGym = (row: { id: string; name: string; machine_increment: number }): Gym => ({
  id: row.id,
  name: row.name,
  machineIncrement: Number(row.machine_increment),
});

/** "+ Додати зал": назва, крок тренажерів і блоків, "Зробити активним". */
export async function createGym(input: CreateGymInput): Promise<GymResult> {
  const parsed = createGymSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "invalidForm" };
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "sessionExpired" };

  const { data, error } = await auth.supabase
    .from("gyms")
    .insert({ owner_id: auth.userId, name: parsed.data.name, machine_increment: parsed.data.machineIncrement })
    .select("id, name, machine_increment")
    .single();
  if (error) return { ok: false, error: writeError(error, "createGym") };

  if (parsed.data.makeActive) {
    const { error: activeError } = await auth.supabase
      .from("profiles")
      .update({ active_gym_id: data.id })
      .eq("id", auth.userId);
    if (activeError) console.error("createGym: active", activeError);
  }

  revalidateEverything();
  return { ok: true, gym: toGym(data) };
}

/** Перейменування / крок тренажерів. */
export async function updateGym(input: UpdateGymInput): Promise<GymResult> {
  const parsed = updateGymSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "invalidForm" };
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "sessionExpired" };

  const { id, name, machineIncrement } = parsed.data;
  const { data, error } = await auth.supabase
    .from("gyms")
    .update({
      ...(name !== undefined ? { name } : {}),
      ...(machineIncrement !== undefined ? { machine_increment: machineIncrement } : {}),
    })
    .eq("id", id)
    .eq("owner_id", auth.userId)
    .select("id, name, machine_increment")
    .maybeSingle();
  if (error) return { ok: false, error: writeError(error, "updateGym") };
  if (!data) return { ok: false, error: "gymNotFound" };

  revalidateEverything();
  return { ok: true, gym: toGym(data) };
}

/** Активний зал (перемикач на "Сьогодні"). */
export async function setActiveGym(gymId: string): Promise<GymActionResult> {
  if (!idSchema.safeParse(gymId).success) return { ok: false, error: "gymNotFound" };
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "sessionExpired" };

  const { error } = await auth.supabase.from("profiles").update({ active_gym_id: gymId }).eq("id", auth.userId);
  if (error) {
    console.error("setActiveGym", error);
    // Тригер profiles_check_gym: зал не належить користувачу (або видалений).
    return { ok: false, error: error.code === "23503" ? "gymNotFound" : "gymSaveFailed" };
  }

  revalidateEverything();
  return { ok: true };
}

/**
 * Видалення залу. Останній зал видалити не можна (тут і тригером у базі).
 * Тренування залу лишаються в історії без залу (gym_id → null); активний
 * зал, якщо видалили саме його, — перший зал (profiles.active_gym_id → null).
 */
export async function deleteGym(gymId: string): Promise<GymActionResult> {
  if (!idSchema.safeParse(gymId).success) return { ok: false, error: "gymNotFound" };
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "sessionExpired" };

  let gyms: Gym[];
  try {
    gyms = (await loadGyms(auth.supabase, auth.userId)).gyms;
  } catch (error) {
    console.error("deleteGym: load", error);
    return { ok: false, error: "gymDeleteFailed" };
  }
  if (!gyms.some((g) => g.id === gymId)) return { ok: false, error: "gymNotFound" };
  if (gyms.length <= 1) return { ok: false, error: "gymLastCannotDelete" };

  const { error } = await auth.supabase.from("gyms").delete().eq("id", gymId).eq("owner_id", auth.userId);
  if (error) {
    const code = writeError(error, "deleteGym");
    return { ok: false, error: code === "gymLastCannotDelete" ? code : "gymDeleteFailed" };
  }

  revalidateEverything();
  return { ok: true };
}
