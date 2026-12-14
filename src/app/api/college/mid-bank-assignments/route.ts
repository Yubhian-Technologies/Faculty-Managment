export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { partsOf } from "@/lib/subjects/parts";
import { reviewingDepartment } from "@/lib/midBank/reviewer";
import { FieldValue } from "firebase-admin/firestore";
import { checkSetShare, paperProgress, setNumbers } from "@/lib/midPapers/pattern";
import { patternForSubject } from "@/lib/midPapers/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { getHodDepartmentScope } from "@/lib/departments/scope";
import { cachedHodScope } from "@/lib/departments/cachedHodScope";
import { loadMidSettings } from "@/lib/exams/midSettings";
import { notify } from "@/lib/notify";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { isDeadlineLocked } from "@/lib/midBank/deadline";
import { ALL_BRANCHES, assignmentIdFor, checkAssignment, planSetterChanges, groupBranchLabel, isAllBranches, isGroupBranch, scopeBranches, sectionsForScope } from "@/lib/midBank/assignments";
import { assignmentsCol, branchesOf, candidatesFor, loadFacultyIndex, loadFacultyIndexCached, hodMayAssign, loadAssignments, reviewDepartmentsForScope, startedByAssignment } from "@/lib/midBank/assignmentsServer";
import { actorName, guardError, loadDeadline, loginUidsOf, MID_BANK_OVERSEERS, midBankRefs, bankTeachingFor, bankTeachingForCached, loadSubject } from "@/lib/midBank/server";
import { departmentNamesById, ownerDepartmentNames } from "@/lib/subjects/ownerDepartment";
import { arrangeWithOrders, loadArrangedOrdersSafe, orderRankOf } from "@/lib/faculty/facultyOrder";
import type { MidBankAssignment, MidBankDeadline, MidPaperQuestion, MidQuestionBank, Subject } from "@/types";

// "The HOD assigns" colleges: who prepares each subject's bank / papers for one deadline.
//   GET  ?deadlineId=   the subjects (HOD: those their department reviews; Exam Cell / leadership: all), per branch and
//                       for the whole subject: sections, teachers, the assignment, whether the caller may assign, the
//                       faculty who may be picked (teaching it there first, then the reviewing department's faculty).
//   POST { deadlineId, subjectId, scope: "BRANCH" | "GROUP" | "SUBJECT", branch | branches (GROUP), facultyIds }  assign / reassign (HOD of the
//                       reviewing department; [] removes). A setter who already started can't be removed.

const VIEW_ROLES = ["HOD", ...MID_BANK_OVERSEERS];

