"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { AddStudentsImport } from "@/components/students/AddStudentsImport";
import { RollNumberMappingImport } from "@/components/students/RollNumberMappingImport";
import { StudentDataUpdateImport } from "@/components/students/StudentDataUpdateImport";
import { FinalListSync } from "@/components/students/FinalListSync";
import { HostellerCheckImport } from "@/components/students/HostellerCheckImport";
import { HostellerListImport } from "@/components/students/HostellerListImport";
import { StudentPhotoUpload } from "@/components/students/StudentPhotoUpload";

// Three import modes on one page:
//
//   Add students      - the original flow, creating students from a file.
//   Map Regd. Nos  - fills Regd. No in on students who already exist,
//                       matched on Student Mobile No.
//   Update student data - changes the detail fields the Office picks on students
//                       who already exist, matched on Student Mobile No.
//
// They share nothing but this tab strip. Each owns its own file, its own
// parsed rows and its own results, and switching tabs unmounts the other -
// so a preview produced by one can never be applied by the other.
//   Sync with final list - compares the college's final list for a year with the app: adds the new students, moves
//                       section changes, marks those not in the list Discontinued (all reviewed first).
//   Hosteller List    - the college's final list of hostellers; everyone else in the ticked years is a Day Scholar.
//   Upload photos     - a folder of photos named by Regd. No, matched and uploaded to each student (StudentPhotoUpload).
type Mode = "add" | "map" | "update" | "sync" | "hosteller" | "hostellerList" | "photos";

const TABS = [
  { key: "add", label: "Add students" },
  { key: "map", label: "Map Regd. Nos" },
  { key: "update", label: "Update student data" },
  { key: "sync", label: "Sync with final list" },
  { key: "hosteller", label: "Hosteller Check" },
  { key: "hostellerList", label: "Hosteller List" },
  { key: "photos", label: "Upload photos" },
];

function ImportTabs() {
  const searchParams = useSearchParams();

  // Arriving from a section card's "Add Students" button carries the section in
  // the URL. That context belongs to the Add flow and means nothing to roll
  // mapping, so such a link always lands on Add and the tabs are hidden - the
  // Office came here to do one specific thing.
  const isSectionLocked = !!(
    searchParams.get("sectionId") &&
    searchParams.get("section") &&
    searchParams.get("department") &&
    searchParams.get("year")
  );

  const [mode, setMode] = useState<Mode>("add");
  const active: Mode = isSectionLocked ? "add" : mode;

  return (
    <div className="space-y-6">
      {!isSectionLocked && (
        <SegmentedTabs options={TABS} value={active} onChange={(k) => setMode(k as Mode)} />
      )}
      {active === "add" ? <AddStudentsImport /> : active === "map" ? <RollNumberMappingImport /> : active === "sync" ? <FinalListSync /> : active === "hosteller" ? <HostellerCheckImport /> : active === "hostellerList" ? <HostellerListImport /> : active === "photos" ? <StudentPhotoUpload /> : <StudentDataUpdateImport />}
    </div>
  );
}

export default function OfficeStudentImportPage() {
  // useSearchParams needs a boundary above it.
  return (
    <Suspense fallback={null}>
      <ImportTabs />
    </Suspense>
  );
}
