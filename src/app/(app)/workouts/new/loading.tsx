import { Skeleton } from "@/components/ui/skeleton";

/** Скелетон "Вільного тренування": заголовок і картка старту (як на сторінці). */
export default function Loading() {
  return (
    <div aria-hidden className="space-y-7 md:space-y-9">
      <div>
        <Skeleton className="h-8 w-56 md:h-9" />
        <Skeleton className="mt-2 h-4 w-72" />
      </div>
      <Skeleton className="h-[330px] rounded-2xl" />
    </div>
  );
}
