"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { parseISO } from "date-fns";
import { useTranslations } from "next-intl";
import { useDateFns } from "@/components/i18n/use-format";
import { History, Plus, Scale } from "lucide-react";
import { toDayKey } from "@/lib/dates";
import {
  summarizeBodyWeight,
  toBodyUnit,
  weightDomain,
  type BodyWeightEntry,
} from "@/lib/progress/body-weight";
import { useUnit } from "@/components/preferences/preferences-provider";
import { LogWeightDialog } from "./log-weight-dialog";
import { Card, CardTitle, Delta, useProgressFormat } from "./parts";
import type { Point } from "./body-weight-plot";
import { WeightHistory } from "./weight-history";

/** Графік (Recharts) — окремим чанком після гідратації; висота контейнера задана — без стрибків. */
const BodyWeightPlot = dynamic(() => import("./body-weight-plot"), { ssr: false });

/**
 * Картка "Body weight": остання вага, зміна за вибраний на сторінці
 * період і графік записів періоду. Запис, редагування й видалення —
 * через діалоги "Log weight" та "History".
 */
export function BodyWeightCard({
  entries,
  periodFrom,
}: {
  /** Усі записи, від старих до нових. */
  entries: BodyWeightEntry[];
  /** Початок вибраного періоду, мс; null — уся історія. */
  periodFrom: number | null;
}) {
  const unit = useUnit();
  const t = useTranslations("progress.bodyWeight");
  const pf = useProgressFormat();
  const fmtDate = useDateFns();
  const unitText = pf.unit(unit);
  const [log, setLog] = useState<{ open: boolean; date: string | null }>({ open: false, date: null });
  const [historyOpen, setHistoryOpen] = useState(false);

  const fromKey = periodFrom === null ? null : toDayKey(new Date(periodFrom));
  const { latest, inPeriod, delta, since } = summarizeBodyWeight(entries, fromKey, unit);
  const points: Point[] = inPeriod.map((e) => ({
    t: parseISO(e.date).getTime(),
    value: toBodyUnit(e.weightKg, unit),
  }));
  const domain = weightDomain(points.map((p) => p.value));

  const openLog = (date: string | null) => setLog({ open: true, date });

  return (
    <Card className="flex flex-col">
      <header className="flex items-center justify-between gap-2">
        <CardTitle>{t("title")}</CardTitle>
        <div className="flex items-center gap-1">
          {entries.length > 0 && (
            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-semibold text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:ring-3 focus-visible:ring-primary/40 focus-visible:outline-none"
            >
              <History className="size-3.5" aria-hidden />
              {t("history")}
            </button>
          )}
          <button
            type="button"
            onClick={() => openLog(null)}
            className="inline-flex h-8 items-center gap-1 rounded-full border border-foreground/15 px-3 text-xs font-semibold transition-colors hover:bg-foreground/5 focus-visible:ring-3 focus-visible:ring-primary/40 focus-visible:outline-none"
          >
            <Plus className="size-3.5" aria-hidden />
            {t("log")}
          </button>
        </div>
      </header>

      {latest && (
        <div className="mt-1 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
          <p className="font-heading text-2xl font-extrabold tracking-tight md:text-[28px]">
            {pf.number(toBodyUnit(latest.weightKg, unit))}
            <span className="ml-1 text-sm font-semibold text-muted-foreground">{unitText}</span>
          </p>
          {delta !== null && since && (
            <span className="inline-flex items-baseline gap-1.5">
              <Delta value={delta} text={`${pf.signed(delta)} ${unitText}`} zeroText={`= 0 ${unitText}`} neutralDown />
              <span className="text-xs text-muted-foreground">{t("vs", { date: fmtDate(parseISO(since), "short") })}</span>
            </span>
          )}
        </div>
      )}

      {points.length < 2 ? (
        <div className="mt-3 flex min-h-[140px] flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-foreground/10 px-5 py-5 text-center">
          <span className="flex size-10 items-center justify-center rounded-xl bg-primary/12 text-accent-text">
            <Scale className="size-5" aria-hidden />
          </span>
          <p className="mt-2.5 max-w-[240px] text-sm text-muted-foreground">
            {t("empty")}
          </p>
        </div>
      ) : (
        <div className="mt-2 min-h-[150px] flex-1">
          <BodyWeightPlot points={points} domain={domain} />
        </div>
      )}

      <LogWeightDialog
        open={log.open}
        onOpenChange={(open) => setLog((s) => ({ ...s, open }))}
        entries={entries}
        initialDate={log.date}
      />
      <WeightHistory
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        entries={entries}
        onEdit={(date) => {
          setHistoryOpen(false);
          openLog(date);
        }}
      />
    </Card>
  );
}
