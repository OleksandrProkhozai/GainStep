"use client";

import { useId, useState, useTransition } from "react";
import { Loader2, MapPin, Pencil, Plus, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { useErrorText } from "@/components/i18n/use-error-text";
import { NameDialog } from "@/components/programs/name-dialog";
import { ResponsiveModal } from "@/components/programs/responsive-modal";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { deleteGym, updateGym } from "@/lib/gyms/actions";
import { gymDisplayName, showGyms, type Gym } from "@/lib/gyms/rules";
import { gymNameSchema, machineIncrementSchema } from "@/lib/gyms/schema";
import { formatNumber } from "@/lib/units";
import { AddGymDialog, useAfterGymChange } from "./add-gym-dialog";
import { StepPicker, stepValueFrom, stepValueKg, type StepValue } from "./step-picker";

/**
 * Налаштування → "Зали": кожен зал з кнопкою перейменувати і кроком
 * тренажерів і блоків; "+ Додати зал". Видалити можна лише не останній зал
 * (з попередженням, якщо в залі є тренування).
 */
export function GymsCard({
  gyms,
  activeId,
  workoutCounts,
}: {
  gyms: Gym[];
  activeId: string | null;
  workoutCounts: Record<string, number>;
}) {
  const t = useTranslations("gyms");
  const id = useId();
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<Gym | null>(null);
  const [stepping, setStepping] = useState<Gym | null>(null);
  const [deleting, setDeleting] = useState<Gym | null>(null);
  const errorText = useErrorText();
  const after = useAfterGymChange();
  const locale = useLocale();

  // Міграцію залів ще не застосовано — картку не показуємо.
  if (gyms.length === 0) return null;
  const many = showGyms(gyms);

  return (
    <section id="gyms" aria-labelledby={id} className="scroll-mt-24 rounded-3xl border border-border bg-card p-4 sm:p-5">
      <header className="mb-3 flex items-center justify-between gap-3">
        <h2 id={id} className="font-heading text-lg font-bold">
          {t("settings.title")}
        </h2>
      </header>

      <ul className="divide-y divide-foreground/5">
        {gyms.map((g) => {
          const name = gymDisplayName(g.name, locale);
          return (
            <li key={g.id} className="flex items-start gap-3 py-3 first:pt-0">
              <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-foreground/5 text-muted-foreground">
                <MapPin className="size-4" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="min-w-0 truncate text-[15px] font-semibold">{name}</span>
                  {many && g.id === activeId && (
                    <span className="rounded-full bg-primary px-2 py-0.5 text-[11px] font-bold text-primary-foreground">
                      {t("settings.active")}
                    </span>
                  )}
                </p>
                <button
                  type="button"
                  onClick={() => setStepping(g)}
                  aria-label={`${t("settings.changeStep")}: ${name}`}
                  className="mt-0.5 inline-flex items-center gap-1 rounded-full text-left text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-primary/40 focus-visible:outline-none"
                >
                  {t("settings.step", { value: formatNumber(g.machineIncrement, locale) })}
                  <Pencil className="size-3.5 shrink-0" aria-hidden />
                </button>
                {many && (
                  <p className="text-xs text-muted-foreground">
                    {t("settings.workouts", { count: workoutCounts[g.id] ?? 0 })}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("settings.renameLabel", { name })}
                  onClick={() => setRenaming(g)}
                >
                  <Pencil aria-hidden />
                </Button>
                {many && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("settings.deleteLabel", { name })}
                    onClick={() => setDeleting(g)}
                    className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 aria-hidden />
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      <Button type="button" variant="outline-pill" className="mt-2 w-full" onClick={() => setAdding(true)}>
        <Plus aria-hidden />
        {t("add")}
      </Button>

      <AddGymDialog open={adding} onOpenChange={setAdding} />

      <NameDialog
        open={renaming !== null}
        onOpenChange={(open) => !open && setRenaming(null)}
        title={t("settings.renameTitle")}
        description={t("dialog.hint")}
        label={t("dialog.name")}
        initialValue={renaming ? gymDisplayName(renaming.name, locale) : ""}
        schema={gymNameSchema}
        submitLabel={t("settings.save")}
        onSubmit={async (name) => {
          if (!renaming) return null;
          const result = await updateGym({ id: renaming.id, name });
          if (!result.ok) return result.error;
          toast.success(t("settings.saved"));
          setRenaming(null);
          after(false);
          return null;
        }}
      />

      <StepDialog gym={stepping} onClose={() => setStepping(null)} onSaved={() => after(true)} />

      <DeleteGymDialog
        gym={deleting}
        workouts={deleting ? (workoutCounts[deleting.id] ?? 0) : 0}
        onClose={() => setDeleting(null)}
        onDelete={async (gym) => {
          const result = await deleteGym(gym.id);
          if (!result.ok) {
            toast.error(errorText(result.error));
            return;
          }
          toast.success(t("settings.deleted"));
          setDeleting(null);
          after(gym.id === activeId);
        }}
      />
    </section>
  );
}

/** Крок тренажерів і блоків залу (той самий сегмент, що в "Додати зал"). */
function StepDialog({ gym, onClose, onSaved }: { gym: Gym | null; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("gyms.settings");
  return (
    <ResponsiveModal
      open={gym !== null}
      onOpenChange={(open) => !open && onClose()}
      title={t("stepTitle")}
      description={t("stepHint")}
    >
      {gym && <StepForm key={gym.id} gym={gym} onClose={onClose} onSaved={onSaved} />}
    </ResponsiveModal>
  );
}

function StepForm({ gym, onClose, onSaved }: { gym: Gym; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("gyms.settings");
  const tc = useTranslations("common");
  const errorText = useErrorText();
  const id = useId();
  const [step, setStep] = useState<StepValue>(() => stepValueFrom(gym.machineIncrement));
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const parsed = machineIncrementSchema.safeParse(stepValueKg(step));
        if (!parsed.success) {
          setError(parsed.error.issues[0]?.message ?? "gymStepRange");
          return;
        }
        startTransition(async () => {
          const result = await updateGym({ id: gym.id, machineIncrement: parsed.data });
          if (!result.ok) {
            setError(result.error);
            return;
          }
          toast.success(t("saved"));
          onSaved();
          onClose();
        });
      }}
    >
      <div className="space-y-2 px-4 pb-2 lg:px-5">
        <StepPicker value={step} onChange={setStep} invalid={error !== null} describedBy={error ? `${id}-error` : undefined} />
        {error && (
          <p id={`${id}-error`} role="alert" className="text-sm font-medium text-destructive">
            {errorText(error)}
          </p>
        )}
      </div>
      <div className="flex gap-2 px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+1rem)] lg:px-5 lg:pb-5">
        <Button type="button" variant="outline-pill" onClick={onClose} className="flex-1">
          {tc("cancel")}
        </Button>
        <Button type="submit" disabled={pending} aria-busy={pending} className="flex-1">
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          {t("save")}
        </Button>
      </div>
    </form>
  );
}

function DeleteGymDialog({
  gym,
  workouts,
  onClose,
  onDelete,
}: {
  gym: Gym | null;
  workouts: number;
  onClose: () => void;
  onDelete: (gym: Gym) => Promise<void>;
}) {
  const t = useTranslations("gyms.settings");
  const tc = useTranslations("common");
  const locale = useLocale();
  const [pending, startTransition] = useTransition();
  return (
    <AlertDialog open={gym !== null} onOpenChange={(open) => !open && !pending && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("deleteTitle", { name: gym ? gymDisplayName(gym.name, locale) : "" })}</AlertDialogTitle>
          <AlertDialogDescription>{workouts > 0 ? t("deleteText") : t("deleteTextEmpty")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending} className={buttonVariants({ variant: "outline-pill" })}>
            {tc("cancel")}
          </AlertDialogCancel>
          <Button
            type="button"
            variant="destructive"
            disabled={pending}
            aria-busy={pending}
            onClick={() => gym && startTransition(() => onDelete(gym))}
          >
            {pending && <Loader2 className="animate-spin" aria-hidden />}
            {t("delete")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
