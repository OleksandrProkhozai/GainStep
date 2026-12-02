/**
 * Алгоритм автоматизованого планування прогресії навантаження (подвійна прогресія)
 * та визначення особистих рекордів.
 *
 * Подвійна прогресія: для вправи задано діапазон повторень [repMin; repMax].
 * Спортсмен працює з однією вагою, поступово збільшуючи кількість повторень.
 * Коли в усіх робочих підходах досягнуто repMax — вага збільшується на крок,
 * а повторення знову «скидаються» до нижньої межі діапазону. Якщо ж
 * DELOAD_SESSIONS тренувань поспіль були невдалими (сильний недобір до repMin
 * у кількох підходах) — вага знижується приблизно на 10% (deload).
 *
 * Модуль складається лише з чистих функцій: без React, Supabase і поточної
 * дати. Усі ваги — в кг.
 */

import { cleanFloat, epley1RM, roundToIncrement } from "./metrics";

// ───────────────────────────── Типи ─────────────────────────────

/** Результат одного підходу. */
export interface SetResult {
  /** Вага, кг. */
  weight: number;
  /** Кількість повторень. */
  reps: number;
  /** Чи підхід позначено виконаним (невиконані в розрахунках не враховуються). */
  isCompleted: boolean;
}

/** Одне тренування з історії конкретної вправи. */
export interface Session {
  sets: SetResult[];
  /** Початок тренування, ISO (для пояснення "Минулого разу (19 лист.)"); старі стани — без поля. */
  startedAt?: string;
}

/** Вхідні параметри алгоритму прогресії. */
export interface ProgressionInput {
  /** Історія вправи, впорядкована від НАЙНОВІШОГО тренування до найстарішого. */
  history: readonly Session[];
  /** Нижня межа діапазону повторень. */
  repMin: number;
  /** Верхня межа діапазону повторень. */
  repMax: number;
  /** Цільова кількість робочих підходів. */
  targetSets: number;
  /** Крок зміни ваги, кг (наприклад, 2.5 або 5). */
  increment: number;
  /**
   * Обладнання вправи (exercises.equipment). Для тренажера й блока вага
   * фізично кратна кроку (стек плит), тож рекомендація прив'язується до
   * сітки кроку. Вільна вага — без прив'язки: 22.5 кг гантель при кроці 2
   * — реальна вага.
   */
  equipment?: string;
  /**
   * Множник кроку збільшення ваги (профіль досвіду: початківець — 2 для
   * базових вправ на ноги). Діє лише на 'increase' і лише для вільної ваги:
   * тренажер / блок завжди додає крок стеку. Розвантаження — без множника.
   * За замовчуванням 1.
   */
  incrementMultiplier?: number;
  /**
   * Скільки останніх тренувань поспіль мають бути "усі підходи ≥ repMax",
   * щоб вага зросла (профіль досвіду: «Профі» — 2). За замовчуванням 1.
   */
  confirmSessions?: number;
}

/** Тренажер або блок: стек плит, вага лише кратна кроку. */
export function isStackEquipment(equipment: string | null | undefined): boolean {
  return equipment === "machine" || equipment === "cable";
}

/**
 * Вправа без ваги: equipment = bodyweight і в історії немає виконаних
 * підходів з вагою > 0. Зважені варіанти (віджимання з поясом) — звичайна
 * прогресія. Невиконані підходи не рахуються: їхня вага — лише підставлене
 * значення, а не піднята вага.
 */
export function isPureBodyweight(equipment: string | null | undefined, sessions: readonly Session[] = []): boolean {
  return (
    equipment === "bodyweight" && !sessions.some((s) => s.sets.some((set) => set.isCompleted && set.weight > 0))
  );
}

/**
 * Історія, придатна для алгоритму: у кожному тренуванні — лише виконані
 * підходи, тренування без жодного виконаного підходу вправи (вправу
 * пропустили) відкинуто. Порядок (від найновішого) зберігається, тож
 * "два тренування поспіль" — це два тренування, де вправу справді робили.
 */
