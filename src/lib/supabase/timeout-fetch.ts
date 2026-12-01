/**
 * Таймаут запитів до Supabase. Без нього запит, що "завис" (слабка мережа,
 * сервер не відповідає), тримав би сторінку в skeleton-і без кінця. З ним
 * запит обривається помилкою: на сервері — error.tsx з "Спробувати ще раз",
 * на клієнті — тост або офлайн-статус синхронізації.
 */

/** Скільки чекаємо на відповідь Supabase, мс. */
export const REQUEST_TIMEOUT_MS = 15_000;

/** Сигнал, що спрацьовує від будь-якого з двох (AbortSignal.any — не скрізь). */
function anySignal(a: AbortSignal, b: AbortSignal): AbortSignal {
  if (typeof AbortSignal.any === "function") return AbortSignal.any([a, b]);
  const controller = new AbortController();
  const abort = (s: AbortSignal) => () => controller.abort(s.reason);
  if (a.aborted) controller.abort(a.reason);
  else if (b.aborted) controller.abort(b.reason);
  else {
    a.addEventListener("abort", abort(a), { once: true });
    b.addEventListener("abort", abort(b), { once: true });
  }
  return controller.signal;
}

/** fetch з таймаутом; власний signal запиту (скасування) теж діє. */
export function withTimeout(base: typeof fetch, ms: number = REQUEST_TIMEOUT_MS): typeof fetch {
  return (input, init) => {
    const timeout = AbortSignal.timeout(ms);
    const own = init?.signal ?? (input instanceof Request ? input.signal : null);
    return base(input, { ...init, signal: own ? anySignal(own, timeout) : timeout });
  };
}
