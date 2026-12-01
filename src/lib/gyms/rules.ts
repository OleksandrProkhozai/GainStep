/**
 * Зали — єдине місце правил (чисті функції, без Supabase і React).
 *
 * Вправи й програми однакові для всіх залів. Окремо для кожного залу
 * рахуються лише тренажери й блоки (gymDependent): у різних залах різні
 * фірми і стеки ваг. Вільні ваги (штанга, гантелі, гирі, власна вага) —
 * спільна історія для всіх залів.
 *
 *  - історія (підказка ваги, "Минулого разу", deload, рекорди):
 *    gymDependent — лише тренування поточного залу; інші — усі зали;
 *  - крок ваги: gymDependent — gyms.machine_increment залу; інші —
 *    exercises.weight_increment;
 *  - тренування з gym_id = null належить першому створеному залу ("Мій зал").
 *
 * progression.ts про зали не знає: йому передається вже відфільтрована
 * історія і готовий крок.
 */

/** Зал користувача. */
export interface Gym {
  id: string;
  name: string;
  /** Крок ваги тренажерів і блоків у цьому залі, кг. */
  machineIncrement: number;
}

/** Межі назви залу (як CHECK у gyms). */
export const GYM_NAME_MAX = 40;
/** Крок тренажерів за замовчуванням (як default у gyms). */
export const DEFAULT_MACHINE_INCREMENT = 5;
/** Назва залу, що створюється автоматично (міграція / реєстрація). */
export const DEFAULT_GYM_NAME = "Мій зал";

/** Зал, у якому рахується історія: поточний + перший створений (для gym_id = null). */
export interface GymScope {
  gymId: string;
  defaultGymId: string;
}

type WithEquipment = { equipment?: string | null } | string | null | undefined;

const equipmentOf = (exercise: WithEquipment) =>
  typeof exercise === "string" || exercise == null ? exercise : exercise.equipment;

/** Тренажер або блок: прогрес рахується окремо в кожному залі. */
export function gymDependent(exercise: WithEquipment): boolean {
  const equipment = equipmentOf(exercise);
  return equipment === "machine" || equipment === "cable";
}

/** Зал тренування: gym_id = null → перший створений зал користувача. */
export function resolveGymId(gymId: string | null | undefined, defaultGymId: string | null | undefined): string | null {
  return gymId ?? defaultGymId ?? null;
}

/**
 * Чи враховується тренування вправи в історії поточного залу.
 * Без scope (залів ще немає / старі стани) — усе, як раніше.
 */
export function inGymScope(
  session: { gymId?: string | null },
  exercise: WithEquipment,
  scope: GymScope | null | undefined,
): boolean {
  if (!scope || !gymDependent(exercise)) return true;
  return resolveGymId(session.gymId, scope.defaultGymId) === scope.gymId;
}

/** Історія вправи для поточного залу (порядок зберігається). */
export function sessionsForGym<T extends { gymId?: string | null }>(
  sessions: readonly T[],
  exercise: WithEquipment,
  scope: GymScope | null | undefined,
): T[] {
  return sessions.filter((s) => inGymScope(s, exercise, scope));
}

/**
 * Окремі історії для аналізу (рекорди, deload): вільні ваги — одна
 * спільна, тренажер — по одній на кожен зал. Порядок у групах зберігається.
 */
export function splitByGym<T extends { gymId?: string | null }>(
  sessions: readonly T[],
  exercise: WithEquipment,
  defaultGymId: string | null | undefined,
): { gymId: string | null; sessions: T[] }[] {
  if (!gymDependent(exercise)) return sessions.length > 0 ? [{ gymId: null, sessions: [...sessions] }] : [];
  const groups = new Map<string | null, T[]>();
  for (const s of sessions) {
    const key = resolveGymId(s.gymId, defaultGymId);
    const list = groups.get(key);
    if (list) list.push(s);
    else groups.set(key, [s]);
  }
  return [...groups.entries()].map(([gymId, list]) => ({ gymId, sessions: list }));
}

/** Крок ваги вправи, кг: тренажер / блок — крок залу, інше — крок вправи. */
export function exerciseIncrement(
  exercise: { equipment?: string | null; weightIncrement: number },
  gym: Pick<Gym, "machineIncrement"> | null | undefined,
): number {
  if (gym && gymDependent(exercise) && gym.machineIncrement > 0) return gym.machineIncrement;
  return exercise.weightIncrement;
}

/** Перший створений зал (список уже впорядковано за created_at). */
export function defaultGym<T extends { id: string }>(gyms: readonly T[]): T | null {
  return gyms[0] ?? null;
}

/** Scope для залу: null — залів немає (міграцію не застосовано) або зал невідомий. */
export function gymScope(gyms: readonly { id: string }[], gymId: string | null | undefined): GymScope | null {
  const first = defaultGym(gyms);
  if (!first) return null;
  const id = resolveGymId(gymId, first.id)!;
  return gyms.some((g) => g.id === id) ? { gymId: id, defaultGymId: first.id } : { gymId: first.id, defaultGymId: first.id };
}

/** Назва для показу: автоматична "Мій зал" англійською — "My gym". */
export function gymDisplayName(name: string, locale: string): string {
  return name === DEFAULT_GYM_NAME && locale !== "uk" ? "My gym" : name;
}

/** Інтерфейс залів видно лише з двома і більше залами. */
export function showGyms(gyms: readonly unknown[]): boolean {
  return gyms.length > 1;
}
