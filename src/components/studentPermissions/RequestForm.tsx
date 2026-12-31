"use client";

import { AlertTriangle, FileUp, Inbox, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatTime12h } from "@/lib/timetable/facultyTimetablePdf";
import { dmy } from "@/lib/utils";
import { proofHref } from "@/lib/studentPermissions/proofHref";
import { StudentPicker } from "./StudentPicker";
import { EventLocationChoice, GuidePicker } from "./eventFields";
import { useRequestForm } from "./useRequestForm";
import { EmptyState, ListSkeleton } from "./statusBadge";

// Raise a permission request: a student for themselves ("student" mode), or
// faculty for a group of students ("faculty" mode). What is offered - the types,
// whether proof is needed, the academic calendar - comes from the server, resolved for
// the department; the server re-checks everything on submit.

const Required = () => (
  <span className="text-destructive ml-0.5" aria-hidden>
    *
  </span>
);

// A quiet divider heading that breaks the long form into steps a person can scan on a phone.
const Section = ({ children }: { children: React.ReactNode }) => (
  <h3 className="border-b pb-1 pt-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
    {children}
  </h3>
);

export function RequestForm({
  mode,
  onCreated,
}: {
  mode: "student" | "faculty";
  onCreated: () => void;
}) {
  const {
    options, optionsError, limits, calendar, periodChoices, hours, short, isOtherCategory, proofLater, needsProof,
    categoryId, setCategoryId, eventLocation, setEventLocation, internal, guide, setGuide, otherCategory, setOtherCategory, title, setTitle, description, setDescription, venue, setVenue,
    fromDate, setFromDate, toDate, setToDate, allPeriods, setAllPeriods, periods, setPeriods, perDay, setPerDay, byDate, setByDate,
    proof, setProof, students, setStudents, uploading, submitting, fileRef,
    dayList, perDayActive, problems, requiredMissing, onFile, submit,
  } = useRequestForm(mode, onCreated);

  if (optionsError)
    return (
      <EmptyState
        icon={Inbox}
        headline="Unable to load the request form."
        hint={optionsError}
      />
    );
  if (!options) return <ListSkeleton rows={2} />;
  if (!options.enabled)
    return (
      <EmptyState
        icon={Inbox}
        headline="Student permissions are not enabled for this college."
        hint="The Principal can enable them under Routing."
      />
    );

  return (
    <Card className="border shadow-xs">
      <CardHeader className="p-4 pb-2 sm:p-6 sm:pb-3">
        <CardTitle className="text-base">
          {mode === "student"
            ? "Request Permission"
            : "Request Permission for Students"}
        </CardTitle>
        <CardDescription>Once approved, the selected periods are shown as Permission in the students&apos; attendance and count as attended in the attendance percentage.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 p-4 pt-2 sm:space-y-5 sm:p-6 sm:pt-3">
        <Section>1 · Permission Type</Section>
        <div className="grid gap-4 grid-cols-1 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>
              Type of permission
              <Required />
            </Label>
            <Select
              value={categoryId}
              onValueChange={(val) => {
                setCategoryId(val);
                if (!val.startsWith("other")) setOtherCategory("");
              }}
            >
              <SelectTrigger aria-required>
                <SelectValue placeholder="Choose a type" />
              </SelectTrigger>
              <SelectContent className="max-h-80">
                {options.groups.map((g) => (
                  <SelectGroup key={g.id}>
                    <SelectLabel>{g.label}</SelectLabel>
                    {g.items.map((i) => (
                      <SelectItem key={i.id} value={i.id} disabled={!i.enabled}>
                        {i.label}
                        {i.enabled ? "" : " (off)"}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ))}
              </SelectContent>
            </Select>
          </div>
          <EventLocationChoice value={eventLocation} onChange={setEventLocation} required />
        </div>

        {isOtherCategory && (
          <div className="space-y-1.5">
            <Label htmlFor="pm-other-type">
              Specify Permission Type
              <Required />
            </Label>
            <Input
              id="pm-other-type"
              value={otherCategory}
              maxLength={120}
              required
              onChange={(e) => setOtherCategory(e.target.value)}
              placeholder="Blood Donation Camp, NSS Event, Paper Presentation"
            />
          </div>
        )}

        <div className="grid gap-4 grid-cols-1 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="pm-title">
              Title
              <Required />
            </Label>
            <Input
              id="pm-title"
              value={title}
              maxLength={120}
              required
              aria-describedby={
                title && !title.trim() ? "pm-title-error" : undefined
              }
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Smart India Hackathon"
            />
            {title && !title.trim() && (
              <p
                id="pm-title-error"
                className="text-xs text-destructive"
                role="alert"
              >
                Title cannot be only spaces.
              </p>
            )}
          </div>
          <GuidePicker value={guide} onChange={setGuide} ownDepartment={mode === "student" ? options.department : undefined} />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="pm-desc">
            Purpose
            <Required />
          </Label>
          <Textarea
            id="pm-desc"
            rows={3}
            maxLength={2000}
            required
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe the purpose of permission request"
            aria-describedby="pm-desc-count"
          />
          <p
            id="pm-desc-count"
            className="text-xs text-muted-foreground text-right"
          >
            {description.length}/2000
          </p>
        </div>

        <Section>2 · Permission Period</Section>
        <div className="grid gap-4 grid-cols-1 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="pm-from">
              From
              <Required />
            </Label>
            <Input
              id="pm-from"
              type="date"
              required
              value={fromDate}
              min={calendar?.from}
              max={calendar?.to}
              onChange={(e) => {
                setFromDate(e.target.value);
                if (toDate < e.target.value) setToDate(e.target.value);
              }}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pm-to">
              To
              <Required />
            </Label>
            <Input
              id="pm-to"
              type="date"
              required
              value={toDate}
              min={fromDate}
              max={calendar?.to}
              aria-invalid={!!fromDate && !!toDate && toDate < fromDate}
              onChange={(e) => setToDate(e.target.value)}
            />
            {toDate < fromDate && (
              <p className="text-xs text-destructive" role="alert">
                End date is before the start date.
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pm-venue">Place (optional)</Label>
            <Input
              id="pm-venue"
              value={venue}
              placeholder="XYZ College, Hyderabad"
              maxLength={200}
              onChange={(e) => setVenue(e.target.value)}
            />
          </div>
        </div>

        <p className="text-xs text-muted-foreground">
          {calendar ? `Choose any dates within the academic calendar, ${dmy(calendar.from)} to ${dmy(calendar.to)}.` : "Dates must fall within the academic calendar of the students."}
        </p>

        {short && (
          <div
            className="flex gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs sm:text-sm text-amber-900"
            role="status"
          >
            <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />
            <p>
              {hours !== null && hours < 0
                ? "This request is submitted on the same day without prior notice and is flagged as short notice."
                : `Requests are recommended at least ${limits?.advanceNoticeHours ?? 24} hours in advance. This request is flagged as short notice.`}
            </p>
          </div>
        )}

        <div className="space-y-2" role="radiogroup" aria-label="Which periods are you away for?">
          <Label>
            Which periods are you away for?
            <Required />
          </Label>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {[
              { whole: true, title: "Whole day", hint: "All periods on the selected day(s)" },
              { whole: false, title: "Select periods", hint: "Only the periods I choose" },
            ].map((o) => {
              const active = allPeriods === o.whole;
              return (
                <button
                  key={o.title}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setAllPeriods(o.whole)}
                  className={`flex min-h-14 flex-col items-start rounded-lg border-2 px-4 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    active ? "border-primary bg-primary/10 text-primary" : "border-border hover:bg-muted/50"
                  }`}
                >
                  <span className="text-sm font-semibold">{o.title}</span>
                  <span className="text-xs text-muted-foreground">{o.hint}</span>
                </button>
              );
            })}
          </div>
          {!allPeriods && (
            <div className="space-y-2 rounded-lg border bg-muted/20 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  Tap each period you will miss
                  {fromDate !== toDate && !perDayActive ? " - the same periods apply to every day of the request" : ""}.
                </p>
                <button
                  type="button"
                  className="text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
                  onClick={() =>
                    setPeriods(periods.length === periodChoices.length ? [] : periodChoices.map((p) => p.number))
                  }
                >
                  {periods.length === periodChoices.length ? "Clear all" : "Select all"}
                </button>
              </div>
              {dayList.length > 1 && (
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={perDay}
                    onChange={(e) => {
                      setPerDay(e.target.checked);
                      // Start every day from what is already ticked, so only the differences need changing.
                      if (e.target.checked) setByDate(Object.fromEntries(dayList.map((d) => [d, byDate[d] ?? periods])));
                    }}
                  />
                  Different periods on different days
                </label>
              )}
              {perDayActive && (
                <div className="space-y-2">
                  {dayList.map((d) => (
                    <div key={d} className="flex flex-wrap items-center gap-1.5 rounded-md border bg-background p-2">
                      <span className="w-28 text-xs font-medium">
                        {new Date(`${d}T00:00:00+05:30`).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Asia/Kolkata" })}
                      </span>
                      {periodChoices.map((p) => {
                        const on = byDate[d]?.includes(p.number);
                        return (
                          <button
                            key={p.number}
                            type="button"
                            aria-pressed={on}
                            title={p.start && p.end ? `${formatTime12h(p.start)} - ${formatTime12h(p.end)}` : undefined}
                            onClick={() =>
                              setByDate((cur) => {
                                const has = cur[d] ?? [];
                                return { ...cur, [d]: has.includes(p.number) ? has.filter((x) => x !== p.number) : [...has, p.number].sort((x, y) => x - y) };
                              })
                            }
                            className={`h-8 min-w-9 rounded-md border-2 px-2 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                              on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:bg-muted/60"
                            }`}
                          >
                            P{p.number}
                          </button>
                        );
                      })}
                    </div>
                  ))}
                  <p className="text-xs text-muted-foreground">Holidays and Sundays in this range are skipped automatically.</p>
                </div>
              )}
              <div
                className={`${perDayActive ? "hidden " : ""}grid grid-cols-2 gap-2 sm:grid-cols-4`}
                role="group"
                aria-label="Select periods"
              >
                {periodChoices.map((p) => {
                  const on = periods.includes(p.number);
                  return (
                    <button
                      key={p.number}
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        setPeriods((cur) =>
                          on ? cur.filter((x) => x !== p.number) : [...cur, p.number].sort((x, y) => x - y),
                        )
                      }
                      className={`flex min-h-14 flex-col items-center justify-center rounded-md border-2 px-2 py-1.5 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                        on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:bg-muted/60"
                      }`}
                    >
                      <span className="text-sm font-semibold">Period {p.number}</span>
                      {p.start && p.end && (
                        <span className={`text-xs ${on ? "text-primary-foreground/90" : "text-muted-foreground"}`}>
                          {formatTime12h(p.start)} - {formatTime12h(p.end)}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-muted-foreground" role="status">
                {periods.length === 0 ? "No period chosen yet." : `Selected: ${periods.map((n) => `P${n}`).join(", ")}`}
              </p>
            </div>
          )}
        </div>

        <Section>3 · Proof of Permission</Section>
        <div className="space-y-2">
          <Label>
            Proof{" "}
            {needsProof ? (
              <Required />
            ) : (
              <span className="text-muted-foreground font-normal">
                (optional)
              </span>
            )}
          </Label>
          {internal && (
            <p className="text-xs text-muted-foreground" role="status">Proof is not required for events inside the college.</p>
          )}
          {proofLater && (
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
              Proof is collected after the event for this permission type. You can submit without a document now, then upload your certificate after the event so attendance can be marked Present.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept="application/pdf,image/png,image/jpeg"
              multiple
              className="hidden"
              onChange={(e) => void onFile(e.target.files)}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-11 w-full sm:min-h-8 sm:w-auto"
              disabled={uploading || proof.length >= 5}
              onClick={() => fileRef.current?.click()}
            >
              {uploading ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden />
              ) : (
                <FileUp className="h-4 w-4 mr-2" aria-hidden />
              )}
              {uploading ? "Uploading…" : "Upload File"}
            </Button>
            <span className="text-xs text-muted-foreground">
              PDF, PNG or JPEG (up to 4 MB each, at most 5 files).
            </span>
          </div>
          {proof.map((p, i) => (
            <div
              key={p.url}
              className="flex items-center justify-between gap-2 rounded-md border bg-muted/30 pl-3 text-sm"
            >
              <a
                href={proofHref(p.url)}
                target="_blank"
                rel="noopener noreferrer"
                className="min-w-0 truncate py-2 text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
              >
                {p.name}
              </a>
              <button
                type="button"
                aria-label={`Remove ${p.name}`}
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9 sm:w-9"
                onClick={() => setProof((cur) => cur.filter((_, j) => j !== i))}
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
          ))}
        </div>

        {mode === "faculty" && (
          <StudentPicker
            selected={students}
            onChange={setStudents}
            max={limits?.maxStudentsPerRequest ?? 100}
          />
        )}

        {/* On a phone the Send button stays pinned to the bottom of the screen with the reason it is disabled. */}
        <div className="sticky bottom-2 z-10 flex flex-col gap-2 rounded-lg border bg-background/95 p-3 backdrop-blur sm:static sm:flex-row sm:items-center sm:justify-end sm:gap-3 sm:border-0 sm:bg-transparent sm:p-0 sm:pt-2 sm:shadow-none sm:backdrop-blur-none">
          {problems.length > 0 ? (
            <p
              className="text-xs text-amber-700 text-center sm:text-right"
              role="alert"
            >
              {problems.join(" · ")}
            </p>
          ) : (
            requiredMissing && (
              <p className="text-xs text-muted-foreground text-center sm:text-right">
                {requiredMissing}
              </p>
            )
          )}
          <Button
            onClick={() => void submit()}
            loading={submitting}
            disabled={!!requiredMissing || problems.length > 0}
            className="min-h-11 w-full sm:min-h-9 sm:w-auto"
          >
            Send Request
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
