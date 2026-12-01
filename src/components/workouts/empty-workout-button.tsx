"use client";

import { useId, useTransition } from "react";
import { unstable_rethrow } from "next/navigation";
import { Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { useErrorText } from "@/components/i18n/use-error-text";
import { NeedsNetworkHint } from "@/components/pwa/needs-network";
import { useOnline } from "@/components/pwa/use-online";
import { cn } from "@/lib/utils";
import { startEmptyWorkout } from "@/lib/workout/actions";

const base =
  "inline-flex h-12 items-center justify-center gap-2 rounded-full px-6 text-[15px] font-bold transition focus-visible:ring-3 focus-visible:ring-primary/40 focus-visible:outline-none active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50";

const variants = {
  primary: "bg-primary text-primary-foreground hover:bg-primary/90",
  secondary: "border border-foreground/15 text-foreground hover:bg-foreground/5",
} as const;

/**
 * "Вільне тренування" — старт без програми (server action startEmptyWorkout:
 * незавершене тренування продовжується). Потрібна мережа: picker вправ
 * читає бібліотеку з бази, тож без мережі кнопка неактивна з підказкою.
 */
export function EmptyWorkoutButton({
  label,
  variant = "primary",
  className,
}: {
  label: string;
  variant?: keyof typeof variants;
  className?: string;
}) {
  const errorText = useErrorText();
  const online = useOnline();
  const [pending, startTransition] = useTransition();
  const hintId = useId();

  const start = () =>
    startTransition(async () => {
      try {
        const result = await startEmptyWorkout();
        if (result?.error) toast.error(errorText(result.error));
      } catch (error) {
        unstable_rethrow(error); // redirect на екран тренування
        toast.error(errorText("workoutStartFailed"));
      }
    });

  return (
    <div className={cn("flex flex-col items-center gap-2", className)}>
      <button
        type="button"
        onClick={start}
        disabled={pending || !online}
        aria-busy={pending}
        aria-describedby={online ? undefined : hintId}
        className={cn(base, variants[variant], "w-full sm:w-auto")}
      >
        {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Plus className="size-4" aria-hidden />}
        {label}
      </button>
      <NeedsNetworkHint id={hintId} />
    </div>
  );
}
