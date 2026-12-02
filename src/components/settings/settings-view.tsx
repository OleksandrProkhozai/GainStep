"use client";

import { useCallback, useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Check, Download, Loader2, Minus, Plus, Share, SquarePlus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useErrorText } from "@/components/i18n/use-error-text";
import { PendingButton } from "@/components/programs/pending-button";
import { promptInstall } from "@/components/pwa/install-prompt";
import { useInstallMode } from "@/components/pwa/use-install-mode";
import { NeedsNetworkHint } from "@/components/pwa/needs-network";
import { useOnline } from "@/components/pwa/use-online";
import { clearUserDeviceData } from "@/lib/offline/clear";
import { Switch } from "@/components/ui/switch";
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
import { signOut } from "@/lib/auth/actions";
import { deleteAccount, updateProfile } from "@/lib/profile/actions";
import { LOCALE_LABELS, LOCALES, type Locale } from "@/i18n/config";
import { getInitials } from "@/lib/profile/initials";
import {
  displayNameSchema,
  EXPERIENCES,
  formatRest,
  GOALS,
  NAME_LIMITS,
  REST_LIMITS,
  stepRest,
  UNITS,
  type Experience,
  type Goal,
  type ProfilePatch,
} from "@/lib/profile/schema";
import { unitLabel, type WeightUnit } from "@/lib/units";
import { cn } from "@/lib/utils";
import { purgeOtherWorkouts } from "@/lib/workout/store";
import { AUTO_FINISH_OPTIONS, type AutoFinishMinutes } from "@/lib/workout/auto-finish";
import { GymsCard } from "@/components/gyms/gyms-card";
import { adaptActiveProgramToGoal } from "@/lib/programs/actions";
import { formatScheme } from "@/lib/programs/draft";
import { goalChanges, type GoalChange, type ProgramTargets } from "@/lib/training/goal-profile";
import type { ActiveProgramTargets, GoalPreviewRow } from "@/lib/training/adapt-program";
import type { Gym } from "@/lib/gyms/rules";

export interface SettingsInitial {
  displayName: string | null;
  email: string | null;
  experience: Experience | null;
  goal: Goal | null;
  unit: WeightUnit;
  /** Мінімальний відпочинок, с (0 — вимкнено). */
  minRestSeconds: number;
  /** "Довший відпочинок між вправами". */
  transitionRestEnabled: boolean;
  /** Автозавершення тренування, хв; null — вимкнено. */
  autoFinishMinutes: AutoFinishMinutes | null;
  /** Поточна мова інтерфейсу (профіль / cookie / Accept-Language). */
  locale: Locale;
  /** Зали користувача, активний зал і кількість тренувань кожного. */
  gyms: { gyms: Gym[]; activeId: string | null; workoutCounts: Record<string, number> };
  /** Активна програма з параметрами вправ — діалог "Адаптувати під ціль"; null — немає. */
  activeProgram: ActiveProgramTargets | null;
}

const NAME_DEBOUNCE = 800;
const REST_DEBOUNCE = 500;
const SAVED_VISIBLE_MS = 2000;


/**
 * Settings: три картки в одну колонку. Без кнопки Save — кожна зміна
 * зберігається одразу (сегменти), з debounce (ім'я 800 мс, таймер 500 мс)
 * або на blur (ім'я). Оптимістичне оновлення з відкатом при помилці.
 */