export function withCompletedSets(history: readonly Session[]): Session[] {
  const result: Session[] = [];
  for (const s of history) {
    const sets = s.sets.filter((x) => x.isCompleted);
    if (sets.length > 0) result.push(s.startedAt === undefined ? { sets } : { sets, startedAt: s.startedAt });
  }
  return result;
}

export type SuggestionAction = "increase" | "same" | "deload" | "none";

/** Рекомендація на наступне тренування. */
export interface Suggestion {
  action: SuggestionAction;
  /** Рекомендована вага, кг; null — якщо історії немає. */
  weight: number | null;
  /** Зміна відносно робочої ваги останнього тренування, кг (0 для 'none'; для 'same' — 0, якщо вага кратна кроку). */
  delta: number;
  /** Пояснення для користувача. */
  reason: string;
}

/** Найкращі показники вправи за історію. */
export interface PersonalBest {
  /** Максимальна вага, піднята хоча б на 1 повторення, кг. */
  maxWeight: number;
  /** Найбільший розрахунковий 1ПМ за формулою Еплі, кг. */
  bestE1RM: number;
}

/** Допуск для порівняння дробових чисел (1ПМ). */
const EPSILON = 1e-9;

// ──────────────────────── Правило розвантаження ────────────────────────

/**
 * На скільки повторень нижче repMin має бути підхід, щоб вважатися
 * «сильним недобором»: reps ≤ repMin − DELOAD_REP_SHORTFALL (8–12 → ≤ 6).
 * Недобір на 1 повторення (7 з 8) — звичайне коливання, не провал.
 */
export const DELOAD_REP_SHORTFALL = 2;

/**
 * Скільки робочих підходів із сильним недобором робить тренування невдалим.
 * Для вправ з меншою кількістю цільових підходів поріг — min(цей, targetSets),
 * тож вправа з 1 підходом провалюється одним підходом.
 */
export const DELOAD_MIN_FAILED_SETS = 2;

/**
 * Скільки невдалих тренувань поспіль (за датою, від найновішого) дають
 * розвантаження −10%. Стільки ж останніх тренувань вправи передається
 * алгоритму з бази.
 */
export const DELOAD_SESSIONS = 2;

// ──────────────────────── Допоміжні функції ────────────────────────

/** Лише виконані підходи тренування. */
function completedSets(session: Session | undefined): SetResult[] {
  return session ? session.sets.filter((s) => s.isCompleted) : [];
}

/**
 * Робочі підходи тренування — виконані підходи з найбільшою вагою.
 * Розминкові (легші) підходи таким чином відкидаються.
 * Повертає робочу вагу та самі підходи; для тренування без виконаних
 * підходів — null.
 */
export function workingSets(
  session: Session | undefined,
): { weight: number; sets: SetResult[] } | null {
  const done = completedSets(session);
  if (done.length === 0) return null;
  const weight = Math.max(...done.map((s) => s.weight));
  return { weight, sets: done.filter((s) => s.weight === weight) };
}

/** Межа «сильного недобору»: підхід з reps ≤ цього значення (repMin 8 → 6). */
export function failRepsThreshold(repMin: number): number {
  return repMin - DELOAD_REP_SHORTFALL;
}

/** Скільки підходів із сильним недобором робить тренування невдалим: min(2, targetSets), не менше 1. */
export function failedSetsNeeded(targetSets: number): number {
  return Math.max(1, Math.min(DELOAD_MIN_FAILED_SETS, targetSets));
}

/** Робочі підходи тренування з сильним недобором (reps ≤ repMin − DELOAD_REP_SHORTFALL). */
export function shortfallSets(session: Session | undefined, repMin: number): SetResult[] {
  const working = workingSets(session);
  const limit = failRepsThreshold(repMin);
  return working === null ? [] : working.sets.filter((s) => s.reps <= limit);
}

