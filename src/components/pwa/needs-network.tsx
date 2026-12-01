"use client";

import { WifiOff } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { useOnline } from "./use-online";

/**
 * Підказка під кнопкою, якій потрібна мережа (зберегти програму, експорт,
 * видалити акаунт…): без мережі кнопка неактивна, а тут — чому.
 * З мережею нічого не рендерить. id — для aria-describedby кнопки.
 */
export function NeedsNetworkHint({ id, className }: { id?: string; className?: string }) {
  const t = useTranslations("offline");
  const online = useOnline();
  if (online) return null;
  return (
    <p id={id} role="status" className={cn("flex items-center gap-1.5 text-xs text-muted-foreground", className)}>
      <WifiOff className="size-3.5 shrink-0" aria-hidden />
      {t("needsNetwork")}
    </p>
  );
}