export function SettingsView({ initial }: { initial: SettingsInitial }) {
  const t = useTranslations("settings");
  const [deleteOpen, setDeleteOpen] = useState(false);
  return (
    <div className="mx-auto w-full max-w-[640px] space-y-4">
      <h1 className="font-heading text-[26px] leading-tight font-extrabold tracking-tight md:text-[32px]">{t("title")}</h1>
      <ProfileCard initial={initial} />
      <PreferencesCard initial={initial} />
      <GymsCard gyms={initial.gyms.gyms} activeId={initial.gyms.activeId} workoutCounts={initial.gyms.workoutCounts} />
      <InstallAppCard />
      <AccountCard email={initial.email} />
      <div className="flex justify-center pt-1 pb-2">
        <button
          type="button"
          onClick={() => setDeleteOpen(true)}
          className="inline-flex h-11 items-center gap-2 rounded-full px-4 text-sm font-semibold text-destructive transition hover:bg-destructive/10 focus-visible:ring-3 focus-visible:ring-destructive/30 focus-visible:outline-none"
        >
          <Trash2 className="size-4" aria-hidden />
          {t("deleteAccount.link")}
        </button>
      </div>
      <DeleteAccountDialog open={deleteOpen} onOpenChange={setDeleteOpen} />
    </div>
  );
}

// ───────────── Збереження ─────────────

type SaveStatus = "idle" | "saving" | "saved";

/**
 * Стан збереження картки: "Saving…" → "Saved ✓" (2 с). Після успіху —
 * router.refresh(): layout перечитує профіль (unit, ім'я в шапці, таймер).
 */
function useProfileSaver() {
  const router = useRouter();
  const errorText = useErrorText();
  const [status, setStatus] = useState<SaveStatus>("idle");
  const inFlight = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const save = useCallback(
    async (patch: ProfilePatch, rollback: () => void) => {
      inFlight.current += 1;
      clearTimeout(timer.current);
      setStatus("saving");
      let result: Awaited<ReturnType<typeof updateProfile>>;
      try {
        result = await updateProfile(patch);
      } catch (error) {
        unstable_rethrow(error);
        // Без мережі / обрив запиту — як помилка збереження: відкат і тост.
        result = { ok: false, error: "settingsSaveFailed" };
      }
      inFlight.current -= 1;
      if (!result.ok) {
        rollback();
        toast.error(errorText(result.error));
        if (inFlight.current === 0) setStatus("idle");
        return false;
      }
      router.refresh();
      if (inFlight.current === 0) {
        setStatus("saved");
        timer.current = setTimeout(() => setStatus("idle"), SAVED_VISIBLE_MS);
      }
      return true;
    },
    [router, errorText],
  );

  return { status, save };
}

function SaveIndicator({ status }: { status: SaveStatus }) {
  const t = useTranslations("settings");
  return (
    <span aria-live="polite" className="flex min-h-5 items-center gap-1.5 text-xs font-medium text-muted-foreground">
      {status === "saving" && (
        <>
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
          {t("saving")}
        </>
      )}
      {status === "saved" && (
        <>
          {t("saved")}
          <Check className="size-4 text-accent-text" strokeWidth={2.5} aria-hidden />
        </>
      )}
    </span>
  );
}

// ───────────── Розмітка ─────────────

