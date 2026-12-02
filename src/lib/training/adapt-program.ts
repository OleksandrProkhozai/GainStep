/**
 * Адаптація власної програми під ціль (серверна частина goal-profile.ts):
 * читає програму з днями й вправами і зберігає її ОДНИМ викликом RPC
 * save_program, де в кожного рядка підходи, повторення й відпочинок —
 * targetsFor(goal). Id днів і вправ, порядок, назви й перехідний
 * відпочинок не змінюються, тож save_program нічого не видаляє.
 *
 * Використовується після clone_program (онбординг, «Використати шаблон»)
 * і з діалогу «Адаптувати активну програму» в Налаштуваннях. Шаблони
 * (owner_id is null) не змінюються — save_program оновлює лише власні.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { localizedName } from "@/lib/i18n/names";
import { getTemplateNames, templateName } from "@/lib/programs/template-names";
import { adaptProgramPayload, type AdaptableProgram, type ProgramTargets, type TrainingGoal } from "./goal-profile";

type Client = SupabaseClient<Database>;

/** error — код повідомлення (errors.*). */
export type AdaptResult = { ok: true } | { ok: false; error: string };

const PROGRAM_SELECT = `id, name, owner_id,
  program_days ( id, name, position,
    program_exercises ( id, position, exercise_id, target_sets, rep_min, rep_max, rest_seconds, transition_rest_seconds,
      exercise:exercises ( name, name_uk, muscle_group, is_compound ) ) )`;

type ProgramRow = {
  id: string;
  name: string;
  owner_id: string | null;
  program_days: {
    id: string;
    name: string;
    position: number;
    program_exercises: (ProgramTargets & {
      id: string;
      position: number;
      exercise_id: string;
      transition_rest_seconds: number | null;
      exercise: { name: string; name_uk: string | null; muscle_group: string; is_compound: boolean } | null;
    })[];
  }[];
};

async function loadOwnProgram(supabase: Client, userId: string, programId: string): Promise<ProgramRow | null> {
  const { data, error } = await supabase
    .from("programs")
    .select(PROGRAM_SELECT)
    .eq("id", programId)
    .eq("owner_id", userId)
    .maybeSingle();
  if (error) throw error;
  return data as ProgramRow | null;
}

/** Рядок бази → вхід адаптації (дні й вправи за position). */
function toAdaptable(row: ProgramRow): AdaptableProgram {
  return {
    name: row.name,
    days: [...row.program_days]
      .sort((a, b) => a.position - b.position)
      .map((d) => ({
        id: d.id,
        name: d.name,
        exercises: [...d.program_exercises]
          .sort((a, b) => a.position - b.position)
          .map((pe) => ({
            id: pe.id,
            exercise_id: pe.exercise_id,
            target_sets: pe.target_sets,
            rep_min: pe.rep_min,
            rep_max: pe.rep_max,
            rest_seconds: pe.rest_seconds,
            transition_rest_seconds: pe.transition_rest_seconds,
            // Вправи, прихованої RLS, бути не може (власна або системна); про всяк випадок — ізолююча.
            exercise: {
              isCompound: pe.exercise?.is_compound ?? false,
              muscleGroup: pe.exercise?.muscle_group ?? "",
              name: pe.exercise?.name ?? null,
            },
          })),
      })),
  };
}

/**
 * Адаптувати власну програму під ціль одним save_program. goal = null —
 * нічого не робимо (значення шаблону лишаються як є).
 */
export async function adaptProgramToGoal(
  supabase: Client,
  userId: string,
  programId: string,
  goal: TrainingGoal | null,
): Promise<AdaptResult> {
  if (!goal) return { ok: true };
  let row: ProgramRow | null;
  try {
    row = await loadOwnProgram(supabase, userId, programId);
  } catch (error) {
    console.error("adaptProgramToGoal: load", error);
    return { ok: false, error: "programSaveFailed" };
  }
  if (!row) return { ok: false, error: "programNotFound" };
  const program = toAdaptable(row);
  // save_program вимагає хоча б одну вправу в кожному дні — порожню програму не чіпаємо.
  if (program.days.length === 0 || program.days.some((d) => d.exercises.length === 0)) {
    return { ok: false, error: "programInvalid" };
  }

  const { error } = await supabase.rpc("save_program", {
    p_program_id: programId,
    p_payload: adaptProgramPayload(program, goal),
  });
  if (error) {
    console.error("adaptProgramToGoal: save", error);
    return { ok: false, error: error.code === "22023" ? "programInvalid" : "programSaveFailed" };
  }
  return { ok: true };
}

/** Рядок активної програми для діалогу "Адаптувати під ціль" (назва — мовою інтерфейсу). */
export interface GoalPreviewRow extends ProgramTargets {
  key: string;
  name: string;
  exercise: { isCompound: boolean; muscleGroup: string; name: string | null };
}

export interface ActiveProgramTargets {
  id: string;
  name: string;
  rows: GoalPreviewRow[];
}

/**
 * Активна програма з параметрами вправ — для попереднього перегляду змін
 * у Налаштуваннях. null — активної програми немає.
 */
export async function loadActiveProgramTargets(
  supabase: Client,
  userId: string,
  locale: string,
): Promise<ActiveProgramTargets | null> {
  const [{ data: profile, error }, templateNames] = await Promise.all([
    supabase.from("profiles").select("active_program_id").eq("id", userId).maybeSingle(),
    getTemplateNames(supabase),
  ]);
  if (error) throw error;
  const programId = profile?.active_program_id;
  if (!programId) return null;
  const row = await loadOwnProgram(supabase, userId, programId);
  if (!row) return null;
  return {
    id: row.id,
    name: templateName(row.name, templateNames, locale),
    rows: [...row.program_days]
      .sort((a, b) => a.position - b.position)
      .flatMap((d) =>
        [...d.program_exercises]
          .sort((a, b) => a.position - b.position)
          .map((pe) => ({
            key: pe.id,
            name: pe.exercise ? localizedName(pe.exercise, locale) : "—",
            target_sets: pe.target_sets,
            rep_min: pe.rep_min,
            rep_max: pe.rep_max,
            rest_seconds: pe.rest_seconds,
            exercise: {
              isCompound: pe.exercise?.is_compound ?? false,
              muscleGroup: pe.exercise?.muscle_group ?? "",
              name: pe.exercise?.name ?? null,
            },
          })),
      ),
  };
}
