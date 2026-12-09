import { getInitials, cn } from "@/lib/utils";

const SIZE_CLASSES = {
  sm: "h-8 w-8 text-xs",
  md: "h-10 w-10 text-sm",
  lg: "h-24 w-24 text-2xl",
  xl: "h-32 w-32 text-4xl",
} as const;

interface AvatarProps {
  name: string | undefined | null;
  photoUrl?: string;
  size?: keyof typeof SIZE_CLASSES;
  className?: string;
  /** "portrait" = a passport-style 3:4 rectangle (a student's ID photo); default round. */
  shape?: "circle" | "portrait";
}

/** Portrait sizes keep the same height feel as the round ones, 3:4. */
const PORTRAIT_CLASSES = { sm: "h-10 w-8 text-xs", md: "h-14 w-10 text-sm", lg: "h-32 w-24 text-2xl", xl: "h-40 w-30 text-4xl" } as const;

export function Avatar({ name, photoUrl, size = "md", className, shape = "circle" }: AvatarProps) {
  return (
    <div
      className={cn(
        "shrink-0 overflow-hidden bg-primary/10 flex items-center justify-center text-primary font-semibold ring-2 ring-border",
        shape === "portrait" ? cn("rounded-md", PORTRAIT_CLASSES[size]) : cn("rounded-full", SIZE_CLASSES[size]),
        className
      )}
    >
      {photoUrl ? (
        // Firebase Storage URLs aren't on the next/image remote allowlist; the rest of
        // the app also renders user-supplied/external images with a plain <img>.
        <img src={photoUrl} alt={name ?? ""} className="h-full w-full object-cover" />
      ) : (
        <span>{getInitials(name)}</span>
      )}
    </div>
  );
}
