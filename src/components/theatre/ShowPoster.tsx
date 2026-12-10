import type { ReactNode } from "react";
import { Film } from "lucide-react";

/** The movie poster filling the top of a show card (portrait 2:3 frame like a movie poster, picture cropped to fit). */
export function ShowPoster({ url, name, badge }: { url: string; name: string; badge?: ReactNode }) {
  return (
    <div className="relative aspect-[7/8] w-full overflow-hidden bg-muted">
      {badge && <div className="absolute right-2 top-2 z-10">{badge}</div>}
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={`${name} poster`} className="h-full w-full object-cover" />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-muted-foreground">
          <Film className="h-10 w-10" aria-hidden />
          <span className="text-xs">No poster</span>
        </div>
      )}
    </div>
  );
}
