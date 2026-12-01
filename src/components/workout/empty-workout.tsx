"use client";

import { Dumbbell, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { useScreen } from "./context";

/**
 * Тренування без жодної вправи (вільне тренування до першої вправи або
 * після закриття picker-а): пояснення й одна дія — "Додати вправу".
 */
export function EmptyWorkout({ className }: { className?: string }) {
  const t = useTranslations("workout");
  const { openAddExercise } = useScreen();
  return (
    <div
      className={cn(
        "flex flex-col items-center rounded-2xl border border-foreground/10 bg-card px-6 py-12 text-center",
        className,
      )}
    >
      <span className="flex size-12 items-center justify-center rounded-2xl bg-primary/12 text-accent-text">
        <Dumbbell className="size-6" aria-hidden />
      </span>
      <h2 className="mt-3 font-heading text-lg font-bold">{t("empty.title")}</h2>
      <p className="mt-1 max-w-xs text-sm text-muted-foreground">{t("empty.text")}</p>
      <button
        type="button"
        onClick={openAddExercise}
        className="mt-5 inline-flex h-12 items-center justify-center gap-2 rounded-full bg-primary px-6 text-[15px] font-bold text-primary-foreground transition hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-primary/40 focus-visible:outline-none active:scale-[0.98]"
      >
        <Plus className="size-4" aria-hidden />
        {t("addExercise")}
      </button>
    </div>
  );
}