function SettingsCard({ title, status, children }: { title: string; status?: SaveStatus; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="rounded-3xl border border-border bg-card p-4 sm:p-5">
      <header className="mb-4 flex items-center justify-between gap-3">
        <h2 id={id} className="font-heading text-lg font-bold">
          {title}
        </h2>
        {status && <SaveIndicator status={status} />}
      </header>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

/** Рядок: на телефоні підпис над контролом, з sm — зліва від нього. */
function Row({ label, labelId, hint, children }: { label: string; labelId: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid gap-2 sm:grid-cols-[140px_minmax(0,1fr)] sm:items-center sm:gap-4">
      <span id={labelId} className="text-sm font-medium text-foreground/85">
        {label}
      </span>
      <div className="min-w-0">
        {children}
        {hint}
      </div>
    </div>
  );
}

/** Сегментований контрол-пігулка (radiogroup зі стрілками). */
function Segmented<T extends string>({
  labelId,
  options,
  value,
  onChange,
  dense = false,
  describedBy,
}: {
  labelId: string;
  options: readonly { value: T; label: string }[];
  value: T | null;
  onChange: (value: T) => void;
  /** Багато коротких варіантів (5 на 375px) — менші відступи й шрифт. */
  dense?: boolean;
  describedBy?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = options.findIndex((o) => o.value === value);

  const move = (delta: number) => {
    const next = (Math.max(current, 0) + delta + options.length) % options.length;
    onChange(options[next].value);
    refs.current[next]?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-labelledby={labelId}
      aria-describedby={describedBy}
      className="flex w-full gap-1 rounded-full bg-muted p-1"
    >
      {options.map((o, i) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active || (current === -1 && i === 0) ? 0 : -1}
            onClick={() => !active && onChange(o.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight" || e.key === "ArrowDown") {
                e.preventDefault();
                move(1);
              } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
                e.preventDefault();
                move(-1);
              }
            }}
            className={cn(
              "h-10 min-w-0 truncate rounded-full font-semibold transition focus-visible:ring-3 focus-visible:ring-primary/40 focus-visible:outline-none",
              // Щільний режим: ширина за вмістом ("Вимкнено" ширше за "30 хв") — 5 варіантів уміщаються на 375px.
              dense ? "flex-auto px-1.5 text-xs sm:text-[13px]" : "flex-1 px-3 text-sm",
              active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

// ───────────── Profile ─────────────

function ProfileCard({ initial }: { initial: SettingsInitial }) {
  const t = useTranslations("settings.profile");
  const te = useTranslations("common.enums");
  const errorText = useErrorText();
  const { status, save } = useProfileSaver();
  const ids = {
    name: useId(),
    email: useId(),
    experience: useId(),
    experienceHint: useId(),
    goal: useId(),
    goalHint: useId(),
  };
  // Діалог "Адаптувати активну програму" після зміни цілі (знімок змін на момент відкриття).
  const [adapt, setAdapt] = useState<{ goal: Goal; changes: GoalChange<GoalPreviewRow>[] } | null>(null);

  const [name, setName] = useState(initial.displayName ?? "");
  const [nameError, setNameError] = useState<string | null>(null);
  const savedName = useRef((initial.displayName ?? "").trim());
  const nameTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const [experience, setExperience] = useState(initial.experience);
  const [goal, setGoal] = useState(initial.goal);

  const commitName = (value: string) => {
    clearTimeout(nameTimer.current);
    const parsed = displayNameSchema.safeParse(value);
    if (!parsed.success) {
      setNameError(parsed.error.issues[0]?.message ?? "invalidValue");
      return;
    }
    setNameError(null);
    if (parsed.data === savedName.current) return;
    const previous = savedName.current;
    savedName.current = parsed.data;
    void save({ displayName: parsed.data }, () => {
      savedName.current = previous;
      setName(previous);
    });
  };

  useEffect(() => () => clearTimeout(nameTimer.current), []);

  const pick = <K extends "experience" | "goal">(key: K, next: NonNullable<SettingsInitial[K]>) => {
    if (key === "experience") {
      const prev = experience;
      setExperience(next as Experience);
      void save({ experience: next as Experience }, () => setExperience(prev));
    } else {
      const prev = goal;
      const nextGoal = next as Goal;
      setGoal(nextGoal);
      void save({ goal: nextGoal }, () => setGoal(prev)).then((ok) => {
        // Нові вправи вже отримують параметри цілі; активну програму — лише за згодою.
        const program = initial.activeProgram;
        if (!ok || !program) return;
        const changes = goalChanges(program.rows, nextGoal);
        if (changes.length > 0) setAdapt({ goal: nextGoal, changes });
      });
    }
  };

  return (
    <SettingsCard title={t("title")} status={status}>
      <div className="flex items-start gap-4">
        <span
          aria-hidden
          className="flex size-16 shrink-0 items-center justify-center rounded-full bg-primary font-heading text-xl font-extrabold text-primary-foreground sm:size-[72px] sm:text-2xl"
        >
          {getInitials(name, initial.email)}
        </span>
        <div className="min-w-0 flex-1 space-y-1.5">
          <label htmlFor={ids.name} className="sr-only">
            {t("name")}
          </label>
          <input
            id={ids.name}
            value={name}
            onChange={(e) => {
              const value = e.target.value;
              setName(value);
              clearTimeout(nameTimer.current);
              nameTimer.current = setTimeout(() => commitName(value), NAME_DEBOUNCE);
            }}
            onBlur={(e) => commitName(e.target.value)}
            maxLength={NAME_LIMITS.max}
            autoComplete="name"
            placeholder={t("namePlaceholder")}
            aria-invalid={nameError !== null}
            aria-describedby={nameError ? `${ids.name}-error` : ids.email}
            className="h-12 w-full rounded-full border border-input bg-background/60 px-5 text-[15px] font-semibold outline-none placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary/25 aria-invalid:border-destructive"
          />
          {nameError ? (
            <p id={`${ids.name}-error`} role="alert" className="px-5 text-xs font-medium text-destructive">
              {errorText(nameError)}
            </p>
          ) : (
            <p id={ids.email} className="truncate px-5 text-sm text-muted-foreground">
              {initial.email ?? t("noEmail")}
            </p>
          )}
        </div>
      </div>

      <Row
        label={t("experience")}
        labelId={ids.experience}
        hint={
          <p id={ids.experienceHint} className="mt-1.5 px-1 text-xs text-muted-foreground">
            {t("experienceHint")}
          </p>
        }
      >
        <Segmented
          labelId={ids.experience}
          describedBy={ids.experienceHint}
          options={EXPERIENCES.map((v) => ({ value: v, label: te(`experience.${v}`) }))}
          value={experience}
          onChange={(v) => pick("experience", v)}
        />
      </Row>
      <Row
        label={t("goal")}
        labelId={ids.goal}
        hint={
          <p id={ids.goalHint} className="mt-1.5 px-1 text-xs text-muted-foreground">
            {t("goalHint")}
          </p>
        }
      >
        <Segmented
          labelId={ids.goal}
          describedBy={ids.goalHint}
          options={GOALS.map((v) => ({ value: v, label: te(`goal.${v}`) }))}
          value={goal}
          onChange={(v) => pick("goal", v)}
        />
      </Row>
      {initial.activeProgram && (
        <GoalAdaptDialog
          programName={initial.activeProgram.name}
          state={adapt}
          onClose={() => setAdapt(null)}
        />
      )}
    </SettingsCard>
  );
}

// ───────────── Preferences ─────────────


/** Значення сегмента автозавершення: хвилини або "off". */
type AutoFinishValue = `${AutoFinishMinutes}` | "off";

function PreferencesCard({ initial }: { initial: SettingsInitial }) {
  const t = useTranslations("settings.preferences");
  const { status, save } = useProfileSaver();
  const ids = {
    unit: useId(),
    rest: useId(),
    language: useId(),
    transition: useId(),
    transitionHint: useId(),
    autoFinish: useId(),
    autoFinishHint: useId(),
  };
  const [transition, setTransition] = useState(initial.transitionRestEnabled);
  const [autoFinish, setAutoFinish] = useState<AutoFinishMinutes | null>(initial.autoFinishMinutes);
  const [locale, setLocale] = useState<Locale>(initial.locale);

  const [unit, setUnit] = useState<WeightUnit>(initial.unit);


  const [rest, setRest] = useState(initial.minRestSeconds);
  const savedRest = useRef(initial.minRestSeconds);
  const restTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(restTimer.current), []);

  const changeUnit = (next: WeightUnit) => {
    const prev = unit;
    setUnit(next);
    void save({ unit: next }, () => setUnit(prev));
  };

  /**
   * Мова: профіль + cookie (в server action) і router.refresh() у saver —
   * сторінка перемальовується новою мовою без перезавантаження вкладки;
   * активне тренування (Zustand, localStorage) не зачіпається.
   */
  const changeLocale = (next: Locale) => {
    const prev = locale;
    setLocale(next);
    void save({ locale: next }, () => setLocale(prev));
  };

  /** Перемикач перехідного відпочинку — автозбереження з відкатом при помилці. */
  const changeTransition = (next: boolean) => {
    const prev = transition;
    setTransition(next);
    void save({ transitionRestEnabled: next }, () => setTransition(prev));
  };

  /** Автозавершення — автозбереження з відкатом при помилці. */
  const changeAutoFinish = (next: AutoFinishValue) => {
    const prev = autoFinish;
    const minutes = next === "off" ? null : (Number(next) as AutoFinishMinutes);
    setAutoFinish(minutes);
    void save({ autoFinishMinutes: minutes }, () => setAutoFinish(prev));
  };

  const changeRest = (direction: 1 | -1) => {
    const next = stepRest(rest, direction);
    if (next === rest) return;
    setRest(next);
    clearTimeout(restTimer.current);
    restTimer.current = setTimeout(async () => {
      if (next === savedRest.current) return;
      const previous = savedRest.current;
      savedRest.current = next;
      await save({ minRestSeconds: next }, () => {
        savedRest.current = previous;
        setRest(previous);
      });
    }, REST_DEBOUNCE);
  };

  const stepBtn =
    "flex size-10 shrink-0 items-center justify-center rounded-full text-foreground transition hover:bg-foreground/8 focus-visible:ring-3 focus-visible:ring-primary/40 focus-visible:outline-none active:scale-95 disabled:pointer-events-none disabled:opacity-30";

  return (
    <SettingsCard title={t("title")} status={status}>
      <Row label={t("language")} labelId={ids.language}>
        <Segmented
          labelId={ids.language}
          options={LOCALES.map((l) => ({ value: l, label: LOCALE_LABELS[l] }))}
          value={locale}
          onChange={changeLocale}
        />
      </Row>
      <Row label={t("units")} labelId={ids.unit}>
        <Segmented
          labelId={ids.unit}
          options={UNITS.map((u) => ({ value: u, label: unitLabel(u, locale) }))}
          value={unit}
          onChange={changeUnit}
        />
      </Row>
      <Row
        label={t("rest")}
        labelId={ids.rest}
        hint={<p className="mt-1.5 px-1 text-xs text-muted-foreground">{t("restHint")}</p>}
      >
        <div role="group" aria-labelledby={ids.rest} className="flex w-full items-center gap-1 rounded-full bg-muted p-1 sm:max-w-[220px]">
          <button
            type="button"
            onClick={() => changeRest(-1)}
            disabled={rest <= REST_LIMITS.min}
            aria-label={t("restDecrease")}
            className={stepBtn}
          >
            <Minus className="size-4" aria-hidden />
          </button>
          <output aria-live="polite" className="flex-1 text-center text-[15px] font-bold tabular-nums">
            {formatRest(rest)}
          </output>
          <button
            type="button"
            onClick={() => changeRest(1)}
            disabled={rest >= REST_LIMITS.max}
            aria-label={t("restIncrease")}
            className={stepBtn}
          >
            <Plus className="size-4" aria-hidden />
          </button>
        </div>
      </Row>
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <label htmlFor={ids.transition} className="text-sm font-medium text-foreground/85">
            {t("transitionRest")}
          </label>
          <p id={ids.transitionHint} className="mt-0.5 text-xs text-muted-foreground">
            {t("transitionRestHint")}
          </p>
        </div>
        <Switch
          id={ids.transition}
          checked={transition}
          onCheckedChange={changeTransition}
          aria-describedby={ids.transitionHint}
        />
      </div>
      <Row
        label={t("autoFinish")}
        labelId={ids.autoFinish}
        hint={
          <p id={ids.autoFinishHint} className="mt-1.5 px-1 text-xs text-muted-foreground">
            {t("autoFinishHint")}
          </p>
        }
      >
        <Segmented
          dense
          labelId={ids.autoFinish}
          describedBy={ids.autoFinishHint}
          options={[
            ...AUTO_FINISH_OPTIONS.map((m) => ({ value: String(m) as AutoFinishValue, label: t(`autoFinishOptions.${m}`) })),
            { value: "off" as const, label: t("autoFinishOptions.off") },
          ]}
          value={autoFinish === null ? "off" : (String(autoFinish) as AutoFinishValue)}
          onChange={changeAutoFinish}
        />
      </Row>
    </SettingsCard>
  );
}

// ───────────── Install app ─────────────

/**
 * "Встановити застосунок": кнопка (Chrome / Android — подія
 * beforeinstallprompt) або підказка для Safari на iPhone. Уже встановлено
 * (display-mode: standalone) або браузер не вміє — картки немає.
 */
function InstallAppCard() {
  const t = useTranslations("pwa.install");
  const mode = useInstallMode();
  const [pending, startTransition] = useTransition();
  if (mode !== "prompt" && mode !== "ios") return null;

  return (
    <SettingsCard title={t("title")}>
      <div className="flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- іконка застосунку, 48 px */}
        <img src="/icons/icon-192.png" alt="" width={48} height={48} className="size-12 shrink-0 rounded-xl" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-foreground/85">{t("row")}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {mode === "ios"
              ? t.rich("iosHint", {
                  share: () => <Share className="inline size-3.5 -translate-y-px text-accent-text" aria-label={t("shareIcon")} />,
                  add: () => <SquarePlus className="inline size-3.5 -translate-y-px text-accent-text" aria-hidden />,
                })
              : t("hint")}
          </p>
        </div>
        {mode === "prompt" && (
          <Button
            size="sm"
            disabled={pending}
            className="shrink-0 rounded-full px-4 font-semibold"
            onClick={() => startTransition(async () => void (await promptInstall()))}
          >
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Download aria-hidden />}
            {t("button")}
          </Button>
        )}
      </div>
    </SettingsCard>
  );
}

// ───────────── Account ─────────────

function AccountCard({ email }: { email: string | null }) {
  const t = useTranslations("settings.account");
  const tc = useTranslations("common");
  return (
    <SettingsCard title={t("title")}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <span className="text-sm font-medium text-foreground/85">{t("email")}</span>
        <span className="min-w-0 truncate text-sm text-muted-foreground">{email ?? "—"}</span>
      </div>
      <form action={signOut}>
        <PendingButton variant="outline-pill" className="w-full">
          {tc("signOut")}
        </PendingButton>
      </form>
    </SettingsCard>
  );
}

// ───────────── Delete account ─────────────

const CONFIRM_WORD = "DELETE";

/** Скільки змін показувати в діалозі адаптації; решта — "+ ще N вправ". */
const ADAPT_PREVIEW_ROWS = 5;

/** "Жим штанги лежачи: 3 × 8–12 → 4 × 3–6, відпочинок 2:00 → 3:00". */
function changeText(
  change: GoalChange<GoalPreviewRow>,
  restText: (from: string, to: string) => string,
): string {
  const scheme = (x: ProgramTargets) => formatScheme({ targetSets: x.target_sets, repMin: x.rep_min, repMax: x.rep_max });
  const parts: string[] = [];
  if (scheme(change.from) !== scheme(change.to)) parts.push(`${scheme(change.from)} → ${scheme(change.to)}`);
  if (change.from.rest_seconds !== change.to.rest_seconds) {
    parts.push(restText(formatRest(change.from.rest_seconds), formatRest(change.to.rest_seconds)));
  }
  return `${change.row.name}: ${parts.join(", ")}`;
}

/**
 * "Адаптувати активну програму «…» під ціль «Сила»?" — перелік змін (до 5
 * рядків) і дві дії: застосувати (один save_program) або лишити програму
 * як є (ціль діє лише на нові вправи).
 */
function GoalAdaptDialog({
  programName,
  state,
  onClose,
}: {
  programName: string;
  state: { goal: Goal; changes: GoalChange<GoalPreviewRow>[] } | null;
  onClose: () => void;
}) {
  const t = useTranslations("settings.goalAdapt");
  const te = useTranslations("common.enums.goal");
  const errorText = useErrorText();
  const router = useRouter();
  const online = useOnline();
  const [pending, startTransition] = useTransition();
  const changes = state?.changes ?? [];
  const shown = changes.slice(0, ADAPT_PREVIEW_ROWS);
  const more = changes.length - shown.length;

  const apply = () =>
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof adaptActiveProgramToGoal>>;
      try {
        result = await adaptActiveProgramToGoal();
      } catch (error) {
        unstable_rethrow(error);
        toast.error(errorText("programSaveFailed"));
        return;
      }
      if (!result.ok) {
        toast.error(errorText(result.error));
        return;
      }
      toast.success(t("applied", { program: programName }));
      onClose();
      router.refresh();
    });

  return (
    <AlertDialog open={state !== null} onOpenChange={(open) => !open && !pending && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("title", { program: programName, goal: state ? te(state.goal) : "" })}
          </AlertDialogTitle>
          <AlertDialogDescription>{t("description")}</AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="space-y-1.5 rounded-2xl bg-foreground/4 px-4 py-3 text-sm">
          {shown.map((c) => (
            <li key={c.row.key} className="leading-snug [overflow-wrap:anywhere]">
              {changeText(c, (from, to) => t("rest", { from, to }))}
            </li>
          ))}
          {more > 0 && <li className="font-medium text-muted-foreground">{t("more", { count: more })}</li>}
        </ul>
        <NeedsNetworkHint />
        <AlertDialogFooter>
          <AlertDialogCancel className={buttonVariants({ variant: "outline-pill" })} disabled={pending}>
            {t("skip")}
          </AlertDialogCancel>
          <Button type="button" disabled={pending || !online} aria-busy={pending} onClick={apply}>
            {pending && <Loader2 className="animate-spin" aria-hidden />}
            {t("apply")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function DeleteAccountDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("settings.deleteAccount");
  const tc = useTranslations("common");
  const errorText = useErrorText();
  const router = useRouter();
  const inputId = useId();
  const [text, setText] = useState("");
  const [pending, startTransition] = useTransition();
  const online = useOnline();
  const confirmed = text.trim() === CONFIRM_WORD;

  const close = (next: boolean) => {
    if (pending) return;
    if (!next) setText("");
    onOpenChange(next);
  };

  const remove = () =>
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof deleteAccount>>;
      try {
        result = await deleteAccount();
      } catch (error) {
        unstable_rethrow(error);
        toast.error(errorText("accountDeleteFailed"));
        return;
      }
      if (!result.ok) {
        toast.error(errorText(result.error));
        return;
      }
      purgeOtherWorkouts([]); // локальні чернетки тренувань цього акаунта
      void clearUserDeviceData();
      toast.success(t("deleted"));
      router.replace("/login");
    });

  return (
    <AlertDialog open={open} onOpenChange={close}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("title")}</AlertDialogTitle>
          <AlertDialogDescription>{t("text")}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-1.5">
          <label htmlFor={inputId} className="text-sm font-medium">
            {t.rich("confirmLabel", { word: CONFIRM_WORD, b: (chunks) => <span className="font-bold">{chunks}</span> })}
          </label>
          <input
            id={inputId}
            value={text}
            onChange={(e) => setText(e.target.value)}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            className="h-12 w-full rounded-full border border-input bg-background/60 px-5 text-[15px] font-semibold tracking-wide outline-none focus-visible:border-destructive focus-visible:ring-3 focus-visible:ring-destructive/20"
          />
        </div>
        <NeedsNetworkHint />
        <AlertDialogFooter>
          <AlertDialogCancel className={buttonVariants({ variant: "outline-pill" })}>{tc("cancel")}</AlertDialogCancel>
          <Button
            type="button"
            variant="destructive"
            disabled={!confirmed || pending || !online}
            aria-busy={pending}
            onClick={remove}
          >
            {pending && <Loader2 className="animate-spin" aria-hidden />}
            {t("confirm")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
