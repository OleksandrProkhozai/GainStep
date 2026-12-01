import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Info, LayoutGrid } from "lucide-react";
import { ActiveProgramProvider } from "@/components/programs/active-program";
import { ChooseActiveProgram } from "@/components/programs/choose-active-program";
import { ActiveWorkoutBanner } from "@/components/workouts/active-workout-banner";
import { ProgramSwitcher } from "@/components/workouts/program-switcher";
import { DayCard } from "@/components/workouts/day-card";
import { EmptyWorkoutButton } from "@/components/workouts/empty-workout-button";
import { RecentWorkouts } from "@/components/workouts/recent-workouts";
import { WorkoutsSwitch } from "@/components/history/workouts-switch";
import { getLocale, getTranslations } from "next-intl/server";
import { getCurrentUser } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { getWorkoutsHubData } from "@/lib/workout/hub-queries";
import { GymSwitcher } from "@/components/gyms/gym-switcher";
import { loadGyms } from "@/lib/gyms/queries";
import { showGyms } from "@/lib/gyms/rules";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("workouts");
  return { title: t("title") };
}

/**
 * Хаб тренувань: незавершене тренування, старт будь-якого дня активної
 * програми та останні завершені тренування. Повна історія — /workouts/history.
 * Праворуч від «Почати тренування» — перемикач активної програми; без
 * активної (але з власними програмами) — «Виберіть активну програму».
 */
export default async function WorkoutsPage() {
  const user = await getCurrentUser();
  if (!user.onboarded) redirect("/onboarding");
  const [supabase, locale, t] = await Promise.all([createClient(), getLocale(), getTranslations("workouts")]);
  const [data, gymCtx] = await Promise.all([
    getWorkoutsHubData(supabase, user.id, locale),
    loadGyms(supabase, user.id),
  ]);
  const manyGyms = showGyms(gymCtx.gyms);
  const blocked = data.active !== null;

  return (
    <div className="space-y-7 md:space-y-9">
      <header className="flex flex-col gap-4 md:flex-row md:items-center md:gap-6">
        <div>
          <h1 className="font-heading text-[26px] leading-tight font-extrabold tracking-tight md:text-[32px]">
            {t("title")}
          </h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {t("subtitle")}
          </p>
        </div>
        <WorkoutsSwitch active="today" className="md:ml-auto" />
      </header>

      {data.active && <ActiveWorkoutBanner workout={data.active} />}

      <ActiveProgramProvider activeId={data.program?.id ?? null}>
      <section aria-labelledby="start-heading">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 id="start-heading" className="font-heading text-lg font-bold md:text-xl">
            {t("start")}
          </h2>
          {/* Зал: з одним залом — непомітне "+ Додати зал" під перемикачем програми,
              з кількома — pill поруч із ним. */}
          <div
            className={
              manyGyms
                ? "flex max-w-full flex-wrap items-center justify-end gap-2"
                : "flex max-w-full flex-col items-end gap-1"
            }
          >
            {data.program && <ProgramSwitcher programs={data.myPrograms} />}
            <GymSwitcher gyms={gymCtx.gyms} activeId={gymCtx.activeId} />
          </div>
        </div>

        {data.program && data.program.days.length > 0 ? (
          <>
            {blocked && (
              <p className="mb-3 flex items-center gap-2 text-sm text-muted-foreground">
                <Info className="size-4 shrink-0" aria-hidden />
                {t("blocked")}
              </p>
            )}
            <div className="grid gap-4 md:grid-cols-2 md:gap-5 lg:grid-cols-3">
              {data.program.days.map((day) => (
                <DayCard key={day.id} day={day} blocked={blocked} />
              ))}
            </div>
          </>
        ) : !data.program && data.myPrograms.length > 0 ? (
          <ChooseActiveProgram programs={data.myPrograms} />
        ) : (
          <div className="flex flex-col items-center rounded-2xl border border-foreground/10 bg-card px-6 py-12 text-center">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-primary/12 text-accent-text">
              <LayoutGrid className="size-6" aria-hidden />
            </span>
            <p className="mt-3 font-heading text-lg font-bold">{t("noProgram.title")}</p>
            <p className="mt-1 max-w-xs text-sm text-muted-foreground">
              {t("noProgram.text")}
            </p>
            <Link
              href="/programs"
              className="mt-5 inline-flex h-12 items-center justify-center gap-2 rounded-full bg-primary px-6 text-[15px] font-bold text-primary-foreground transition hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-primary/40 focus-visible:outline-none active:scale-[0.98]"
            >
              <LayoutGrid className="size-4" aria-hidden />
              {t("noProgram.cta")}
            </Link>
          </div>
        )}

        {/* Вільне тренування — без програми; поки триває інше, недоступне (як і дні). */}
        {!blocked && (
          <div className="mt-4 flex flex-col items-center gap-1 sm:flex-row sm:gap-3">
            <EmptyWorkoutButton variant="secondary" label={t("empty.title")} className="w-full sm:w-auto" />
            <p className="text-center text-xs text-muted-foreground sm:text-left">{t("empty.hint")}</p>
          </div>
        )}
      </section>
      </ActiveProgramProvider>

      <section aria-labelledby="recent-heading">
        <h2 id="recent-heading" className="mb-3 font-heading text-lg font-bold md:text-xl">
          {t("recent")}
        </h2>
        <RecentWorkouts workouts={data.recent} unit={user.unit} />
      </section>
    </div>
  );
}
