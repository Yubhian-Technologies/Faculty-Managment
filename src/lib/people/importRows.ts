import { employeeIdTakenMessage } from "@/lib/firestore/employeeIds";
import { isEmployeeIdReserved } from "@/lib/firestore/employeeIdKeys";
import { isStaffMobileTaken } from "@/lib/supportingStaff/staffMobile";

// Runs an import's validated rows, a few at a time. Each row is created on its own (all or nothing), and the run stops
// starting new rows before the server would cut it off: what was not started is reported so it can be imported again.

export const IMPORT_TIME_BUDGET_MS = 270_000; // the routes declare maxDuration = 300
const PARALLEL = 5;

export interface ImportJob {
  row: number;
  employeeId: string;
  run: () => Promise<{ id: string }>;
}

function reasonOf(err: unknown): string {
  if (isEmployeeIdReserved(err)) return employeeIdTakenMessage({ taken: true, heldBy: err.heldBy });
  if (isStaffMobileTaken(err)) return err.userMessage;
  if (err && typeof err === "object" && (err as { code?: string }).code === "auth/email-already-exists") {
    return "Login not created - an account with this email already exists";
  }
  return "Unable to save this row. Import it again.";
}

export async function runImportJobs(jobs: ImportJob[], deadline = Date.now() + IMPORT_TIME_BUDGET_MS) {
  const createdIds: string[] = [];
  const failed: { row: number; employeeId: string; error: string }[] = [];
  let next = 0;

  async function worker() {
    while (next < jobs.length) {
      const job = jobs[next++];
      if (Date.now() >= deadline) {
        failed.push({ row: job.row, employeeId: job.employeeId, error: "Not processed - the import ran out of time. Import this row again." });
        continue;
      }
      try {
        createdIds.push((await job.run()).id);
      } catch (err) {
        console.error(`[people import] row ${job.row} failed`, err);
        failed.push({ row: job.row, employeeId: job.employeeId, error: reasonOf(err) });
      }
    }
  }
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  return { createdIds, failed };
}
