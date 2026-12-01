"use client";

import { useState, useTransition } from "react";
import { Check, Loader2, MapPin } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { useErrorText } from "@/components/i18n/use-error-text";
import { useWeightFormat } from "@/components/i18n/use-format";
import { ResponsiveModal } from "@/components/programs/responsive-modal";
import { Button } from "@/components/ui/button";
import { defaultGym, gymDependent, gymDisplayName, showGyms, type Gym } from "@/lib/gyms/rules";
import { workingSets } from "@/lib/progression";
import { changeWorkoutGym } from "@/lib/workout/actions";
import type { WorkoutExercise } from "@/lib/workout/types";
import { cn } from "@/lib/utils";
import { useWorkout, useWorkoutStoreApi } from "./context";

/** Зал тренування: null — залів немає; many — інтерфейс залів видно (2+). */
export function useWorkoutGym() {
  const gyms = useWorkout((s) => s.gyms);
  const gymId = useWorkout((s) => s.gymId);
  const gym = gyms.find((g) => g.id === gymId) ?? defaultGym(gyms);
  return { gym, gyms, many: showGyms(gyms) };
}

/** Дрібна назва залу в шапці тренування (лише з двома і більше залами). */
export function WorkoutGymLabel({ className }: { className?: string }) {
  const { gym, many } = useWorkoutGym();
  const locale = useLocale();
  if (!many || !gym) return null;
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1 text-xs text-muted-foreground", className)}>
      <MapPin className="size-3 shrink-0" aria-hidden />
      <span className="truncate">{gymDisplayName(gym.name, locale)}</span>
    </span>
  );
}

/**
 * Тренажер / блок без історії в залі тренування: "Ще немає історії в цьому
 * залі" + дрібно "У «Мій зал»: 45 кг × 12" як орієнтир. null — показувати
 * звичайну підказку (вільна вага, є історія або зал один).
 */
export function useNoGymHistory(exercise: WorkoutExercise) {
  const t = useTranslations("gyms.workout");
  const fmt = useWeightFormat();
  const locale = useLocale();
  const { gyms, many } = useWorkoutGym();
  if (!many || !gymDependent(exercise) || exercise.history.length > 0) return null;
  const hint = exercise.otherGym;
  let elsewhere: string | null = null;
  if (hint && hint.sets.length > 0) {
    const working = workingSets({ sets: hint.sets });
    const top = working?.sets[0] ?? hint.sets[0];
    const other = gyms.find((g) => g.id === hint.gymId) ?? null;
    if (other) {
      elsewhere = t("elsewhere", {
        gym: gymDisplayName(other.name, locale),
        result: `${fmt.weight(top.weight)} × ${top.reps}`,
      });
    }
  }
  return { title: t("noHistory"), elsewhere };
}

/**
 * "Змінити зал" (меню "⋯"): workouts.gym_id → інший зал, підказки для
 * тренажерів і блоків перераховуються. Потрібна мережа.
 */
export function ChangeGymDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("gyms.workout");
  return (
    <ResponsiveModal open={open} onOpenChange={onOpenChange} title={t("changeTitle")} description={t("changeText")}>
      {open && <ChangeGymForm onDone={() => onOpenChange(false)} />}
    </ResponsiveModal>
  );
}

function ChangeGymForm({ onDone }: { onDone: () => void }) {
  const t = useTranslations("gyms.workout");
  const tc = useTranslations("common");
  const locale = useLocale();
  const errorText = useErrorText();
  const store = useWorkoutStoreApi();
  const { gym, gyms } = useWorkoutGym();
  const [selected, setSelected] = useState<Gym | null>(gym);
  const [pending, startTransition] = useTransition();

  const apply = () => {
    if (!selected || selected.id === gym?.id) return onDone();
    if (!navigator.onLine) {
      toast.error(t("needsNetwork"));
      return;
    }
    startTransition(async () => {
      const { workoutId, exercises } = store.getState();
      try {
        const result = await changeWorkoutGym(
          workoutId,
          selected.id,
          exercises.map((e) => e.exerciseId),
        );
        if (!result.ok) {
          toast.error(errorText(result.error));
          return;
        }
        store.getState().applyGym(result.gymId, result.updates);
        toast.success(t("changed", { name: gymDisplayName(selected.name, locale) }));
        onDone();
      } catch {
        toast.error(t("needsNetwork"));
      }
    });
  };

  return (
    <div>
      <div role="radiogroup" aria-label={t("changeTitle")} className="space-y-1 px-4 pb-2 lg:px-5">
        {gyms.map((g) => {
          const active = g.id === selected?.id;
          return (
            <button
              key={g.id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setSelected(g)}
              className={cn(
                "flex min-h-12 w-full items-center gap-3 rounded-2xl px-4 text-left text-[15px] font-semibold transition-colors focus-visible:ring-3 focus-visible:ring-primary/40 focus-visible:outline-none",
                active ? "bg-primary/12 text-foreground" : "hover:bg-foreground/5",
              )}
            >
              <MapPin className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{gymDisplayName(g.name, locale)}</span>
              <Check className={cn("size-4 shrink-0 text-accent-text", !active && "invisible")} aria-hidden />
            </button>
          );
        })}
      </div>
      <div className="flex gap-2 px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+1rem)] lg:px-5 lg:pb-5">
        <Button type="button" variant="outline-pill" onClick={onDone} className="flex-1" disabled={pending}>
          {tc("cancel")}
        </Button>
        <Button type="button" onClick={apply} disabled={pending} aria-busy={pending} className="flex-1">
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          {t("changeGym")}
        </Button>
      </div>
    </div>
  );
}