/**
 * Невдале тренування (FAILED SESSION): робочих підходів із сильним
 * недобором не менше за min(DELOAD_MIN_FAILED_SETS, targetSets).
 * При 8–12 × 3: 7/6/6 — невдале (два підходи ≤ 6); 6/9/10 — ні (лише
 * один); 8/8/7 — ні (недобір лише 1 повторення).
 */
export function isFailedSession(session: Session | undefined, repMin: number, targetSets: number): boolean {
  return shortfallSets(session, repMin).length >= failedSetsNeeded(targetSets);
}

/**
 * Тренування на верхній межі: робочих підходів не менше targetSets і в
 * кожному reps ≥ repMax.
 */
export function allSetsAtTop(session: Session | undefined, repMax: number, targetSets: number): boolean {
  const working = workingSets(session);
  return working !== null && working.sets.length >= targetSets && working.sets.every((s) => s.reps >= repMax);
}

/** Скільки тренувань поспіль потрібно для збільшення (confirmSessions, не менше 1). */
export function sessionsToConfirm(input: Pick<ProgressionInput, "confirmSessions">): number {
  const n = input.confirmSessions ?? 1;
  return Number.isFinite(n) ? Math.max(1, Math.floor(n)) : 1;
}

/**
 * Крок збільшення ваги: increment × incrementMultiplier для вільної ваги,
 * для тренажера / блока — завжди крок стеку (без множника).
 */
export function increaseStep(input: Pick<ProgressionInput, "increment" | "incrementMultiplier" | "equipment">): number {
  const m = input.incrementMultiplier ?? 1;
  if (m === 1 || isStackEquipment(input.equipment) || !Number.isFinite(m) || m <= 0) return input.increment;
  return input.increment * m;
}

/** Чи `count` останніх тренувань поспіль — усі на верхній межі. */
function topInARow(history: readonly Session[], repMax: number, targetSets: number, count: number): boolean {
  if (history.length < count) return false;
  return history.slice(0, count).every((s) => allSetsAtTop(s, repMax, targetSets));
}

/**
 * Верхню межу взято в останньому тренуванні, але для збільшення потрібно
 * більше тренувань поспіль (confirmSessions > 1) — вага поки та сама.
 */
export function awaitingConfirmation(input: ProgressionInput): boolean {
  const need = sessionsToConfirm(input);
  if (need <= 1) return false;
  const history = withCompletedSets(input.history);
  if (!allSetsAtTop(history[0], input.repMax, input.targetSets)) return false;
  return !topInARow(history, input.repMax, input.targetSets, need);
}

/**
 * Чи DELOAD_SESSIONS останніх тренувань поспіль (від найновішого) — усі
 * невдалі. `history` — уже без пропущених тренувань (withCompletedSets).
 */
function failedInARow(history: readonly Session[], repMin: number, targetSets: number): boolean {
  if (history.length < DELOAD_SESSIONS) return false;
  return history.slice(0, DELOAD_SESSIONS).every((s) => isFailedSession(s, repMin, targetSets));
}

/**
 * Допуск «вага вже на сітці кроку», кг: вага користувача в lb, переведена
 * в кг, трохи не збігається з сіткою (110 lb = 49.9 кг ≈ 50). Не більше
 * чверті кроку, щоб для дрібних кроків сусідні значення не злипались.
 */
function gridTolerance(increment: number): number {
  return Math.min(0.25, increment / 4);
}

/** Найбільше кратне кроку, що не перевищує x (з допуском). */
function gridFloor(x: number, increment: number): number {
  const tol = gridTolerance(increment);
  return cleanFloat(Math.floor(cleanFloat((x + tol) / increment, 9)) * increment);
}

/** Найменше кратне кроку, не менше за x (з допуском). */
function gridCeil(x: number, increment: number): number {
  const tol = gridTolerance(increment);
  return cleanFloat(Math.ceil(cleanFloat((x - tol) / increment, 9)) * increment);
}

/** Чи вага на сітці кроку (з допуском). */
function onGrid(x: number, increment: number): boolean {
  return Math.abs(x - roundToIncrement(x, increment)) <= gridTolerance(increment);
}

