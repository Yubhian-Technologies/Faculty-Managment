import { z } from "zod";

const optional = (max: number) => z.string().trim().max(max, `Keep it within ${max} characters.`).optional().transform((v) => v || undefined);

export const songInputSchema = z.object({
  title: z.string({ message: "Enter the song title." }).trim().min(1, "Enter the song title.").max(150, "Keep the title within 150 characters."),
  album: optional(150),
  artist: optional(150),
  language: optional(40),
  // Only a web address can be opened from an event, never a script or a file link.
  link: optional(500).refine((v) => !v || /^https?:\/\/[^\s]+$/i.test(v), "Enter a full web address starting with https://"),
});
export type SongInput = z.infer<typeof songInputSchema>;

export const songKey = (s: { title: string; album?: string }) => `${s.title}|${s.album ?? ""}`.toLowerCase().replace(/\s+/g, " ");
