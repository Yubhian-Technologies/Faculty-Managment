"use client";

import { useCallback, useState, type Dispatch, type SetStateAction } from "react";
import { useAuthStore } from "@/store/authStore";
import { toast } from "@/hooks/useToast";

// "Save Draft" for the Research & Innovation forms: keep a half-filled form so a
// person can close it and carry on later, changing only what is wrong, instead
// of typing everything again.
//
// The draft lives in this browser (localStorage), per signed-in person, per
// module and per record - a new record has one draft, and each record being
// edited has its own. It is never sent to the server, so R&D and the
// coordinator see nothing until the form is actually submitted, and a draft
// cannot affect any verification state. The trade-off is that it stays on the
// device it was saved on.
//
// A saved draft is OFFERED when the form opens (Restore / Discard) rather than
// applied silently, so it can never overwrite the record being edited without a
// click. Submitting clears it.

const PREFIX = "fms-draft:v1";

interface Stored<T> { savedAt: number; form: T }

function read<T>(key: string): Stored<T> | null {
  try {
    if (typeof window === "undefined") return null;
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Stored<T>;
    return parsed && typeof parsed.savedAt === "number" && parsed.form && typeof parsed.form === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export interface FormDraft {
  /** When the draft on offer was saved (epoch ms), or null when none is waiting. */
  offeredAt: number | null;
  /** Keeps the form as it is now. */
  save: () => void;
  /** Puts the offered draft into the form. */
  restore: () => void;
  /** Throws the offered draft away. */
  discard: () => void;
  /** Forgets any draft - called once the form has been submitted. */
  clear: () => void;
}

export function useFormDraft<T extends object>(
  module: string,
  recordId: string | null,
  form: T,
  setForm: Dispatch<SetStateAction<T>>,
): FormDraft {
  const uid = useAuthStore((s) => s.user?.uid ?? "");
  const key = `${PREFIX}:${uid}:${module}:${recordId ?? "new"}`;
  const [offer, setOffer] = useState<Stored<T> | null>(() => (uid ? read<T>(key) : null));

  const save = useCallback(() => {
    try {
      window.localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), form } satisfies Stored<T>));
      toast({ variant: "success", title: "Draft saved", description: "Open this form again on this device to carry on." });
    } catch {
      toast({ variant: "destructive", title: "Unable to save draft", description: "This browser is not allowing storage." });
    }
  }, [key, form]);

  const clear = useCallback(() => {
    try { window.localStorage.removeItem(key); } catch { /* nothing stored, nothing to clear */ }
    setOffer(null);
  }, [key]);

  const restore = useCallback(() => {
    if (offer) setForm((current) => ({ ...current, ...offer.form }));
    setOffer(null);
  }, [offer, setForm]);

  const discard = useCallback(() => {
    clear();
  }, [clear]);

  return { offeredAt: offer?.savedAt ?? null, save, restore, discard, clear };
}
