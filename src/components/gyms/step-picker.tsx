"use client";

import { useId } from "react";
import { useLocale, useTranslations } from "next-intl";
import { MACHINE_STEP_PRESETS } from "@/lib/gyms/schema";
import { formatNumber } from "@/lib/units";
import { cn } from "@/lib/utils";

/** Значення поля: пресет (5 / 10) або власний рядок вводу. */
export type StepValue = { kind: "preset"; kg: number } | { kind: "custom"; text: string };

export function stepValueFrom(kg: number): StepValue {
  return (MACHINE_STEP_PRESETS as readonly number[]).includes(kg)
    ? { kind: "preset", kg }
    : { kind: "custom", text: String(kg) };
}

/** Значення → кг (NaN — некоректний власний крок; перевіряє схема). */
export function stepValueKg(value: StepValue): number {
  return value.kind === "preset" ? value.kg : Number(value.text.replace(",", "."));
}

/** Сегмент "5 кг | 10 кг | своє" — крок тренажерів і блоків залу. */
export function StepPicker({
  value,
  onChange,
  invalid,
  describedBy,
}: {
  value: StepValue;
  onChange: (value: StepValue) => void;
  invalid?: boolean;
  describedBy?: string;
}) {
  const t = useTranslations("gyms");
  const locale = useLocale();
  const inputId = useId();
  const segment = (active: boolean) =>
    cn(
      "h-9 min-w-0 flex-1 rounded-full px-3 text-sm font-bold transition-colors focus-visible:ring-3 focus-visible:ring-primary/40 focus-visible:outline-none",
      active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
    );

  return (
    <div className="space-y-2">
      <div role="radiogroup" aria-label={t("dialog.step")} className="flex gap-1 rounded-full border border-foreground/10 bg-background/70 p-1">
        {MACHINE_STEP_PRESETS.map((kg) => {
          const active = value.kind === "preset" && value.kg === kg;
          return (
            <button
              key={kg}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange({ kind: "preset", kg })}
              className={segment(active)}
            >
              {t("stepValue", { value: formatNumber(kg, locale) })}
            </button>
          );
        })}
        <button
          type="button"
          role="radio"
          aria-checked={value.kind === "custom"}
          onClick={() => onChange(value.kind === "custom" ? value : { kind: "custom", text: "" })}
          className={segment(value.kind === "custom")}
        >
          {t("dialog.custom")}
        </button>
      </div>
      {value.kind === "custom" && (
        <div>
          <label htmlFor={inputId} className="mb-1.5 block text-xs font-medium text-muted-foreground">
            {t("dialog.customLabel")}
          </label>
          <input
            id={inputId}
            value={value.text}
            onChange={(e) => onChange({ kind: "custom", text: e.target.value })}
            inputMode="decimal"
            autoComplete="off"
            placeholder="2.5"
            aria-invalid={invalid}
            aria-describedby={describedBy}
            className="h-11 w-full rounded-full border border-line bg-background/70 px-5 text-[15px] outline-none focus-visible:border-primary/60 focus-visible:ring-3 focus-visible:ring-primary/20 aria-invalid:border-destructive/70"
          />
        </div>
      )}
    </div>
  );
}
