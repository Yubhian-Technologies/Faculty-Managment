import { useMidPapers } from "@/hooks/useMidPapers";

// Menu labels that follow a college setting: in a college that prepares question papers (Exam Cell > Mid
// Configuration), the Mid Question Bank entries read "Mid Question Papers" (the Exam Cell's progress page reads
// "Mid Paper Tracker") and the Exam Cell's Mid Question Paper page reads "Mid Paper Selection". One cached
// request (useMidPapers); until it answers (or for roles that can't read it) the menu keeps its usual labels.

const MID_HREFS = ["/panel/mid-bank", "/hod/question-banks"];
const EXAM_CELL_TRACKER_HREF = "/exam-cell/question-banks";
const EXAM_CELL_SELECTION_HREF = "/exam-cell/mid-question-paper";

export function useNavLabels(): (href: string, label: string) => string {
  const papers = useMidPapers();
  return (href, label) => {
    if (!papers) return label;
    if (href === EXAM_CELL_TRACKER_HREF) return label.replace("Mid Question Bank", "Mid Paper Tracker");
    if (href === EXAM_CELL_SELECTION_HREF) return label.replace("Mid Question Paper", "Mid Paper Selection");
    return MID_HREFS.includes(href) ? label.replace("Mid Question Bank", "Mid Question Papers") : label;
  };
}
