"use client";

import { WifiOff } from "lucide-react";
import { useTranslations } from "next-intl";
import { useOnline } from "./use-online";

/**
 * Глобальний банер "Немає інтернету" (події offline / online) у каркасі
 * застосунку. Екран тренування поза каркасом — там свій офлайн-індикатор
 * (ConnectionPill). Регіон aria-live є завжди, щоб зчитувач озвучив появу.
 */
export function NoInternetBanner() {
  const t = useTranslations("offline.noInternet");
  const online = useOnline();
  return (
    <div role="status" aria-live="polite">
      {!online && (
        <div className="mb-4 flex items-start gap-3 rounded-2xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm md:mb-6">
          <WifiOff className="mt-0.5 size-4 shrink-0 text-amber-300" aria-hidden />
          <p>
            <span className="font-semibold">{t("title")}</span>
            <span className="text-muted-foreground"> · {t("text")}</span>
          </p>
        </div>
      )}
    </div>
  );
}
