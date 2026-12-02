import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Dumbbell, Info } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { ActiveWorkoutBanner } from "@/components/workouts/active-workout-banner";
import { EmptyWorkoutButton } from "@/components/workouts/empty-workout-button";
import { getCurrentUser } from "@/lib/auth/session";
import { getTemplateNames, templateName } from "@/lib/programs/template-names";
import { createClient } from "@/lib/supabase/server";
import { finishStaleWorkouts } from "@/lib/workout/auto-finish-server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("workouts.empty");
  return { title: t("title"), description: t("text") };
}

/**
 * Вільне тренування — без програми: порожній склад, вправи додаються
 * через picker під час тренування. Якщо вже є незавершене тренування —
 * спершу його (одночасно активне лише одне).
 */
export default async function NewWorkoutPage() {
  const user = await getCurrentUser();
  if (!user.onboarded) redirect("/onboarding");
  const [supabase, locale, t] = await Promise.all([createClient(), getLocale(), getTranslations("workouts")]);
  // Забуте тренування не пропонуємо продовжити — спершу автозавершення.
  await finishStaleWorkouts(supabase, user.id);
  const [{ data: active, error }, names] = await Promise.all([
    supabase
      .from("workouts")
      .select("id, name, started_at")
      .eq("user_id", user.id)
      .eq("status", "in_progress")
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    getTemplateNames(supabase),
  ]);
  if (error) throw error;

  return (
    <div className="space-y-7 md:space-y-9">
      <header>
        <h1 className="font-heading text-[26px] leading-tight font-extrabold tracking-tight md:text-[32px]">
          {t("empty.title")}
        </h1>
        <p className="mt-0.5 text-sm text-muted-foreground">{t("empty.subtitle")}</p>
      </header>

      {active ? (
        <>
          <ActiveWorkoutBanner
            workout={{ id: active.id, name: templateName(active.name, names, locale), startedAt: active.started_at }}
          />
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Info className="size-4 shrink-0" aria-hidden />
            {t("blocked")}
          </p>
        </>
      ) : (
        <section className="flex flex-col items-center rounded-2xl border border-foreground/10 bg-card px-6 py-12 text-center">
          <span className="flex size-14 items-center justify-center rounded-2xl bg-primary/12 text-accent-text">
            <Dumbbell className="size-7" aria-hidden />
          </span>
          <h2 className="mt-4 font-heading text-lg font-bold">{t("empty.cardTitle")}</h2>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">{t("empty.text")}</p>
          <EmptyWorkoutButton label={t("empty.start")} className="mt-6 w-full sm:w-auto" />
          <Link
            href="/workouts"
            className="mt-3 inline-flex h-11 items-center justify-center rounded-full px-5 text-sm font-semibold text-muted-foreground transition hover:bg-foreground/5 hover:text-foreground focus-visible:ring-3 focus-visible:ring-primary/40 focus-visible:outline-none"
          >
            {t("empty.toProgram")}
          </Link>
        </section>
      )}
    </div>
  );
}
