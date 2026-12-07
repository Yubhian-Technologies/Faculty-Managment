import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";

interface Props {
  title: string;
  description?: string;
}

// Placeholder for a page whose feature isn't built yet. The illustration is from unDraw (undraw.co, free to use).
export function ComingSoon({ title, description }: Props) {
  return (
    <div className="space-y-6">
      <PageHeader title={title} description={description} />
      <Card>
        <CardContent className="flex flex-col items-center justify-center gap-3 py-12 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element -- a static SVG, nothing to optimise */}
          <img src="/illustrations/under-development.svg" alt="" width={320} height={240} className="h-auto w-full max-w-xs" />
          <p className="text-lg font-semibold">Under Development</p>
          <p className="text-sm text-muted-foreground">This feature is not available yet.</p>
        </CardContent>
      </Card>
    </div>
  );
}