async function load(db: FirebaseFirestore.Firestore, collegeId: string, d: MidBankDeadline, scope: Awaited<ReturnType<typeof getHodDepartmentScope>> | null, onlySubject?: string, fresh = false, newGroup?: string, papers = false) {
  // GET shows the card from the short server copies; a save (POST, fresh) re-reads everything it decides on.
  const [rows, assignments, bankSnap, names, faculty] = await Promise.all([
    fresh ? bankTeachingFor(db, collegeId, d) : bankTeachingForCached(db, collegeId, d),
    loadAssignments(db, collegeId, d.id),
    midBankRefs(db, collegeId).banks.where("deadlineId", "==", d.id).get(),
    departmentNamesById(db, collegeId),
    fresh ? loadFacultyIndex(db, collegeId) : loadFacultyIndexCached(db, collegeId),
  ]);
  const banks = bankSnap.docs.map((b) => b.data() as MidQuestionBank);
  const arrangedOrders = await loadArrangedOrdersSafe(db, collegeId);
  const started = startedByAssignment(banks);
  const subjectIds = [...new Set(rows.map((r) => r.subjectId))].filter((s) => !onlySubject || s === onlySubject);
  const subjCol = midBankRefs(db, collegeId).college.collection("subjects");
  const subjects = new Map((subjectIds.length ? await db.getAll(...subjectIds.map((id) => subjCol.doc(id))) : []).filter((s) => s.exists).map((s) => [s.id, { ...(s.data() as Subject), id: s.id }]));
  // Question-papers colleges: how many papers each subject gets (the Exam Cell's pattern) - the HOD may share them.
  const paperCount = new Map<string, number>();
  if (papers) {
    const counts = await Promise.all([...subjects.values()].map(async (sub) => [sub.id, (await patternForSubject(db, collegeId, sub))?.setsPerFaculty ?? 0] as const));
    for (const [id, n] of counts) paperCount.set(id, n);
  }
  const out = [];
  for (const subjectId of subjectIds) {
    const subject = subjects.get(subjectId);
    if (!subject) continue;
    const branches = branchesOf(rows, subjectId);
    const scopes = [...branches, ALL_BRANCHES];
    const items: ({ branch: string; depts: string[]; canAssign: boolean } | null)[] = [];
    for (const branch of scopes) {
      const depts = reviewDepartmentsForScope(rows, subject, branch, names);
      if (isAllBranches(branch) && depts.length === 0) { items.push(null); continue; }
      // Only the reviewing department's HOD assigns; the Exam Cell / leadership see it read-only.
      const canAssign = !!scope && hodMayAssign(scope, depts, ownerDepartmentNames(subject, names).length > 0);
      items.push({ branch, depts, canAssign });
    }
    // The Subject Department's HOD (own department, never a 1st-year coordinator) chooses the branches that prepare
    // and approve their own papers (Subject.ownBranchPapers) - offered among the branches the subject is taught in.
    const owners = ownerDepartmentNames(subject, names);
    const canSetOwnPapers = !!scope && owners.length > 0 && !!reviewingDepartment(scope, owners, true);
    const idByName = new Map([...names].map(([id, n]) => [n, id] as const));
    const ownIds = new Set((subject.ownBranchPapers ?? []).map((d) => d.id));
    const ownPaperOptions = canSetOwnPapers
      ? [...new Set([...branches.filter((b) => !owners.includes(b) && idByName.has(b)).map((b) => idByName.get(b)!), ...ownIds])]
          .map((id) => ({ departmentId: id, name: names.get(id) || (subject.ownBranchPapers ?? []).find((d) => d.id === id)?.name || id, on: ownIds.has(id) }))
          .sort((a, b) => a.name.localeCompare(b.name))
      : [];
    // HOD: only subjects they review somewhere (or whose own-paper branches they choose).
    if (scope && !items.some((i) => i?.canAssign) && !canSetOwnPapers) continue;
    const view = (branch: string, depts: string[], canAssign: boolean) => {
      const a = assignments.find((x) => x.subjectId === subjectId && x.branch === branch) ?? null;
      const secs = sectionsForScope(rows, subjectId, branch);
      return {
        branch, reviewDepartments: depts, canAssign,
        sections: secs.map((s) => ({ sectionName: s.sectionName, branch: s.branch, facultyNames: s.facultyNames })),
        assignment: a && { ...a, started: [...(started.get(a.id) ?? [])] },
        // Teachers of it first, as before; inside each group a department's people in its arranged order (Arrange Order on Staff Profiles).
        candidates: canAssign
          ? arrangeWithOrders(candidatesFor(faculty, rows, subjectId, branch, depts), arrangedOrders, (c) => ({ department: c.department, facultyId: c.facultyId, group: c.teaches }))
              // the position travels with the person so a picker that merges several branches' lists can keep the order
              .map((c) => ({ ...c, orderRank: orderRankOf(arrangedOrders, c.department, c.facultyId) }))
          : [],
      };
    };
    const perBranch = [];
    for (let i = 0; i < branches.length; i++) { const it = items[i]!; perBranch.push(view(it.branch, it.depts, it.canAssign)); }
    const w = items[branches.length];
    // Groups of branches (one paper for e.g. CSE + EEE): the saved ones, plus the one a save is about to create.
    // The HOD assigns a group only when they may assign every branch in it.
    const groupLabels = [...new Set([
      ...assignments.filter((a) => a.subjectId === subjectId && isGroupBranch(a.branch)).map((a) => a.branch),
      ...(newGroup && isGroupBranch(newGroup) ? [newGroup] : []),
    ])].sort();
    const groups = groupLabels.map((label) => {
      const members = scopeBranches(label) ?? [];
      const known = members.every((m) => branches.includes(m));
      const canAssign = known && members.every((m) => items[branches.indexOf(m)]?.canAssign);
      return view(label, reviewDepartmentsForScope(rows, subject, label, names), canAssign);
    });
    out.push({
      subjectId, subjectName: subject.name, subjectCode: subject.code, ownerDepartments: ownerDepartmentNames(subject, names),
      paperCount: paperCount.get(subjectId) ?? null,
      ownPapers: canSetOwnPapers ? { options: ownPaperOptions } : null,
      branches: perBranch, groups,
      whole: w ? view(ALL_BRANCHES, w.depts, w.canAssign) : null,
    });
  }
  return { rows, assignments, banks, out: out.sort((a, b) => a.subjectName.localeCompare(b.subjectName)) };
}

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...VIEW_ROLES);
    const db = getAdminDb();
    const deadline = loadDeadline(db, session.collegeId, new URL(request.url).searchParams.get("deadlineId") ?? "");
    // Warm the shared reads `load` uses while the HOD's scope is still being read (same cached promises, read once).
    deadline.then((x) => x && bankTeachingForCached(db, session.collegeId, x)).catch(() => undefined);
    loadFacultyIndexCached(db, session.collegeId).catch(() => undefined);
    const [d, settings, scope] = await Promise.all([
      deadline,
      loadMidSettings(db, session.collegeId),
      session.role === "HOD" ? cachedHodScope(db, session.collegeId, session.uid) : null,
    ]);
    if (!d) return NextResponse.json({ error: "Deadline not found. It may have been deleted." }, { status: 404 });
    const { out } = await load(db, session.collegeId, d, scope, undefined, false, undefined, settings.midPreparation === "PAPERS");
    return NextResponse.json({ mode: settings.midAssignment, deadline: { ...d, locked: isDeadlineLocked(d.deadline) }, subjects: out });
  } catch (err) {
    return guardError(err, "[college/mid-bank-assignments GET]");
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD");
    const body = (await readJsonBody(request)) as { deadlineId?: string; subjectId?: string; scope?: string; branch?: string; branches?: unknown; facultyIds?: unknown; setShare?: unknown; dryRun?: boolean };
    const db = getAdminDb();
    const settings = await loadMidSettings(db, session.collegeId);
    if (settings.midAssignment !== "HOD") return NextResponse.json({ error: "In this college faculty start their own - the Exam Cell can switch to \"The HOD assigns\" in Mid Configuration" }, { status: 409 });
    const d = await loadDeadline(db, session.collegeId, String(body.deadlineId ?? ""));
    if (!d) return NextResponse.json({ error: "Deadline not found. It may have been deleted." }, { status: 404 });
    if (isDeadlineLocked(d.deadline)) return NextResponse.json({ error: "The deadline has passed - ask the Exam Cell to extend it" }, { status: 403 });
    const scopeKind = body.scope === "SUBJECT" ? "SUBJECT" : body.scope === "GROUP" ? "GROUP" : "BRANCH";
    // A group is named by its branches (sorted) - the same label whichever order they were ticked in.
    const branch = scopeKind === "SUBJECT" ? ALL_BRANCHES
      : scopeKind === "GROUP" ? groupBranchLabel(Array.isArray(body.branches) ? body.branches.map(String).filter(Boolean) : scopeBranches(String(body.branch ?? "")) ?? [])
      : String(body.branch ?? "");
    if (scopeKind === "GROUP" && (scopeBranches(branch) ?? []).length < 2) return NextResponse.json({ error: "Pick at least two branches for one paper" }, { status: 400 });
    const subjectId = String(body.subjectId ?? "");
    const facultyIds = [...new Set(Array.isArray(body.facultyIds) ? body.facultyIds.map(String).filter(Boolean) : [])];

    const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
    const papers = settings.midPreparation === "PAPERS";
    const { out } = await load(db, session.collegeId, d, scope, subjectId, true, scopeKind === "GROUP" ? branch : undefined, papers);
    const subj = out[0];
    if (!subj) return NextResponse.json({ error: "Your department doesn't look after this subject" }, { status: 403 });
    const target = scopeKind === "SUBJECT" ? subj.whole : scopeKind === "GROUP" ? subj.groups.find((g) => g.branch === branch) : subj.branches.find((b) => b.branch === branch);
    if (!target) return NextResponse.json({ error: scopeKind === "SUBJECT" ? "One paper for all branches needs the subject's Subject Department set (Academics)" : "This subject isn't taught in that branch" }, { status: 400 });
    if (scopeKind === "GROUP" && !(scopeBranches(branch) ?? []).every((b) => subj.branches.some((x) => x.branch === b))) return NextResponse.json({ error: "Every branch of the paper must teach this subject" }, { status: 400 });
    if (!target.canAssign) return NextResponse.json({ error: "Only the HOD of this subject's department can assign it" }, { status: 403 });
    // Taught in parts (BEEE: Electrical / Electronics): one paper per part, each by its own department.
    if (scopeKind !== "BRANCH" && partsOf(await loadSubject(db, session.collegeId, subjectId))) {
      return NextResponse.json({ error: "This subject is taught in parts - assign each part's paper on its own row." }, { status: 400 });
    }

    const existing = [...subj.branches, ...subj.groups, ...(subj.whole ? [subj.whole] : [])].filter((x) => x.assignment && x.branch !== branch).map((x) => x.assignment!);
    const names = new Map(target.candidates.map((c) => [c.facultyId, c.name]));
    for (const n of target.assignment?.facultyIds ?? []) if (!names.has(n)) names.set(n, target.assignment!.facultyNames[target.assignment!.facultyIds.indexOf(n)] ?? "");
    const errors = checkAssignment({
      existing, scope: scopeKind, branch, facultyIds,
      candidateIds: new Set([...target.candidates.map((c) => c.facultyId), ...(target.assignment?.facultyIds ?? [])]),
      currentIds: target.assignment?.facultyIds ?? [], namesById: names,
    });
    if (errors.length) return NextResponse.json({ error: errors[0], errors }, { status: 409 });

    // Question papers shared among the setters (A: Paper 1, B: Paper 2 ...): every paper has a setter, every setter a
    // paper.
    let setShare: Record<string, number[]> | undefined;
    if (papers && body.setShare && facultyIds.length > 0) {
      const total = subj.paperCount ?? 0;
      if (total < 2) return NextResponse.json({ error: "This subject has only one question paper - nothing to share" }, { status: 400 });
      const share = checkSetShare(body.setShare, facultyIds, total, (f) => names.get(f) || "A setter");
      if (share.errors.length) return NextResponse.json({ error: share.errors[0], errors: share.errors }, { status: 400 });
      setShare = share.value;
    }
    const id = assignmentIdFor(d.id, subjectId, branch);
    // Work already started under this assignment: a removed setter's is withdrawn (kept), one added back restored,
    // changed papers applied - never what the Exam Cell already chose for the exam (planSetterChanges).
    const refs = midBankRefs(db, session.collegeId);
    const started = (await refs.banks.where("deadlineId", "==", d.id).get()).docs
      .map((x) => ({ ...(x.data() as Omit<MidQuestionBank, "id">), id: x.id }))
      .filter((b) => b.assignmentId === id);
    const total = papers ? subj.paperCount ?? 0 : 0;
    const allPapers = Array.from({ length: total }, (_, i) => i + 1);
    const chosen = new Map<string, number[]>();
    for (const c of started.length ? (await refs.college.collection("midPaperChoices").where("bankId", "in", started.slice(0, 30).map((b) => b.id)).get()).docs : []) {
      const bid = String(c.get("bankId"));
      chosen.set(bid, [...(chosen.get(bid) ?? []), Number(c.get("setNo"))]);
    }
    const questionsOf = new Map<string, { set?: number; text?: string }[]>();
    await Promise.all(started.map(async (b) => questionsOf.set(b.id, (await refs.questions(b.id).get()).docs.map((q) => q.data() as { set?: number; text?: string }))));
    const plan = planSetterChanges(started.map((b) => {
      const written: Record<number, number> = {};
      for (const q of questionsOf.get(b.id) ?? []) if (q.set) written[q.set] = (written[q.set] ?? 0) + 1;
      return {
        bankId: b.id, facultyId: b.ownerFacultyId, name: b.ownerName || names.get(b.ownerFacultyId) || "A setter", withdrawn: !!b.withdrawn,
        sets: b.kind === "PAPERS" && b.pattern ? setNumbers(b.pattern) : [], approval: b.approval ?? null, chosenSets: chosen.get(b.id) ?? [], written,
      };
    }), { facultyIds, setShare, total: started.some((b) => b.kind === "PAPERS") ? total : 0 });
    if (plan.errors.length) return NextResponse.json({ error: plan.errors[0], errors: plan.errors }, { status: 409 });
    // The HOD's page asks first (dryRun) and shows what will happen before saving.
    if (body.dryRun) return NextResponse.json({ changes: plan.changes });

    const ref = assignmentsCol(db, session.collegeId).doc(id);
    const byName = (await actorName(db, session.collegeId, session.uid)) || session.email;
    const now = new Date().toISOString();
    const before = target.assignment?.facultyIds ?? [];
    // Apply the changes to started work first (each in its own transaction).
    for (const ch of plan.changes) {
      const bankRef = refs.banks.doc(ch.bankId);
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(bankRef);
        if (!snap.exists) return;
        const bank = snap.data() as MidQuestionBank;
        if (ch.kind === "WITHDRAW") {
          tx.update(bankRef, { withdrawn: { at: now, byUid: session.uid, byName }, updatedAt: new Date() });
          return;
        }
        const update: Record<string, unknown> = { withdrawn: FieldValue.delete(), updatedAt: new Date() };
        if (bank.kind === "PAPERS" && bank.pattern && total > 0) {
          const nextPattern = { ...bank.pattern, sets: ch.to.length === allPapers.length ? FieldValue.delete() : ch.to };
          const forProgress = { ...bank.pattern, sets: ch.to.length === allPapers.length ? undefined : ch.to };
          const prog = paperProgress(forProgress, (questionsOf.get(ch.bankId) ?? []) as MidPaperQuestion[]);
          Object.assign(update, {
            "pattern.sets": nextPattern.sets, setProgress: prog.setProgress, completeCount: prog.completeCount, totalCount: prog.totalCount,
            status: prog.allComplete ? "COMPLETE" : "IN_PROGRESS",
          });
          // The HOD approved / was sent other papers: back to the setter to submit again.
          if (ch.resetsApproval) Object.assign(update, {
            approval: FieldValue.delete(),
            approvalHistory: [...(bank.approvalHistory ?? []), { at: now, byUid: session.uid, byName, action: "PAPERS_CHANGED", remarks: `Papers changed by the HOD: now Paper ${ch.to.join(", ")} - submit again` }],
          });
        }
        tx.update(bankRef, update);
      });
    }
    if (facultyIds.length === 0) {
      await ref.delete();
    } else {
      const data: Omit<MidBankAssignment, "id"> = {
        deadlineId: d.id, subjectId, subjectName: subj.subjectName, subjectCode: subj.subjectCode, scope: scopeKind, branch,
        branches: scopeKind === "SUBJECT" ? [...new Set(subj.branches.map((b) => b.branch))] : scopeKind === "GROUP" ? scopeBranches(branch) ?? [] : [branch],
        facultyIds, facultyNames: facultyIds.map((f) => names.get(f) ?? ""),
        ...(setShare ? { setShare } : {}),
        assignedByUid: session.uid, assignedByName: byName, at: now,
        history: [...(target.assignment?.history ?? []), { at: now, byName, facultyNames: facultyIds.map((f) => names.get(f) ?? "") }].slice(-20),
      };
      await ref.set(data);
    }
    await writeAuditLogSafe(db, session.collegeId, {
      action: "MID_BANK_ASSIGNED", performedBy: session.uid, performedByName: byName, targetId: id,
      details: {
        subject: `${subj.subjectName} (${subj.subjectCode})`, branch, setters: facultyIds.map((f) => `${names.get(f) ?? f}${setShare ? ` (Paper ${setShare[f].join(", ")})` : ""}`),
        ...(plan.changes.length ? { startedWork: plan.changes.map((c) => `${c.name}: ${c.kind === "WITHDRAW" ? "withdrawn" : c.kind === "RESTORE" ? "restored" : `Paper ${c.from.join(", ")} -> ${c.to.join(", ")}`}`) } : {}),
      },
    });
    // Tell setters whose started work changed.
    const changedUids = await loginUidsOf(db, session.collegeId, plan.changes.map((c) => c.facultyId));
    for (const c of plan.changes) {
      const uid = changedUids.get(c.facultyId);
      if (!uid) continue;
      const msg = c.kind === "WITHDRAW"
        ? `${byName} removed you as setter of ${subj.subjectName} (${subj.subjectCode}). What you wrote is kept, read-only.`
        : c.kind === "RESTORE" ? `${byName} assigned you ${subj.subjectName} (${subj.subjectCode}) again - your earlier work is back.`
        : `${byName} changed your ${subj.subjectName} papers to Paper ${c.to.join(", ")}.${c.resetsApproval ? " Submit it to the HOD again." : ""}`;
      await notify(db, session.collegeId, uid, "MID_BANK_ASSIGNED", `Mid ${d.midNumber} setters changed: ${subj.subjectName}`, msg, "/panel/mid-bank");
    }
    // Tell the newly assigned setters (not those just told their work was restored).
    const added = facultyIds.filter((f) => !before.includes(f) && !plan.changes.some((c) => c.facultyId === f && c.kind === "RESTORE"));
    const uids = await loginUidsOf(db, session.collegeId, added);
    const what = settings.midPreparation === "PAPERS" ? "question papers" : "question bank";
    for (const f of added) {
      const uid = uids.get(f);
      if (uid) await notify(db, session.collegeId, uid, "MID_BANK_ASSIGNED", `Prepare the Mid ${d.midNumber} ${what}: ${subj.subjectName}`,
        `${byName} assigned you the ${subj.subjectName} (${subj.subjectCode}) ${what}${setShare ? ` - Paper ${setShare[f].join(", ")} of ${subj.paperCount}` : ""} for ${isAllBranches(branch) ? "all branches" : isGroupBranch(branch) ? (scopeBranches(branch) ?? []).join(", ") : branch} - due ${d.deadline}.`, "/panel/mid-bank");
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    const bad = badBodyResponse(err);
    if (bad) return bad;
    return guardError(err, "[college/mid-bank-assignments POST]");
  }
}
