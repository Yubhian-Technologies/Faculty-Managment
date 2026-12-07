import { Film } from "lucide-react";

/** The movie poster filling the top of a show card (square frame, picture cropped to fit). */
export function ShowPoster({ url, name }: { url: string; name: string }) {
  return (
    <div className="aspect-square w-full overflow-hidden bg-muted">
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
