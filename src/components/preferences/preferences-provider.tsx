"use client";

import { createContext, Suspense, use, useEffect, type ReactNode } from "react";
import { offlineStore } from "@/lib/offline/offline-store";
import type { WeightUnit } from "@/lib/units";
import type { Enums } from "@/types/database.types";

/** Налаштування, потрібні клієнтським компонентам. Джерело — getCurrentUser(). */
export interface ClientPreferences {
  unit: WeightUnit;
  /** Мінімальний відпочинок, с (0 — вимкнено). */
  minRestSeconds: number;
  /** "Довший відпочинок між вправами" (перехідний таймер). */
  transitionRestEnabled: boolean;
  /** Автозавершення тренування після неактивності, хв; null — вимкнено. Старі кеші — без поля. */
  autoFinishMinutes?: number | null;
  /** Ціль (profiles.goal): параметри нових вправ. Старі кеші — без поля. */
  goal?: Enums<"training_goal"> | null;
  /** Досвід (profiles.experience): профіль прогресії доданих вправ. Старі кеші — без поля. */
  experience?: Enums<"experience_level"> | null;
}

const PreferencesContext = createContext<Promise<ClientPreferences> | null>(null);

/**
 * Єдине клієнтське джерело unit і мінімального відпочинку. Layout передає
 * promise (не чекаючи його), а компоненти розгортають його через use()
 * у своїх Suspense-межах. Після збереження налаштувань router.refresh()
 * перерендерює layout з новим promise — усі екрани бачать нове значення.
 */
export function PreferencesProvider({
  preferences,
  children,
}: {
  preferences: Promise<ClientPreferences>;
  children: ReactNode;
}) {
  return (
    <PreferencesContext value={preferences}>
      {children}
      <Suspense fallback={null}>
        <RememberPreferences />
      </Suspense>
    </PreferencesContext>
  );
}

/** Кладе налаштування на пристрій — екран тренування без мережі бере їх звідти. */
function RememberPreferences() {
  const preferences = usePreferences();
  useEffect(() => {
    offlineStore.getState().setPreferences(preferences);
  }, [preferences]);
  return null;
}

function usePreferences(): ClientPreferences {
  const promise = use(PreferencesContext);
  if (!promise) throw new Error("usePreferences must be used within a PreferencesProvider");
  return use(promise);
}

/** Одиниці ваги користувача (kg / lb). У базі вага завжди в кг. */
export function useUnit(): WeightUnit {
  return usePreferences().unit;
}

/**
 * Мінімальний відпочинок з налаштувань, с (0 — вимкнено). Застосовується
 * через effectiveRest() при показі й у таймері; після зміни в Settings
 * router.refresh() дає новий promise, тож наступний відпочинок — з новим мінімумом.
 */
export function useMinRest(): number {
  return usePreferences().minRestSeconds;
}

/** Автозавершення тренування після неактивності, хв (Settings); null — вимкнено. */
export function useAutoFinishMinutes(): number | null {
  return usePreferences().autoFinishMinutes ?? null;
}

/** Ціль тренувань (Settings → Мета); null — не задано (параметри як для маси). */
export function useGoal(): Enums<"training_goal"> | null {
  return usePreferences().goal ?? null;
}

/** Досвід (Settings → Досвід) — профіль прогресії для вправ, доданих на клієнті. */
export function useExperience(): Enums<"experience_level"> | null {
  return usePreferences().experience ?? null;
}

/** Чи вмикати перехідний відпочинок між вправами (Settings → "Довший відпочинок між вправами"). */
export function useTransitionRestEnabled(): boolean {
  return usePreferences().transitionRestEnabled;
}
