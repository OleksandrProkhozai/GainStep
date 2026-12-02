import Link from "next/link";
import { Clock, Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

/**
 * "Завершено автоматично" (забуте тренування) + "Змінити час завершення"
 * — на підсумку й на сторінці тренування в історії. Кнопка веде на
 * редагування до поля "Завершення". editable = false — тренування ще не
 * на сервері (локальний підсумок без мережі).
 */
export function AutoFinishedNote({
  workoutId,
  editable = true,
  className,
}: {
  workoutId: string;
  editable?: boolean;
  className?: string;
}) {
  const t = useTranslations("autoFinish");
  return (
    <div className={cn("flex flex-wrap items-center justify-center gap-2", className)}>
      <span className="inline-flex items-center gap-1.5 rounded-full bg-orange-400/12 px-2.5 py-1 text-xs font-semibold text-orange-300">
        <Clock className="size-3.5" aria-hidden />
        {t("badge")}
      </span>
      {editable && (
        <Link
          href={`/workouts/${workoutId}/edit#finish`}
          className="inline-flex h-10 items-center gap-1.5 rounded-full border border-foreground/12 px-3 text-xs font-semibold text-foreground transition hover:bg-foreground/5 focus-visible:ring-3 focus-visible:ring-primary/40 focus-visible:outline-none"
        >
          <Pencil className="size-3.5" aria-hidden />
          {t("changeFinish")}
        </Link>
      )}
    </div>
  );
}
