import { cache } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { isLocale, type Locale } from "@/i18n/config";
import { REST_LIMITS } from "@/lib/profile/schema";
import { toAutoFinishMinutes } from "@/lib/workout/auto-finish";
import { createClient } from "@/lib/supabase/server";

/**
 * Сесія і профіль поточного запиту; null — не залогінений (без редиректу).
 * Читає cookies, тому викликати лише всередині <Suspense>.
 * Обгорнуто в React cache(): у межах одного запиту layout, сторінка і
 * визначення мови (i18n/request.ts) отримують той самий результат без
 * повторних запитів до Supabase. Між запитами (і користувачами) не кешується.
 */
export const getSession = cache(async function getSession() {
  // Supabase перевіряє термін дії токена через Date.now(), що заборонено
  // під час пререндеру (Cache Components) — тож чекаємо реального запиту.
  await connection();
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (!claims) return null;

  const profile = await loadProfile(supabase, claims.sub);

  return {
    id: claims.sub,
    email: claims.email ?? null,
    displayName: profile?.display_name ?? null,
    onboarded: Boolean(profile?.onboarded_at),
    unit: profile?.unit ?? "kg",
    experience: profile?.experience ?? null,
    goal: profile?.goal ?? null,
    /** Мінімальний відпочинок, с (0 — вимкнено). */
    minRestSeconds: profile?.min_rest_seconds ?? REST_LIMITS.fallback,
    /** "Довший відпочинок між вправами" (за замовчуванням увімкнено). */
    transitionRestEnabled: profile?.transition_rest_enabled ?? TRANSITION_REST_FALLBACK,
    /** Автозавершення тренування, хв (30 / 60 / 90 / 120); null — вимкнено. */
    autoFinishMinutes: toAutoFinishMinutes(profile?.auto_finish_minutes),
    /** null — колонки ще немає (міграцію i18n не застосовано). */
    locale: (isLocale(profile?.locale) ? profile.locale : null) as Locale | null,
  };
});

/**
 * Поточний користувач для Server Components (Data Access Layer); без сесії —
 * редирект на /login. Єдине серверне джерело налаштувань профілю (unit,
 * таймер, рівень, ціль, мова). На клієнті unit і таймер віддає
 * PreferencesProvider з layout (useUnit / useMinRest), мову — next-intl.
 */
export const getCurrentUser = cache(async function getCurrentUser() {
  const session = await getSession();
  if (!session) redirect("/login");
  return session;
});

type Supabase = Awaited<ReturnType<typeof createClient>>;

type ProfileRow = {
  display_name: string | null;
  onboarded_at: string | null;
  unit: "kg" | "lb";
  experience: "beginner" | "intermediate" | "advanced" | null;
  goal: "strength" | "hypertrophy" | null;
  min_rest_seconds: number;
  locale: string | null;
  transition_rest_enabled: boolean;
  auto_finish_minutes: number | null;
};

/** Значення без міграції transition_rest — як default у базі (увімкнено). */
const TRANSITION_REST_FALLBACK = true;

async function loadProfile(supabase: Supabase, userId: string): Promise<ProfileRow | null> {
  const full = await supabase
    .from("profiles")
    .select(
      "display_name, onboarded_at, unit, experience, goal, min_rest_seconds, locale, transition_rest_enabled, auto_finish_minutes",
    )
    .eq("id", userId)
    .maybeSingle();
  if (full.error?.code !== "42703") return full.data;
  // Міграцію auto_finish ще не застосовано — автозавершення вимкнене.
  const noAutoFinish = await loadProfileWithoutAutoFinish(supabase, userId);
  return noAutoFinish ? { ...noAutoFinish, auto_finish_minutes: null } : null;
}

async function loadProfileWithoutAutoFinish(
  supabase: Supabase,
  userId: string,
): Promise<Omit<ProfileRow, "auto_finish_minutes"> | null> {
  const full = await supabase
    .from("profiles")
    .select("display_name, onboarded_at, unit, experience, goal, min_rest_seconds, locale, transition_rest_enabled")
    .eq("id", userId)
    .maybeSingle();
  if (full.error?.code !== "42703") return full.data;
  const withoutTransition = await loadLegacyProfile(supabase, userId);
  return withoutTransition ? { ...withoutTransition, transition_rest_enabled: TRANSITION_REST_FALLBACK } : null;
}

/** Профіль без transition_rest_enabled (міграцію transition_rest ще не застосовано). */
async function loadLegacyProfile(
  supabase: Supabase,
  userId: string,
): Promise<Omit<ProfileRow, "transition_rest_enabled" | "auto_finish_minutes"> | null> {
  const res = await supabase
    .from("profiles")
    .select("display_name, onboarded_at, unit, experience, goal, min_rest_seconds, locale")
    .eq("id", userId)
    .maybeSingle();
  // 42703 — нових колонок ще немає (міграції i18n / min_rest не застосовано).
  // Без цього профіль був би null і користувача кидало б в онбординг.
  if (res.error?.code === "42703") {
    // Спершу без min_rest_seconds (міграція min_rest), потім і без locale (i18n).
    const noMinRest = await supabase
      .from("profiles")
      .select("display_name, onboarded_at, unit, experience, goal, locale")
      .eq("id", userId)
      .maybeSingle();
    if (!noMinRest.error) {
      return noMinRest.data ? { ...noMinRest.data, min_rest_seconds: REST_LIMITS.fallback } : null;
    }
    const legacy = await supabase
      .from("profiles")
      .select("display_name, onboarded_at, unit, experience, goal")
      .eq("id", userId)
      .maybeSingle();
    return legacy.data ? { ...legacy.data, min_rest_seconds: REST_LIMITS.fallback, locale: null } : null;
  }
  return res.data;
}
