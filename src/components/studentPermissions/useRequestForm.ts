"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "@/hooks/useToast";
import { classKeyOf, createRequest, loadCalendar, loadOptions, uploadProof, type FormOptions, type PickerStudent } from "./api";
import {
  dayListOf, daysBetween, formProblems, hasEmptyDay, hoursUntil, isOtherCategory, isPerDay, periodsToSend, requiredMissing as firstMissing, todayISO,
  type FormContext, type FormValues,
} from "@/lib/studentPermissions/requestFormRules";
import type { EventLocation } from "@/lib/studentPermissions/types";
import type { GuideChoice } from "./eventFields";

// What the person has typed into the request form, what the server offered (types, limits, periods), and sending it. The
// rules - what is wrong, what is missing, which periods are sent - are plain functions in lib/studentPermissions/requestFormRules.

export const MAX_FORM_PROOF_FILES = 5;

// Used only when the class's own periods are not known (faculty raising for students of several classes).
const FALLBACK_PERIODS = [1, 2, 3, 4, 5, 6, 7, 8].map((number) => ({ number, start: undefined as string | undefined, end: undefined as string | undefined }));

export function useRequestForm(mode: "student" | "faculty", onCreated: () => void) {
  const [options, setOptions] = useState<FormOptions | null>(null);
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState("");
  const [otherCategory, setOtherCategory] = useState("");
  const [eventLocation, setEventLocation] = useState<EventLocation | "">("");
  const [guide, setGuide] = useState<GuideChoice | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [venue, setVenue] = useState("");
  const [fromDate, setFromDate] = useState(todayISO());
  const [toDate, setToDate] = useState(todayISO());
  const [allPeriods, setAllPeriods] = useState(true);
  const [periods, setPeriods] = useState<number[]>([]);
  const [perDay, setPerDay] = useState(false);
  const [byDate, setByDate] = useState<Record<string, number[]>>({});
  const [proof, setProof] = useState<{ url: string; name: string }[]>([]);
  const [students, setStudents] = useState<PickerStudent[]>([]);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    loadOptions().then(setOptions).catch((e) => setOptionsError(e instanceof Error ? e.message : "Unable to load the form"));
  }, []);

  const limits = options?.limits;
  const periodChoices = options?.periods?.length ? options.periods : FALLBACK_PERIODS;
  const hours = hoursUntil(fromDate);
  const short = hours !== null && limits ? hours < limits.advanceNoticeHours : false;
  const other = isOtherCategory(categoryId);
  const internal = eventLocation === "INTERNAL";
  const proofLater = !internal && !!(categoryId && options?.proofLaterByCategory?.[categoryId]);
  const needsProof = internal || proofLater ? false : (options?.proofRequiredByCategory?.[categoryId] ?? limits?.proofRequired ?? true);

  const days = useMemo(() => daysBetween(fromDate, toDate), [fromDate, toDate]);
  const dayList = useMemo(() => dayListOf(fromDate, days), [fromDate, days]);
  const values: FormValues = { categoryId, eventLocation, otherCategory, title, description, fromDate, toDate, allPeriods, periods, perDay, byDate, proofCount: proof.length, studentCount: students.length };
  // Students see their own class's dates at once; faculty once the students are picked. The server checks again on submit.
  const classes = mode === "faculty" ? classKeyOf(students) : "";
  const [picked, setPicked] = useState<{ classes: string; calendar: { from: string; to: string } | null }>({ classes: "", calendar: null });
  useEffect(() => {
    if (!classes) return;
    let live = true;
    loadCalendar(classes).then((c) => { if (live) setPicked({ classes, calendar: c }); }).catch(() => { /* only a hint is lost */ });
    return () => { live = false; };
  }, [classes]);
  const calendar = mode === "student" ? options?.calendar ?? null : classes && picked.classes === classes ? picked.calendar : null;
  const ctx: FormContext = { mode, calendar, needsProof };
  const perDayActive = isPerDay(values, dayList);
  const emptyDay = hasEmptyDay(values, dayList);
  const problems = formProblems(values, ctx);
  const requiredMissing = firstMissing(values, ctx);

  async function onFile(files: FileList | null) {
    if (!files?.length) return;
    if (proof.length + files.length > MAX_FORM_PROOF_FILES) {
      toast({ variant: "destructive", title: `Unable to add more files. A request takes at most ${MAX_FORM_PROOF_FILES} proof files.` });
      return;
    }
    setUploading(true);
    try {
      const uploaded: { url: string; name: string }[] = [];
      for (const f of Array.from(files)) uploaded.push(await uploadProof(f));
      setProof((p) => [...p, ...uploaded]);
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to upload the file. Try again." });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  /** Clears what belongs to one request, keeping the dates and the chosen type for the next one. */
  function reset() {
    setTitle(""); setOtherCategory(""); setDescription(""); setVenue(""); setProof([]); setStudents([]); setGuide(null);
    setPeriods([]); setByDate({}); setPerDay(false); setAllPeriods(true);
  }

  async function submit() {
    if (requiredMissing) {
      toast({ variant: "destructive", title: requiredMissing });
      return;
    }
    setSubmitting(true);
    try {
      const created = await createRequest({
        categoryId,
        eventLocation,
        ...(guide ? { guideUid: guide.uid } : {}),
        ...(other && otherCategory.trim() ? { otherCategory: otherCategory.trim() } : {}),
        title, description, venue, fromDate, toDate,
        periods: periodsToSend(values, dayList),
        ...(perDayActive ? { periodsByDate: Object.fromEntries(dayList.map((d) => [d, byDate[d]])) } : {}),
        proof,
        ...(mode === "faculty" ? { studentIds: students.map((s) => s.id) } : {}),
      });
      toast({
        variant: "success",
        title: created.length > 1 ? `${created.length} requests sent (one per department)` : "Request sent",
        description: "You will be notified when a decision is made.",
      });
      reset();
      onCreated();
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to send the request" });
    } finally {
      setSubmitting(false);
    }
  }

  return {
    options, optionsError, limits, calendar, periodChoices, hours, short, isOtherCategory: other, proofLater, needsProof,
    categoryId, setCategoryId, eventLocation, setEventLocation, internal, guide, setGuide, otherCategory, setOtherCategory, title, setTitle, description, setDescription, venue, setVenue,
    fromDate, setFromDate, toDate, setToDate, allPeriods, setAllPeriods, periods, setPeriods, perDay, setPerDay, byDate, setByDate,
    proof, setProof, students, setStudents, uploading, submitting, fileRef,
    days, dayList, perDayActive, emptyDay, problems, requiredMissing, onFile, submit,
  };
}
