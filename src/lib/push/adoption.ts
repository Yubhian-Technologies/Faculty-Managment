import type { PushDevicesDoc } from "@/lib/push/send";

// "Alerts On" on the HOD and Principal / VP dashboards: how many of their faculty get Vishnu People alerts on a phone
// or computer (any device on `pushDevices/{uid}`), how many of those through the Home Screen app, and who has not
// set it up yet - so they can ask them to. Pure; the server part is api/college/push/adoption.

export interface AdoptionPerson { facultyId: string; name: string; department: string; uid?: string }

export interface AdoptionSummary {
  /** Faculty with a login (only they can get alerts). */
  total: number;
  /** At least one device with alerts on. */
  on: number;
  /** Of those, alerts on in the Home Screen app. */
  app: number;
  /** Active faculty with no login yet - not counted in `total`. */
  noLogin: number;
  /** Who has not turned alerts on, by department then name. */
  notOn: { facultyId: string; name: string; department: string }[];
}

export function summarizeAdoption(people: AdoptionPerson[], devicesOf: Map<string, PushDevicesDoc | undefined>): AdoptionSummary {
  let total = 0, on = 0, app = 0, noLogin = 0;
  const notOn: AdoptionSummary["notOn"] = [];
  for (const p of people) {
    if (!p.uid) { noLogin++; continue; }
    total++;
    const devices = Object.values(devicesOf.get(p.uid)?.devices ?? {});
    if (devices.length === 0) { notOn.push({ facultyId: p.facultyId, name: p.name, department: p.department }); continue; }
    on++;
    if (devices.some((d) => d.app === true)) app++;
  }
  notOn.sort((a, b) => a.department.localeCompare(b.department) || a.name.localeCompare(b.name));
  return { total, on, app, noLogin, notOn };
}