/** Форматує вагу для тексту пояснення: 62.5, 60 (без зайвих нулів). */
function formatKg(weight: number): string {
  return String(cleanFloat(weight));
}

// ──────────────────────── Алгоритм прогресії ────────────────────────

/**
 * Розраховує рекомендовану вагу на наступне тренування за правилами
 * подвійної прогресії.
 *
 * Кроки:
 * 1. Немає історії або в останньому тренуванні немає виконаних підходів → 'none'.
 * 2. Робоча вага w = максимальна вага серед виконаних підходів останнього тренування.
 * 3. Якщо робочих підходів ≥ targetSets і в кожному reps ≥ repMax → 'increase' (w + increment).
 *    З confirmSessions = N умова має виконуватись у N останніх тренуваннях
 *    поспіль; крок вільної ваги множиться на incrementMultiplier.
 * 4. Інакше, якщо DELOAD_SESSIONS останніх тренувань поспіль — невдалі
 *    (isFailedSession: ≥ min(DELOAD_MIN_FAILED_SETS, targetSets) робочих
 *    підходів з reps ≤ repMin − DELOAD_REP_SHORTFALL) → 'deload'
 *    (≈ −10%, щонайменше на один крок, не менше 0).
 * 5. Інакше → 'same' (залишаємо w): недобір на 1 повторення, сильний
 *    недобір лише в одному підході, одне невдале тренування тощо.
 *
 * Для тренажера й блока (equipment) рекомендація завжди кратна кроку:
 * якщо в історії вага не на сітці (12.5 кг на блоці з кроком 5), вона не
 * тягнеться далі —
 * increase → наступне кратне вище (15), same → кратне нижче (10),
 * deload → −10% з округленням, але нижче за найближче кратне зверху.
 *
 * Перевірка 'increase' стоїть раніше за 'deload', тож має пріоритет.
 */
export function suggestNextWeight(input: ProgressionInput): Suggestion {
  const { repMin, repMax, targetSets, increment } = input;
  // Тренування, де вправу пропустили (жодного виконаного підходу), не
  // рахуються ні як "останнє", ні як "недобір".
  const history = withCompletedSets(input.history);
  // Прив'язка до сітки кроку — лише для тренажера / блока.
  const snap = isStackEquipment(input.equipment);

  // Крок 1. Немає даних для розрахунку.
  const last = workingSets(history[0]);
  if (last === null) {
    return {
      action: "none",
      weight: null,
      delta: 0,
      reason: "No history yet — pick a starting weight",
    };
  }

  // Вправа з власною вагою без обтяження: прогресія лише в повтореннях,
  // вагу не додаємо (інакше віджимання отримали б "+2.5 кг").
  if (isPureBodyweight(input.equipment, history)) {
    return { action: "same", weight: 0, delta: 0, reason: "Bodyweight — add reps" };
  }

  // Крок 2. Робоча вага останнього тренування.
  const w = last.weight;

  // Крок 3. Збільшення: усі цільові підходи виконано на верхній межі діапазону
  // (з confirmSessions — у стількох останніх тренуваннях поспіль).
  const confirm = sessionsToConfirm(input);
  if (topInARow(history, repMax, targetSets, confirm)) {
    // Тренажер / блок — від кратного кроку знизу: 40 → 45, 12.5 → 15 (крок 5).
    const weight = cleanFloat((snap ? gridFloor(w, increment) : w) + increaseStep(input));
    return {
      action: "increase",
      weight,
      delta: cleanFloat(weight - w),
      reason:
        confirm > 1
          ? `All sets reached ${repMax} reps in the last ${confirm} sessions`
          : `All sets reached ${repMax} reps last time`,
    };
  }

  // Крок 4. Розвантаження: невдалі тренування DELOAD_SESSIONS разів поспіль.
  if (failedInARow(history, repMin, targetSets)) {
    // −10%, округлене до кроку диска…
    const rounded = roundToIncrement(0.9 * w, increment);
    // …але щонайменше на один крок легше (інакше для малих ваг
    // округлення повернуло б ту саму вагу) і не менше нуля. Для тренажера /
    // блока крок відраховуємо від кратного зверху — результат лишається на сітці.
    const top = snap ? gridCeil(w, increment) : w;
    const weight = cleanFloat(Math.max(0, Math.min(rounded, top - increment)));
    return {
      action: "deload",
      weight,
      delta: cleanFloat(weight - w),
      reason: `${DELOAD_SESSIONS} failed sessions in a row (≤ ${failRepsThreshold(repMin)} reps) — deload −10%`,
    };
  }

  // Крок 5. Продовжуємо працювати з тією самою вагою. Тренажер / блок і вага
  // не на сітці (12.5 при кроці 5) — кратне нижче: важчу вагу ще не опановано.
  const weight = snap && !onGrid(w, increment) ? gridFloor(w, increment) : w;
  return {
    action: "same",
    weight,
    delta: cleanFloat(weight - w),
    reason: awaitingConfirmation(input)
      ? `Top of the range for the first time — repeat it to add weight`
      : `Keep ${formatKg(weight)} kg until all sets reach ${repMax} reps`,
  };
}

