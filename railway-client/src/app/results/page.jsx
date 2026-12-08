import { Suspense } from "react";
import SearchClient from "./SearchClient";
import { SkeletonList } from "@/components/ui/Skeleton";

export const metadata = { title: "Search results" };

export default function SearchPage() {
  return (
    <Suspense fallback={<SkeletonList />}>
      <SearchClient />
    </Suspense>
  );
}
