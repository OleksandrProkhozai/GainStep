import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { NotFoundView } from "@/components/app-shell/not-found-view";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("common.notFound");
  return { title: t("title"), robots: { index: false } };
}

/** Неіснуючий URL або notFound() поза каркасом застосунку. */
export default function NotFound() {
  return <NotFoundView fullPage />;
}
