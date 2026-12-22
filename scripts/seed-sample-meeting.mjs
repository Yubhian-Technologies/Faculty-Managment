/**
 * Test data: one HOD meeting for YEC > Computer Science & Engineering, dated today (IST), already accepted and
 * planned - the coordinator can open it, write the minutes, add action items and map them to faculty.
 * Same document shape as a meeting made through the app (accepted by the College Admin, planned by the HOD).
 * Dry run by default; --apply writes. Fixed document id, so running it twice never makes a second one.
 */
import { init, parseArgs, banner } from "./lib/scriptKit.mjs";
import { Timestamp } from "firebase-admin/firestore";

const { apply } = parseArgs();
banner(apply);
const { db } = init();

const COLLEGE = "6657e7f7107d44fe87ea"; // YUBHIAN ENGINEERING COLLEGE
const ID = "sample-cse-review";
const istDay = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
const now = new Date().toISOString();

const hod = { uid: "esQh1QPDVdhxBWx7daOArVA8I8k1", name: "DORA BABU" };
const coordinator = { uid: "1tiNIiIo6pbdufFRqldJAvldSzy1", name: "Keerthana Devi" };
const participants = [
  { uid: "FUoe3cL1lnf5q2HAHBA73D2z5NQ2", name: "Abhinav Sharma" },
  { uid: "VaLOCoEkXdN17wRkGdIXHK2fNmi2", name: "Divya Sri Reddy" },
  { uid: "hHWRxPACUOOGpfDjK6HlRrDqgk63", name: "Dr. Sandeep Kumar Reddy" },
  { uid: "LqhsDqA3iBYR5apNUAqqXNREDcD2", name: "Harsha Vardhan Goud" },
  { uid: "mSIMeW269tfrjbd3yjnXmQRPPKV2", name: "Nikhil Kumar Yadav" },
  { uid: "qluC5GWp4OamHXim3Uper0Ca8K03", name: "Farah Khan" },
];

const meeting = {
  typeId: "general", typeName: "Department Meeting",
  title: "CSE Semester Review and Action Plan (Sample)",
  purpose: "Review the semester's progress, mentoring and lab readiness, and agree the next actions. Sample meeting for testing.",
  date: istDay, startTime: "10:00", endTime: "11:30", mode: "IN_PERSON", venue: "CSE Seminar Hall", link: "", extra: {},
  agenda: [
    { id: "a1", title: "Syllabus completion and Mid-1 results review" },
    { id: "a2", title: "Student attendance shortage and mentoring follow-up" },
    { id: "a3", title: "Lab readiness for the university practical exams" },
    { id: "a4", title: "Industry visit and guest lecture plan" },
  ],
  departmentId: "AiBCtuZ1dh0YrFwlolCU", departmentName: "Computer Science & Engineering",
  hodUid: hod.uid, hodName: hod.name, requestedTo: ["PRINCIPAL", "VICE_PRINCIPAL"],
  actionTotal: 0, actionDone: 0, actionAwaiting: 0,
  createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
  decision: { decision: "ACCEPT", byUid: "MJh1w2lYrLSNM0tYJif750nJe7G3", byName: "RAVI KUMAR (College Admin)", at: now, remark: "" },
  coordinatorHistory: [{ at: now, byUid: hod.uid, byName: hod.name, fromUid: null, fromName: null, toUid: coordinator.uid, toName: coordinator.name, reason: "Assigned" }],
  coordinator, coordinatorUid: coordinator.uid,
  status: "PLANNED",
  participantUids: [hod.uid, coordinator.uid, ...participants.map((p) => p.uid)],
  participants,
  rev: 3,
};

const ref = db.collection("colleges").doc(COLLEGE).collection("meetings").doc(ID);
const existing = await ref.get();
console.log(`${existing.exists ? "ALREADY THERE (nothing to do)" : "WOULD CREATE"}: ${meeting.title} | ${meeting.date} ${meeting.startTime}-${meeting.endTime} | coordinator ${coordinator.name} | ${participants.length} faculty`);
if (apply && !existing.exists) { await ref.create(meeting); console.log("Created meeting", ID); }
