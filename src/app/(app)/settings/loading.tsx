import { useTranslations } from "next-intl";
import { Skeleton } from "@/components/ui/skeleton";

/** Як SettingsView: заголовок і картки профілю, параметрів, застосунку й акаунта (640px). */
export default function Loading() {
  return (
    <div
      className="mx-auto w-full max-w-[640px] space-y-4"
      aria-busy="true"
      aria-label={useTranslations("common.loading")("page")}
    >
      <Skeleton className="h-9 w-48 md:h-10" />
      {[188, 320, 132, 120].map((h, i) => (
        <Skeleton key={i} className="rounded-3xl" style={{ height: h }} />
      ))}
      <Skeleton className="mx-auto h-11 w-44 rounded-full" />
    </div>
  );
}
