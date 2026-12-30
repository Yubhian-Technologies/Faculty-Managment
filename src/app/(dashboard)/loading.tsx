import { DashboardSkeleton } from "@/components/shared/SkeletonLoader";

// Shown in the content area while the next dashboard page loads; the sidebar and top bar (layout.tsx) stay.
export default function Loading() {
  return <DashboardSkeleton />;
}
