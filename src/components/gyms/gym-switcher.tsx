"use client";

import { useOptimistic, useState, useTransition } from "react";
import Link from "next/link";
import { Check, ChevronDown, Loader2, MapPin, Plus, Settings2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { useErrorText } from "@/components/i18n/use-error-text";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { setActiveGym } from "@/lib/gyms/actions";
import { gymDisplayName, showGyms, type Gym } from "@/lib/gyms/rules";
import { cn } from "@/lib/utils";
import { AddGymDialog, useAfterGymChange } from "./add-gym-dialog";

/**
 * Тренування → Сьогодні, під / поруч із перемикачем програми.
 *  - один зал: лише непомітне посилання "+ Додати зал";
 *  - два і більше: pill "📍 Мій зал ▾" — список залів, "+ Додати зал",
 *    "Керувати залами". Вибір робить зал активним (toast "Зал: …").
 */
export function GymSwitcher({
  gyms,
  activeId,
  className,
}: {
  gyms: Gym[];
  activeId: string | null;
  className?: string;
}) {
  const t = useTranslations("gyms");
  const locale = useLocale();
  const errorText = useErrorText();
  const after = useAfterGymChange();
  const [adding, setAdding] = useState(false);
  const [optimisticId, setOptimisticId] = useOptimistic(activeId);
  const [pending, startTransition] = useTransition();

  // Міграцію залів ще не застосовано — нічого не показуємо.
  if (gyms.length === 0) return null;

  const dialog = <AddGymDialog open={adding} onOpenChange={setAdding} />;

  if (!showGyms(gyms)) {
    return (
      <>
        <button
          type="button"
          onClick={() => setAdding(true)}
          className={cn(
            "rounded-full px-1 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-primary/40 focus-visible:outline-none",
            className,
          )}
        >
          {t("addLink")}
        </button>
        {dialog}
      </>
    );
  }

  const current = gyms.find((g) => g.id === optimisticId) ?? gyms[0];
  const select = (gym: Gym) =>
    startTransition(async () => {
      setOptimisticId(gym.id);
      const result = await setActiveGym(gym.id);
      if (!result.ok) {
        toast.error(errorText(result.error));
        return;
      }
      toast.success(t("activated", { name: gymDisplayName(gym.name, locale) }));
      after(true);
    });

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={t("switchLabel", { name: gymDisplayName(current.name, locale) })}
          className={buttonVariants({
            variant: "outline-pill",
            size: "xs",
            className: cn("max-w-full px-3 text-[13px]", className),
          })}
        >
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <MapPin aria-hidden />}
          <span className="truncate">{gymDisplayName(current.name, locale)}</span>
          <ChevronDown aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64 max-w-[calc(100vw-2rem)]">
          <DropdownMenuLabel className="text-xs text-muted-foreground">{t("myGyms")}</DropdownMenuLabel>
          {gyms.map((g) => {
            const selected = g.id === current.id;
            return (
              <DropdownMenuItem
                key={g.id}
                disabled={pending}
                role="menuitemradio"
                aria-checked={selected}
                onSelect={() => {
                  if (!selected) select(g);
                }}
              >
                <Check aria-hidden className={cn(!selected && "invisible")} />
                <span className="line-clamp-2 min-w-0">{gymDisplayName(g.name, locale)}</span>
              </DropdownMenuItem>
            );
          })}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setAdding(true)}>
            <Plus aria-hidden />
            {t("add")}
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href="/settings#gyms">
              <Settings2 aria-hidden />
              {t("manage")}
            </Link>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog}
    </>
  );
}
