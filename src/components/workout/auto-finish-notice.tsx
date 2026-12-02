"use client";

import { useEffect } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { dateFormat, toDayKey } from "@/lib/dates";
import { flushFinishQueue } from "@/lib/offline/flush";
import { offlineStore } from "@/lib/offline/offline-store";
import { autoFinishStaleWorkout } from "@/lib/workout/actions";
import { autoFinishOutcome, finishTimeFor, isStale } from "@/lib/workout/auto-finish";
import { readPersistedWorkout, removePersistedWorkout } from "@/lib/workout/store";

/** Id тренувань, про автозавершення яких уже показали toast (на цьому пристрої). */
const NOTIFIED_KEY = "gainstep-auto-finish-notified";
const NOTIFIED_LIMIT = 20;
/** Повторна перевірка при поверненні на вкладку — не частіше. */
const RECHECK_MS = 60_000;

function readNotified(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(NOTIFIED_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function writeNotified(ids: string[]) {
  try {
    localStorage.setItem(NOTIFIED_KEY, JSON.stringify(ids.slice(-NOTIFIED_LIMIT)));
  } catch {
    // Сховище недоступне — toast може повторитись, не критично.
  }
}

/**
 * Забуте тренування на пристрої (офлайн-гілка): та сама перевірка, що на
 * сервері, над локальним стором. Завершення ставиться в наявну чергу
 * (ідемпотентно за id) — OfflineSync відправить підходи й finishWorkout
 * з auto, щойно буде мережа. Повертає назву для toast або null.
 */
function finishStaleLocalWorkout(now: number): { id: string; name: string; outcome: "finish" | "discard" } | null {
  const offline = offlineStore.getState();
  const active = offline.active;
  const minutes = offline.preferences?.autoFinishMinutes ?? null;
  if (!active || minutes === null) return null;
  if (offline.finishes.some((f) => f.workoutId === active.workoutId)) return null;

  const persisted = readPersistedWorkout(active.workoutId);
  const startedAt = persisted?.meta?.startedAt;
  if (!persisted || !startedAt) return null;
  const activity = { startedAt, lastActivityAt: persisted.lastActivityAt ?? null };
  if (!isStale(activity, persisted.sets, minutes, now)) return null;

  const name = persisted.meta?.name ?? active.name;
  const outcome = autoFinishOutcome(persisted.sets);
  if (outcome === "discard" && persisted.created === false) {
    // Почате без мережі й нічого не виконано — на сервері його немає.
    removePersistedWorkout(active.workoutId);
    offline.clearActive(active.workoutId);
    return { id: active.workoutId, name, outcome };
  }
  offline.queueFinish({
    workoutId: active.workoutId,
    name,
    notes: persisted.notes,
    finishedAt: finishTimeFor(activity, persisted.sets),
    auto: true,
  });
  offline.clearActive(active.workoutId);
  return { id: active.workoutId, name, outcome };
}

/**
 * Автозавершення забутого тренування при відкритті застосунку (layout
 * (app)): спершу тренування на пристрої (офлайн-черга), потім сервер
 * (autoFinishStaleWorkout). Одноразовий toast "Забуте тренування «…»
 * завершено автоматично о 19:42" з кнопкою "Переглянути"; якщо щось
 * змінилось — router.refresh(), щоб зник банер "Тренування триває".
 */
export function AutoFinishNotice() {
  const t = useTranslations("autoFinish");
  const locale = useLocale();
  const router = useRouter();

  useEffect(() => {
    let lastRun = 0;
    let cancelled = false;

    const timeOf = (iso: string) => {
      const sameDay = toDayKey(iso) === toDayKey(new Date());
      return dateFormat(
        locale,
        sameDay ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" },
      ).format(new Date(iso));
    };

    const run = async () => {
      const now = Date.now();
      if (now - lastRun < RECHECK_MS) return;
      lastRun = now;

      const local = finishStaleLocalWorkout(now);
      if (local) {
        toast(local.outcome === "finish" ? t("localFinished", { name: local.name }) : t("discarded", { name: local.name }));
        // Сервер потім поверне його серед автоматично завершених — другий toast не потрібен.
        writeNotified([...readNotified(), local.id]);
      }
      if (!navigator.onLine) return;

      try {
        // Підходи забутого тренування з пристрою — на сервер раніше за серверну перевірку.
        if (local) await flushFinishQueue();
        const result = await autoFinishStaleWorkout();
        if (cancelled) return;

        const notified = readNotified();
        const fresh = result.finished.filter((w) => !notified.includes(w.id));
        // Найновіше — toast, решту лише позначаємо показаними.
        const [latest] = fresh;
        if (latest) {
          toast(t("finished", { name: latest.name, time: timeOf(latest.finishedAt) }), {
            duration: 10_000,
            action: { label: t("view"), onClick: () => router.push(`/workout/${latest.id}/summary`) },
          });
        }
        for (const w of result.discarded) toast(t("discarded", { name: w.name }));
        if (fresh.length > 0) writeNotified([...notified, ...fresh.map((w) => w.id)]);
        if (result.changed || local) router.refresh();
      } catch (error) {
        unstable_rethrow(error);
        // Мережа зникла — перевіримо наступного разу.
      }
    };

    const onVisible = () => {
      if (document.visibilityState === "visible") void run();
    };
    const first = setTimeout(() => void run(), 0);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", run);
    return () => {
      cancelled = true;
      clearTimeout(first);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", run);
    };
  }, [t, locale, router]);

  return null;
}
