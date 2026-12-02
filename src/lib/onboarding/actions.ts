"use server";

import { redirect } from "next/navigation";
import { getRequestLocale } from "@/i18n/locale";
import { createClient } from "@/lib/supabase/server";
import { adaptProgramToGoal } from "@/lib/training/adapt-program";
import type { TrainingGoal } from "@/lib/training/goal-profile";
import {
  onboardingSchema,
  toKg,
  type OnboardingInput,
} from "@/lib/validations/onboarding";

/** Коди помилок (errors.*) — текст підставляє клієнт. */
export type OnboardingResult = {
  error:
    | "invalidForm"
    | "weightRange"
    | "weightRequired"
    | "weightOneDecimal"
    | "profileLoadFailed"
    | "bodyWeightSaveFailed"
    | "preferencesSaveFailed"
    | "finishFailed"
    | "programSetupFailed"
    | "programUnavailable";
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Дата запису ваги: локальна дата клієнта, якщо вона в межах доби від
 * серверної (часові пояси), інакше — серверна UTC-дата.
 */
function resolveRecordedOn(clientDate: string) {
  const serverDate = new Date().toISOString().slice(0, 10);
  const diff = Math.abs(Date.parse(clientDate) - Date.parse(serverDate));
  return diff <= DAY_MS ? clientDate : serverDate;
}

/**
 * Завершення онбордингу. Кроки ідемпотентні, щоб повторна спроба після
 * помилки не створювала дублікатів: вага — upsert на дату, програма —
 * повторно використовується, якщо вже клонована з цього шаблону.
 * onboarded_at записується останнім.
 */
export async function completeOnboarding(
  values: OnboardingInput,
): Promise<OnboardingResult> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const userId = auth?.claims?.sub;
  if (!userId) redirect("/login");

  const parsed = onboardingSchema.safeParse(values);
  if (!parsed.success) {
    const code = parsed.error.issues[0]?.message;
    return {
      error: code === "weightRange" || code === "weightRequired" || code === "weightOneDecimal" ? code : "invalidForm",
    };
  }
  const { weight, unit, experience, goal, templateId, today } = parsed.data;
  // Мова, якою користувач проходить онбординг, стає мовою профілю.
  const locale = await getRequestLocale();

  // 1. Уже пройдено — нічого не перезаписуємо.
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("onboarded_at")
    .eq("id", userId)
    .maybeSingle();
  if (profileError || !profile) {
    console.error("onboarding: load profile", profileError);
    return { error: "profileLoadFailed" };
  }
  if (profile.onboarded_at) redirect("/");

  // 2. Вага тіла (завжди в кг) на сьогодні.
  const { error: weightError } = await supabase
    .from("body_weight_entries")
    .upsert(
      {
        user_id: userId,
        weight: toKg(weight, unit),
        recorded_on: resolveRecordedOn(today),
      },
      { onConflict: "user_id,recorded_on" },
    );
  if (weightError) {
    console.error("onboarding: body weight", weightError);
    return { error: "bodyWeightSaveFailed" };
  }

  // 3. Рівень, ціль, одиниці.
  const { error: prefsError } = await supabase
    .from("profiles")
    .update({ experience, goal, unit, locale })
    .eq("id", userId);
  if (prefsError) {
    console.error("onboarding: preferences", prefsError);
    return { error: "preferencesSaveFailed" };
  }

  // 4. Програма з шаблону (для Custom — без програми).
  let activeProgramId: string | null = null;
  if (templateId) {
    const programId = await getOrCloneProgram(supabase, userId, templateId, goal);
    if ("error" in programId) return programId;
    activeProgramId = programId.id;
  }

  // 5. Фіналізація — лише коли все попереднє вдалося.
  const { error: finishError } = await supabase
    .from("profiles")
    .update({
      active_program_id: activeProgramId,
      onboarded_at: new Date().toISOString(),
    })
    .eq("id", userId);
  if (finishError) {
    console.error("onboarding: finish", finishError);
    return { error: "finishFailed" };
  }

  redirect("/");
}

type Supabase = Awaited<ReturnType<typeof createClient>>;

async function getOrCloneProgram(
  supabase: Supabase,
  userId: string,
  templateId: string,
  /** Ціль — діапазони й відпочинок копії адаптуються під неї (goal-profile.ts). */
  goal: TrainingGoal,
): Promise<{ id: string } | OnboardingResult> {
  // Програма вже клонована попередньою (невдалою) спробою?
  const { data: existing, error: existingError } = await supabase
    .from("programs")
    .select("id")
    .eq("owner_id", userId)
    .eq("source_template_id", templateId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (existingError) {
    console.error("onboarding: find program", existingError);
    return { error: "programSetupFailed" };
  }
  if (existing) return { id: existing.id };

  // Клонуємо лише справжні шаблони (owner_id is null).
  const { data: template, error: templateError } = await supabase
    .from("programs")
    .select("id")
    .eq("id", templateId)
    .is("owner_id", null)
    .maybeSingle();
  if (templateError || !template) {
    console.error("onboarding: template", templateError);
    return { error: "programUnavailable" };
  }

  const { data: newId, error: cloneError } = await supabase.rpc(
    "clone_program",
    // Назви шаблону й днів — мовою інтерфейсу (name_uk для uk).
    { template_id: templateId, p_locale: await getRequestLocale() },
  );
  if (cloneError || !newId) {
    console.error("onboarding: clone program", cloneError);
    return { error: "programSetupFailed" };
  }
  // Значення шаблону → під ціль (один save_program). Не вдалося — програма
  // однаково робоча зі значеннями шаблону, онбординг не зупиняємо.
  const adapted = await adaptProgramToGoal(supabase, userId, newId, goal);
  if (!adapted.ok) console.error("onboarding: adapt program", adapted.error);
  return { id: newId };
}
