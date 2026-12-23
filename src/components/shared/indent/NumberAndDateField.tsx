"use client";

import { useRef } from "react";
import { Calendar } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface NumberAndDateFieldProps {
  label: string;
  required?: boolean;
  value: string;
  onChange: (combined: string) => void;
  placeholder?: string;
  disabled?: boolean;
}

function toIsoDate(raw: string): string {
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const dmy = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  const dmyDash = s.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (dmyDash) return `${dmyDash[3]}-${dmyDash[2]}-${dmyDash[1]}`;
  return "";
}

function formatDisplayDate(iso: string): string {
  if (!iso) return "";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function parseNumberAndDate(value: string): { numberPart: string; isoDate: string; displayDate: string } {
  const v = value ?? "";
  // Bare date-only value (e.g. "08/12/2026" or "2026-12-08" when user picks date before typing number)
  const bareIso = toIsoDate(v);
  if (bareIso) {
    return {
      numberPart: "",
      isoDate: bareIso,
      displayDate: formatDisplayDate(bareIso),
    };
  }
  // Trailing " / DD/MM/YYYY" or " / YYYY-MM-DD" or " / "
  const trailSlashDate = v.match(/^(.*?)\s*\/\s*(\d{2}\/\d{2}\/\d{4}|\d{4}-\d{2}-\d{2}|\d{2}-\d{2}-\d{4}|)$/);
  if (trailSlashDate) {
    const numberPart = trailSlashDate[1];
    const dateToken = trailSlashDate[2];
    const iso = toIsoDate(dateToken);
    return {
      numberPart,
      isoDate: iso,
      displayDate: iso ? formatDisplayDate(iso) : dateToken,
    };
  }
  return { numberPart: v, isoDate: "", displayDate: "" };
}

function combine(numberPart: string, isoDate: string): string {
  const num = numberPart.trimEnd();
  if (!num && !isoDate) return "";
  if (!isoDate) return num;
  const disp = formatDisplayDate(isoDate);
  return `${num} / ${disp}`;
}

export function NumberAndDateField({
  label,
  required,
  value,
  onChange,
  placeholder = "Enter number",
  disabled,
}: NumberAndDateFieldProps) {
  const dateInputRef = useRef<HTMLInputElement>(null);
  const { numberPart, isoDate, displayDate } = parseNumberAndDate(value);

  function handleNumberChange(nextNum: string) {
    onChange(combine(nextNum, isoDate));
  }

  function handleDateChange(nextIso: string) {
    onChange(combine(numberPart, nextIso));
  }

  function openCalendar() {
    const node = dateInputRef.current;
    if (!node || disabled) return;
    try {
      node.showPicker();
    } catch {
      node.focus();
    }
  }

  return (
    <div className="space-y-1">
      <Label className="text-xs">
        {label} {required && <span className="text-destructive">*</span>}
      </Label>
      <div className="flex items-center gap-1.5">
        <Input
          value={numberPart}
          onChange={(e) => handleNumberChange(e.target.value)}
          placeholder={placeholder}
          disabled={disabled}
          className="flex-1"
        />
        <div className="relative shrink-0">
          <input
            ref={dateInputRef}
            type="date"
            value={isoDate}
            onChange={(e) => handleDateChange(e.target.value)}
            disabled={disabled}
            tabIndex={-1}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
          />
          <button
            type="button"
            disabled={disabled}
            onClick={openCalendar}
            aria-label={`${label} date`}
            title="Pick date"
            className="relative inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-md border border-input bg-background text-muted-foreground hover:bg-accent hover:text-accent-foreground disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Calendar className="h-4 w-4" />
          </button>
        </div>
      </div>
      {displayDate && (
        <p className="text-[11px] text-muted-foreground pl-0.5">
          Date: <span className="font-medium text-foreground">{displayDate}</span>
        </p>
      )}
    </div>
  );
}
