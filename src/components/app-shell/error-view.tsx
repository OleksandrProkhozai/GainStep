"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect } from "react";
import { ArrowLeft, RotateCcw } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Logo } from "./logo";

/**
 * "Щось пішло не так" для error.tsx сегментів: "Спробувати ще раз"
 * (retry — повторне завантаження й рендер сегмента; у Next 16 це заміна
 * reset) і "На головну". У dev — текст помилки дрібно (у production Next
 * його ховає, лишається digest).
 * `fullPage` — для сегментів поза каркасом (екран тренування, логін).
 */
export function ErrorView({
  error,
  retry,
  fullPage = false,
}: {
  /** Кинуте значення: з Server Components — Error, з клієнта — будь-що. */
  error: unknown;
  retry: () => void;
  fullPage?: boolean;
}) {
  const t = useTranslations("common.error");
  const message = error instanceof Error ? error.message : null;
  const digest = error instanceof Error && "digest" in error && typeof error.digest === "string" ? error.digest : null;

  useEffect(() => {
    console.error(error);
  }, [error]);

  const content = (
    <div role="alert" className="flex max-w-md flex-col items-center text-center">
      <span className="relative flex size-24 items-center justify-center overflow-hidden rounded-full bg-primary/12 ring-1 ring-primary/30">
        <Image src="/muscles/default.webp" alt="" fill sizes="96px" className="object-cover opacity-80 grayscale" />
      </span>
      <h1 className="mt-6 font-heading text-2xl font-extrabold tracking-tight md:text-[28px]">{t("title")}</h1>
      <p className="mt-2 text-[15px] text-muted-foreground">{t("text")}</p>
      {process.env.NODE_ENV !== "production" && message && (
        <p className="mt-3 max-w-full rounded-lg bg-foreground/5 px-3 py-2 font-mono text-xs break-words text-muted-foreground">
          {message}
        </p>
      )}
      {digest && <p className="mt-2 text-xs text-muted-foreground">{t("code", { digest })}</p>}

      <div className="mt-8 flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
        <Button size="lg" className="sm:min-w-44" onClick={retry}>
          <RotateCcw aria-hidden />
          {t("retry")}
        </Button>
        <Button asChild variant="outline-pill" size="lg" className="sm:min-w-44">
          <Link href="/">
            <ArrowLeft aria-hidden />
            {t("home")}
          </Link>
        </Button>
      </div>
    </div>
  );

  if (!fullPage) {
    return (
      <section className="flex min-h-[60dvh] items-center justify-center rounded-3xl border border-foreground/10 bg-card px-6 py-14">
        {content}
      </section>
    );
  }

  return (
    <div
      className={cn(
        "flex min-h-dvh flex-1 flex-col bg-background text-foreground",
        "pt-[calc(env(safe-area-inset-top)+1.25rem)] pr-[calc(env(safe-area-inset-right)+1rem)] pb-[calc(env(safe-area-inset-bottom)+1.25rem)] pl-[calc(env(safe-area-inset-left)+1rem)] md:px-10 md:pt-8",
      )}
    >
      <Link
        href="/"
        aria-label="GainStep"
        className="self-start rounded-lg focus-visible:ring-3 focus-visible:ring-primary/40 focus-visible:outline-none"
      >
        <Logo />
      </Link>
      <main className="flex flex-1 items-center justify-center py-10">{content}</main>
    </div>
  );
}
