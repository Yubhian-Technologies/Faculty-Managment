"use client";

import { useState } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import type { FeedbackFormKind } from "@/types/subjectFeedback";
import { FeedbackResults } from "./FeedbackResults";
import { OpenFeedbackForm } from "./OpenFeedbackForm";
import { QuestionSetEditor } from "./QuestionSetEditor";

type Tab = { key: string; label: string; render: (go: (k: string) => void) => React.ReactNode };

/** Subject feedback for staff, per role: faculty (own), HOD (department), Principal / VP (college). */
export function StaffFeedbackHome({ who }: { who: "FACULTY" | "HOD" | "LEADER" }) {
  const view = who === "FACULTY" ? "mine" : who === "HOD" ? "department" : "college";
  const openKind: FeedbackFormKind = who === "FACULTY" ? "FACULTY" : who === "HOD" ? "HOD" : "COLLEGE";
  const tabs: Tab[] = [
    { key: "results", label: who === "FACULTY" ? "My Feedback" : who === "HOD" ? "Department Feedback" : "College Feedback", render: () => <FeedbackResults view={view} /> },
    ...(who === "HOD" ? [{ key: "mine", label: "My Subjects", render: () => <FeedbackResults view="mine" /> }] : []),
    { key: "open", label: who === "LEADER" ? "Open College Round" : "Open Feedback", render: (go) => <OpenFeedbackForm kind={openKind} onDone={() => go("results")} /> },
    ...(who === "LEADER" ? [{ key: "questions", label: "Questions", render: () => <QuestionSetEditor /> }] : []),
  ];
  const [tab, setTab] = useState("results");
  const current = tabs.find((t) => t.key === tab) ?? tabs[0];
  return (
    <div className="space-y-6">
      <PageHeader
        title={who === "FACULTY" ? "Student Feedback" : "Subject Feedback"}
        description={who === "FACULTY"
          ? "View what students think about the subjects you teach. Access feedback for your assigned sections and see feedback opened by your HOD or Principal."
          : who === "HOD" ? "Open student feedback for your department's subjects and sections, and see every faculty member's results."
          : "Open a feedback round for the whole college, see every department's results, and set the questions."}
      />
      <SegmentedTabs options={tabs.map((t) => ({ key: t.key, label: t.label }))} value={current.key} onChange={setTab} />
      {current.render(setTab)}
    </div>
  );
}
