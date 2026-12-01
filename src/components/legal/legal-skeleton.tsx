import { useTranslations } from "next-intl";
import { Skeleton } from "@/components/ui/skeleton";

/** Скелетон сторінки документа (/privacy, /terms) — та сама розмітка, що й LegalPage. */
export function LegalSkeleton() {
  return (
    <div
      className="flex min-h-dvh flex-1 flex-col bg-background pt-[calc(env(safe-area-inset-top)+1.25rem)] pr-[calc(env(safe-area-inset-right)+1rem)] pb-[calc(env(safe-area-inset-bottom)+2rem)] pl-[calc(env(safe-area-inset-left)+1rem)] md:px-10 md:pt-8"
      aria-busy="true"
      aria-label={useTranslations("common.loading")("page")}
    >
      <div className="flex items-center justify-between gap-4">
        <Skeleton className="h-7 w-32" />
        <Skeleton className="h-9 w-28 rounded-full" />
      </div>
      <div className="mx-auto w-full max-w-2xl space-y-3 py-8 md:py-12">
        <Skeleton className="h-9 w-3/4 md:h-10" />
        <Skeleton className="h-4 w-40" />
        <Skeleton className="mt-6 h-20 w-full" />
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="space-y-2 pt-5">
            <Skeleton className="h-6 w-1/2" />
            <Skeleton className="h-16 w-full" />
          </div>
        ))}
      </div>
    </div>
  );
}
