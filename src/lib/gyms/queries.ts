import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { defaultGym, gymScope, type Gym, type GymScope } from "./rules";

type Client = SupabaseClient<Database>;

/** Зали користувача + активний. */
export interface GymContext {
  /** Від першого створеного ("Мій зал") до найновішого. */
  gyms: Gym[];
  /** Активний зал (profiles.active_gym_id, інакше перший); null — залів немає. */
  activeId: string | null;
}

/** Помилки "таблиці / колонки ще немає" — міграцію залів не застосовано. */
const MISSING_SCHEMA = new Set(["42P01", "42703", "PGRST200", "PGRST204", "PGRST205"]);

export const EMPTY_GYMS: GymContext = { gyms: [], activeId: null };

/**
 * Зали й активний зал одним запитом кожен (паралельно). До застосування
 * міграції — порожній контекст: застосунок працює, як раніше.
 */
export async function loadGyms(supabase: Client, userId: string): Promise<GymContext> {
  const [gymsRes, profileRes] = await Promise.all([
    supabase
      .from("gyms")
      .select("id, name, machine_increment")
      .eq("owner_id", userId)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true }),
    supabase.from("profiles").select("active_gym_id").eq("id", userId).maybeSingle(),
  ]);
  if (gymsRes.error) {
    if (MISSING_SCHEMA.has(gymsRes.error.code)) return EMPTY_GYMS;
    throw gymsRes.error;
  }
  if (profileRes.error && !MISSING_SCHEMA.has(profileRes.error.code)) throw profileRes.error;

  const gyms: Gym[] = gymsRes.data.map((g) => ({
    id: g.id,
    name: g.name,
    machineIncrement: Number(g.machine_increment),
  }));
  const wanted = profileRes.data?.active_gym_id ?? null;
  const activeId = gyms.some((g) => g.id === wanted) ? wanted : (defaultGym(gyms)?.id ?? null);
  return { gyms, activeId };
}

/** Scope історії активного залу. */
export function activeScope(ctx: GymContext): GymScope | null {
  return gymScope(ctx.gyms, ctx.activeId);
}

/** Зал за id (або перший для null / невідомого). */
export function findGym(ctx: Pick<GymContext, "gyms">, gymId: string | null | undefined): Gym | null {
  return ctx.gyms.find((g) => g.id === gymId) ?? defaultGym(ctx.gyms);
}

/**
 * Кількість тренувань кожного залу (попередження перед видаленням).
 * Тренування без залу не рахуються. Один легкий запит на зал (залів мало).
 */
export async function countGymWorkouts(
  supabase: Client,
  userId: string,
  gyms: readonly Gym[],
): Promise<Record<string, number>> {
  const counts = await Promise.all(
    gyms.map(async (g) => {
      const { count, error } = await supabase
        .from("workouts")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .eq("gym_id", g.id);
      if (error) throw error;
      return [g.id, count ?? 0] as const;
    }),
  );
  return Object.fromEntries(counts);
}
