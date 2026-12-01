"use client";

import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { useLocale } from "next-intl";
import { gymDisplayName, showGyms, type Gym } from "@/lib/gyms/rules";

const GymsContext = createContext<readonly Gym[]>([]);

/** Зали користувача для бейджів (історія, прогрес). */
export function GymNamesProvider({ gyms, children }: { gyms: readonly Gym[]; children: ReactNode }) {
  return <GymsContext.Provider value={gyms}>{children}</GymsContext.Provider>;
}

/**
 * id залу → назва для показу. null — зал невідомий / без залу, або залів
 * менше двох (тоді інтерфейс залів не показується взагалі).
 */
export function useGymName() {
  const gyms = useContext(GymsContext);
  const locale = useLocale();
  const names = useMemo(() => new Map(gyms.map((g) => [g.id, gymDisplayName(g.name, locale)])), [gyms, locale]);
  const many = showGyms(gyms);
  return useCallback(
    (gymId: string | null | undefined) => (many && gymId ? (names.get(gymId) ?? null) : null),
    [many, names],
  );
}

/** Зали з провайдера (фільтр історії, перемикач прогресу). */
export function useGyms() {
  return useContext(GymsContext);
}
