import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { NotFoundView } from "@/components/app-shell/not-found-view";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("common.notFound");
  return { title: t("title"), robots: { index: false } };
}

/** notFound() на сторінках застосунку (напр. чужа програма) — усередині каркаса. */
export default function NotFound() {
  return <NotFoundView />;
}
