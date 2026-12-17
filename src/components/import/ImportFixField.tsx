"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  matchOption,
  GENDER_OPTIONS, MARITAL_STATUS_OPTIONS, RATIFICATION_STATUS_OPTIONS, RELIGION_OPTIONS, CASTE_OPTIONS, BLOOD_GROUP_OPTIONS,
} from "@/lib/import/fieldConstraints";
import { FACULTY_STATUS_LABELS, EMPLOYEE_CATEGORY_LABELS } from "@/types";

const STATUS_KEYS = ["ACTIVE", "RETAINERSHIP", "ON_LEAVE", "RESIGNED", "RETIRED", "INACTIVE"] as const;
// Columns whose template guidance states a plain Yes/No answer.
const YES_NO_KEYS = new Set(["differentlyAbled", "permanentAddressSameAsTemporary"]);

// The fixed option list a column's Select should offer - Designation is now
// the caller's own admin-curated Designation Catalog list (fetched once by
// the import page and passed straight through - no "Other" any more, an
// import row's designation must exactly match a real catalog entry), the
// rest are the same option sets the import route itself validates against
// (src/lib/import/fieldConstraints.ts) - so a value picked here can never
// fail the row for not matching what's allowed. `undefined` means the
// column has no fixed set and stays a plain text Input.
function fixFieldOptions(
  fieldKey: string,
  designationOptions: string[] | undefined,
  honorificOptions: string[] | undefined,
  departmentOptions: string[] | undefined,
  departmentCodeOptions: string[] | undefined,
): string[] | undefined {
  switch (fieldKey) {
    case "designation":
      return designationOptions ?? [];
    case "honorific":
      return honorificOptions ?? [];
    case "employeeCategory":
      return Object.values(EMPLOYEE_CATEGORY_LABELS);
    case "status":
      return STATUS_KEYS.map((s) => FACULTY_STATUS_LABELS[s]);
    case "gender":
      return [...GENDER_OPTIONS];
    case "maritalStatus":
      return [...MARITAL_STATUS_OPTIONS];
    case "ratificationStatus":
      return [...RATIFICATION_STATUS_OPTIONS];
    case "religion":
      return [...RELIGION_OPTIONS];
    case "caste":
      return [...CASTE_OPTIONS];
    case "bloodGroup":
      return [...BLOOD_GROUP_OPTIONS];
    case "department":
      return departmentOptions;
    case "departmentCode":
      return departmentCodeOptions;
    default:
      return YES_NO_KEYS.has(fieldKey) ? ["Yes", "No"] : undefined;
  }
}

interface Props {
  fieldKey: string;
  label: string;
  required: boolean;
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
  // This module's own admin-curated Designation Catalog entries (fetched
  // once by the import page - see DesignationCatalogCard), for fieldKey
  // "designation" only.
  designationOptions?: string[];
  // This college's own admin-curated Honorific Catalog (see
  // HonorificsCatalogCard), for fieldKey "honorific" only. Faculty's Fix
  // dialog is the only caller that passes this.
  honorificOptions?: string[];
  // Only Non-Technical Staff's Fix dialog passes this (College Office's own
  // "Add Staff" form is the only one of the three with a Department picker -
  // HOD's Supporting Staff defaults it automatically with no picker either -
  // see the manual add pages this mirrors). Holds full department NAMEs.
  departmentOptions?: string[];
  // Faculty's own per-row "Dept Code" column (fieldKey "departmentCode") -
  // the department CODEs this account may import into, so correcting a
  // rejected code is a pick from a real list instead of a guess at spelling.
  departmentCodeOptions?: string[];
}

// One "Fix Row" dialog field: a dropdown wherever the import template states
// a fixed set of options - Designation, Status, Gender, Marital Status,
// Ratification Status, Religion, Caste, Blood Group, and any plain Yes/No
// column - so correcting a rejected value is a pick from the same list the
// Add/Edit form itself offers, not a guess at exact spelling.
// Falls through to a plain text Input for every other column, unchanged from
// before.
export function ImportFixField({
  fieldKey, label, required, value, placeholder, onChange, designationOptions, honorificOptions, departmentOptions, departmentCodeOptions,
}: Props) {
  const options = fixFieldOptions(fieldKey, designationOptions, honorificOptions, departmentOptions, departmentCodeOptions);

  if (!options) {
    return (
      <div className="space-y-1.5">
        <Label htmlFor={`fix-${fieldKey}`}>{label}{required && <span className="text-destructive ml-0.5">*</span>}</Label>
        <Input
          id={`fix-${fieldKey}`}
          type={fieldKey === "password" ? "password" : "text"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
        />
      </div>
    );
  }

  // The row's original value is whatever text failed import - matched back
  // to one of this field's known options the same case/punctuation-tolerant
  // way the import route itself matches it, so a near-exact value (e.g.
  // "asst prof" for Designation) still shows pre-selected instead of blank.
  // A value with no match (an abbreviation, a typo, an off-catalogue
  // title) leaves the dropdown unselected - the row's error message above
  // already says what was wrong, and any pick here is guaranteed valid.
  const selected = matchOption(value, options);

  return (
    <div className="space-y-1.5">
      <Label>{label}{required && <span className="text-destructive ml-0.5">*</span>}</Label>
      <Select value={selected ?? ""} onValueChange={onChange}>
        <SelectTrigger><SelectValue placeholder={`Select ${label.replace(/\s*\(.*\)/, "").toLowerCase()}`} /></SelectTrigger>
        <SelectContent>
          {options.map((opt) => <SelectItem key={opt} value={opt}>{opt}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}
