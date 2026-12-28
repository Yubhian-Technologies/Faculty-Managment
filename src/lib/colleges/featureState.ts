import type { Firestore } from "firebase-admin/firestore";
import { counsellingSwitchState } from "@/lib/counselling/enabled";
import { singleSourceSwitchState } from "@/lib/faculty/singleSourceSwitch";
import { facultyGroupsOn } from "@/lib/faculty/facultyGroupsSwitch";
import { otherGrantsOn } from "@/lib/leave/otherGrants";
import { midReportConfigRef, midReportIsOn, readMidReportConfig } from "@/lib/whatsapp/midReportConfig";
import { MESSAGE_KINDS } from "@/lib/whatsapp/rules";
import { collegeTemplatesRef } from "@/lib/whatsapp/server";
import { configRef as visitorPassConfigRef } from "@/lib/visitorPasses/whatsapp";
import { paymentRefs } from "@/lib/payments/server";
import { examFeeSettingsRef } from "@/lib/examFees/refs";

// What is switched on for a college and what is still missing from its setup: the Super Admin's compare grid and the
// college page's Features / checklist. Read-only; one small set of reads per college (never a Working Key).

export interface FeatureCell { on: boolean; detail?: string }
export interface ChecklistItem { key: string; label: string; done: boolean; tab: "overview" | "payments" | "messaging" | "academic" | "menus" | "edit" | "users"; account?: "fees" | "exam" }
export interface CollegeFeatureRow {
  id: string; name: string; isActive: boolean; category: "MAIN" | "TEST";
  features: { feesPayment: FeatureCell; examFees: FeatureCell; autoWhatsapp: FeatureCell; hodWhatsapp: FeatureCell; visitorWhatsapp: FeatureCell; counselling: FeatureCell; singleSource: FeatureCell; facultyGroups: FeatureCell; otherLeaveGrants: FeatureCell };
  checklist: ChecklistItem[];
}

type Data = Record<string, unknown> | undefined;
const complete = (d: Data) => !!d && !!String(d.merchantId ?? "") && !!String(d.accessCode ?? "") && !!d.workingKeyEnc;
const envLabel = (d: Data) => (d?.env === "LIVE" ? "Live" : "Test");
const source = (s: { byEnvironment: boolean; setting: boolean }) => (s.byEnvironment ? "On by the server setting" : s.setting ? "Switched on here" : undefined);

export async function loadCollegeFeatureRow(db: Firestore, id: string, college: Data): Promise<CollegeFeatureRow> {
  const c = db.collection("colleges").doc(id);
  const refs = paymentRefs(db, id);
  const [examFlag, fees, exam, mid, visitor, templates, general, principals, counselling, singleSource, groupsOn, grantsOn] = await Promise.all([
    examFeeSettingsRef(db, id).get(), refs.settings.get(), refs.examSettings.get(), midReportConfigRef(db, id).get(), visitorPassConfigRef(db, id).get(),
    collegeTemplatesRef(db, id).get(), c.collection("settings").doc("general").get(),
    c.collection("users").where("role", "==", "PRINCIPAL").limit(5).get(), counsellingSwitchState(db, id), singleSourceSwitchState(db, id), facultyGroupsOn(db, id),
    otherGrantsOn(db, id),
  ]);
  const feesData = fees.data() as Data, examData = exam.data() as Data;
  const moduleOn = examFlag.data()?.enabled === true;
  const examOnline = examData?.enabled === true && complete(examData);
  const tpl = (templates.data() ?? {}) as Record<string, { templateId?: string; channelId?: string } | undefined>;
  const tplCount = MESSAGE_KINDS.filter((k) => !!tpl[k]?.templateId && !!tpl[k]?.channelId).length;
  const v = (visitor.data() ?? {}) as { enabled?: boolean; templateId?: string; channelId?: string };
  const principal = principals.docs.some((d) => (d.data() as { isActive?: boolean }).isActive !== false);

  const features: CollegeFeatureRow["features"] = {
    feesPayment: { on: feesData?.enabled === true && complete(feesData), ...(feesData?.enabled === true && complete(feesData) ? { detail: envLabel(feesData) } : {}) },
    examFees: { on: moduleOn && examOnline, detail: moduleOn ? (examOnline ? envLabel(examData) : "Module on, online payment off") : undefined },
    autoWhatsapp: { on: tplCount > 0, detail: `${tplCount} of ${MESSAGE_KINDS.length}` },
    hodWhatsapp: { on: midReportIsOn(readMidReportConfig(mid.data())) },
    visitorWhatsapp: { on: v.enabled === true && !!v.templateId && !!v.channelId },
    counselling: { on: counselling.enabled, detail: source(counselling) },
    singleSource: { on: singleSource.enabled, detail: source(singleSource) },
    facultyGroups: { on: groupsOn },
    otherLeaveGrants: { on: grantsOn },
  };
  const checklist: ChecklistItem[] = [
    { key: "principal", label: "Principal login created", done: principal, tab: "users" },
    { key: "campus", label: "Campus location fence set", done: !!college?.campusLocation, tab: "edit" },
    { key: "norms", label: "Faculty norms saved", done: general.exists, tab: "academic" },
    { key: "feesAccount", label: "College fees CCAvenue account entered", done: complete(feesData), tab: "payments", account: "fees" },
    { key: "whatsapp", label: "WhatsApp template set for an automatic message", done: tplCount > 0, tab: "messaging" },
    ...(moduleOn ? [{ key: "examAccount", label: "Exam fee CCAvenue account entered", done: complete(examData), tab: "payments" as const, account: "exam" as const }] : []),
  ];
  return {
    id, name: String(college?.name ?? id), isActive: college?.isActive !== false, category: college?.collegeCategory === "TEST" ? "TEST" : "MAIN",
    features, checklist,
  };
}

export async function loadAllCollegeFeatureRows(db: Firestore): Promise<CollegeFeatureRow[]> {
  const snap = await db.collection("colleges").get();
  const rows = await Promise.all(snap.docs.map((d) => loadCollegeFeatureRow(db, d.id, d.data() as Data)));
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}
