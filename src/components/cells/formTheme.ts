import type { ThemeKey } from "@/lib/cells/registration";

// The colours of a registration form. Full class names (not built from the key) so Tailwind can see them.

export const THEMES: Record<ThemeKey, { label: string; bar: string; dot: string; accent: string; focusAccent: string; text: string; soft: string; ring: string; solid: string }> = {
  indigo: { label: "Indigo", bar: "bg-indigo-600", dot: "bg-indigo-600", accent: "border-l-indigo-600", focusAccent: "focus-within:border-l-indigo-600", text: "text-indigo-700", soft: "bg-indigo-50", ring: "ring-indigo-300", solid: "bg-indigo-600 text-white hover:bg-indigo-700" },
  blue: { label: "Blue", bar: "bg-blue-600", dot: "bg-blue-600", accent: "border-l-blue-600", focusAccent: "focus-within:border-l-blue-600", text: "text-blue-700", soft: "bg-blue-50", ring: "ring-blue-300", solid: "bg-blue-600 text-white hover:bg-blue-700" },
  teal: { label: "Teal", bar: "bg-teal-600", dot: "bg-teal-600", accent: "border-l-teal-600", focusAccent: "focus-within:border-l-teal-600", text: "text-teal-700", soft: "bg-teal-50", ring: "ring-teal-300", solid: "bg-teal-600 text-white hover:bg-teal-700" },
  green: { label: "Green", bar: "bg-green-600", dot: "bg-green-600", accent: "border-l-green-600", focusAccent: "focus-within:border-l-green-600", text: "text-green-700", soft: "bg-green-50", ring: "ring-green-300", solid: "bg-green-600 text-white hover:bg-green-700" },
  amber: { label: "Amber", bar: "bg-amber-500", dot: "bg-amber-500", accent: "border-l-amber-500", focusAccent: "focus-within:border-l-amber-500", text: "text-amber-700", soft: "bg-amber-50", ring: "ring-amber-300", solid: "bg-amber-500 text-white hover:bg-amber-600" },
  rose: { label: "Rose", bar: "bg-rose-600", dot: "bg-rose-600", accent: "border-l-rose-600", focusAccent: "focus-within:border-l-rose-600", text: "text-rose-700", soft: "bg-rose-50", ring: "ring-rose-300", solid: "bg-rose-600 text-white hover:bg-rose-700" },
  slate: { label: "Slate", bar: "bg-slate-700", dot: "bg-slate-700", accent: "border-l-slate-700", focusAccent: "focus-within:border-l-slate-700", text: "text-slate-700", soft: "bg-slate-100", ring: "ring-slate-300", solid: "bg-slate-700 text-white hover:bg-slate-800" },
};