// ───────────────────────── Особисті рекорди ─────────────────────────

/** Чи може підхід претендувати на рекорд: виконаний і має хоча б 1 повторення. */
function isRecordCandidate(set: SetResult): boolean {
  return set.isCompleted && set.reps >= 1 && set.weight > 0;
}

/**
 * Найкращі показники за всі попередні тренування: максимальна вага та
 * найбільший 1ПМ (Еплі). Враховуються лише виконані підходи з reps ≥ 1.
 * Якщо таких підходів немає взагалі — null (історії немає).
 */
export function historyBest(sessions: readonly Session[]): PersonalBest | null {
  const candidates = sessions.flatMap((s) => s.sets).filter(isRecordCandidate);
  if (candidates.length === 0) return null;
  return {
    maxWeight: Math.max(...candidates.map((s) => s.weight)),
    bestE1RM: Math.max(...candidates.map((s) => epley1RM(s.weight, s.reps))),
  };
}

/**
 * Чи є підхід особистим рекордом відносно `best`:
 * вага більша за maxWeight АБО розрахунковий 1ПМ більший за bestE1RM.
 * Якщо попередньої історії немає (best = null) — це не рекорд:
 * перше тренування не повинно «засипати» користувача рекордами.
 */
export function isPR(set: SetResult, best: PersonalBest | null): boolean {
  if (best === null || !isRecordCandidate(set)) return false;
  return (
    set.weight > best.maxWeight + EPSILON ||
    epley1RM(set.weight, set.reps) > best.bestE1RM + EPSILON
  );
}

/**
 * Позначає рекорди в підходах поточного тренування.
 * Підходи перевіряються по черзі; після кожного рекорду `best` оновлюється,
 * тому наступний такий самий підхід уже не вважається рекордом.
 *
 * @param currentSets підходи поточного тренування в порядку виконання
 * @param previousSessions усі попередні тренування цієї вправи
 * @returns масив прапорців тієї ж довжини, що й currentSets
 */
export function detectPRs(
  currentSets: readonly SetResult[],
  previousSessions: readonly Session[],
): boolean[] {
  return markPRs(currentSets, historyBest(previousSessions));
}

/**
 * Те саме, що detectPRs, але з уже обчисленими найкращими показниками
 * історії. Зручно, коли `best` рахується на сервері один раз, а клієнт
 * перераховує рекорди наживо при кожній зміні підходів.
 */
export function markPRs(
  currentSets: readonly SetResult[],
  historyBestValue: PersonalBest | null,
): boolean[] {
  let best = historyBestValue;
  return currentSets.map((set) => {
    if (best === null || !isPR(set, best)) return false;
    best = {
      maxWeight: Math.max(best.maxWeight, set.weight),
      bestE1RM: Math.max(best.bestE1RM, epley1RM(set.weight, set.reps)),
    };
    return true;
  });
}
