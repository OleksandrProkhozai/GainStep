"use client";

import { useCallback, useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { useErrorText } from "@/components/i18n/use-error-text";
import { refreshOfflineKit } from "@/components/programs/active-program";
import { ResponsiveModal } from "@/components/programs/responsive-modal";
import { Button } from "@/components/ui/button";
import { createGym } from "@/lib/gyms/actions";
import { DEFAULT_MACHINE_INCREMENT, gymDisplayName, GYM_NAME_MAX } from "@/lib/gyms/rules";
import { createGymSchema } from "@/lib/gyms/schema";
import { StepPicker, stepValueKg, type StepValue } from "./step-picker";

/**
 * Після зміни залів: перечитати сторінку (router.refresh) і кеш активної
 * програми для старту без мережі (історія тренажерів — для активного залу).
 */
export function useAfterGymChange() {
  const router = useRouter();
  return useCallback(
    (activeChanged: boolean) => {
      router.refresh();
      if (activeChanged) refreshOfflineKit();
    },
    [router],
  );
}

/**
 * "+ Додати зал": назва, крок тренажерів і блоків (5 кг | 10 кг | своє),
 * "Зробити активним" (увімкнено) і підказка про спільні програми.
 */
export function AddGymDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("gyms.dialog");
  return (
    <ResponsiveModal open={open} onOpenChange={onOpenChange} title={t("title")} description={t("hint")}>
      {open && <AddGymForm onDone={() => onOpenChange(false)} />}
    </ResponsiveModal>
  );
}

function AddGymForm({ onDone }: { onDone: () => void }) {
  const t = useTranslations("gyms.dialog");
  const tc = useTranslations("common");
  const locale = useLocale();
  const errorText = useErrorText();
  const after = useAfterGymChange();
  const id = useId();
  const [name, setName] = useState("");
  const [step, setStep] = useState<StepValue>({ kind: "preset", kg: DEFAULT_MACHINE_INCREMENT });
  const [makeActive, setMakeActive] = useState(true);
  const [error, setError] = useState<{ field: "name" | "step" | "form"; code: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const submit = () => {
    const parsed = createGymSchema.safeParse({ name, machineIncrement: stepValueKg(step), makeActive });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError({ field: issue?.path[0] === "name" ? "name" : "step", code: issue?.message ?? "invalidForm" });
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await createGym(parsed.data);
      if (!result.ok) {
        setError({ field: result.error.startsWith("gymName") ? "name" : "form", code: result.error });
        return;
      }
      toast.success(t("created", { name: gymDisplayName(result.gym.name, locale) }));
      after(parsed.data.makeActive);
      onDone();
    });
  };

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="space-y-4 px-4 pb-2 lg:px-5">
        <div>
          <label htmlFor={`${id}-name`} className="mb-1.5 block text-sm font-medium">
            {t("name")}
          </label>
          <input
            id={`${id}-name`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
            autoComplete="off"
            maxLength={GYM_NAME_MAX}
            placeholder={t("namePlaceholder")}
            aria-invalid={error?.field === "name"}
            aria-describedby={error?.field === "name" ? `${id}-error` : undefined}
            className="h-12 w-full rounded-full border border-line bg-background/70 px-5 text-[15px] outline-none focus-visible:border-primary/60 focus-visible:ring-3 focus-visible:ring-primary/20 aria-invalid:border-destructive/70"
          />
        </div>

        <div>
          <p className="mb-1.5 text-sm font-medium">{t("step")}</p>
          <StepPicker
            value={step}
            onChange={setStep}
            invalid={error?.field === "step"}
            describedBy={error?.field === "step" ? `${id}-error` : undefined}
          />
        </div>

        <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-2xl bg-foreground/4 px-4 py-2">
          <input
            type="checkbox"
            checked={makeActive}
            onChange={(e) => setMakeActive(e.target.checked)}
            className="size-5 shrink-0 cursor-pointer rounded accent-primary"
          />
          <span className="text-sm font-semibold">{t("makeActive")}</span>
        </label>

        {error && (
          <p id={`${id}-error`} role="alert" className="text-sm font-medium text-destructive">
            {errorText(error.code)}
          </p>
        )}
      </div>
      <div className="flex gap-2 px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+1rem)] lg:px-5 lg:pb-5">
        <Button type="button" variant="outline-pill" onClick={onDone} className="flex-1">
          {tc("cancel")}
        </Button>
        <Button type="submit" disabled={pending} aria-busy={pending} className="flex-1">
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          {t("create")}
        </Button>
      </div>
    </form>
  );
}
