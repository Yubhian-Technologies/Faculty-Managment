import type { Firestore } from "firebase-admin/firestore";
import { FieldValue } from "firebase-admin/firestore";
import { sendTemplate, treeexConfigured } from "@/lib/whatsapp/treeex";
import {
  buildSportsReminderVariables,
  DEFAULT_SPORTS_WHATSAPP_TEMPLATE,
  getIstClock,
  isSessionDueForReminder,
  resolveStudentReminderPhone,
  type SportsWhatsappTemplateConfig,
} from "@/lib/sports/reminders";
import { locationDoc } from "@/lib/sports/server";
import type { SportsEnrollment, SportsSession } from "@/types";

export const SPORTS_WHATSAPP_DOC = "sportsWhatsapp";

/** Loads configurable Super Admin WhatsApp template for 20-min sports session reminders. */
export async function loadSportsWhatsappConfig(db: Firestore): Promise<SportsWhatsappTemplateConfig> {
  const snap = await db.collection("systemSettings").doc(SPORTS_WHATSAPP_DOC).get();
  if (!snap.exists) return { ...DEFAULT_SPORTS_WHATSAPP_TEMPLATE };
  const data = snap.data() as Partial<SportsWhatsappTemplateConfig>;
  return {
    enabled: data.enabled !== false,
    template: data.template?.trim() || DEFAULT_SPORTS_WHATSAPP_TEMPLATE.template,
    ...(data.templateId ? { templateId: data.templateId } : {}),
    ...(data.channelId ? { channelId: data.channelId } : {}),
    languageCode: data.languageCode?.trim() || DEFAULT_SPORTS_WHATSAPP_TEMPLATE.languageCode,
    variables:
      Array.isArray(data.variables) && data.variables.length > 0
        ? data.variables.map(String)
        : DEFAULT_SPORTS_WHATSAPP_TEMPLATE.variables,
  };
}

export interface SportsReminderSweepResult {
  dateKey: string;
  sessionsChecked: number;
  sessionsDue: number;
  sent: number;
  skippedNoPhone: number;
  skippedAlreadySent: number;
  failed: number;
}

/**
 * Sweeps all locations for active sports sessions starting in ~20 minutes (15..25 min window)
 * and sends a WhatsApp template reminder to each enrolled student's own mobile number once per day.
 */
export async function sweepSportsSessionReminders(
  db: Firestore,
  options: { now?: Date; dryRun?: boolean } = {}
): Promise<SportsReminderSweepResult> {
  const clock = getIstClock(options.now ?? new Date());
  const config = await loadSportsWhatsappConfig(db);

  const summary: SportsReminderSweepResult = {
    dateKey: clock.dateKey,
    sessionsChecked: 0,
    sessionsDue: 0,
    sent: 0,
    skippedNoPhone: 0,
    skippedAlreadySent: 0,
    failed: 0,
  };

  if (!config.enabled) return summary;
  if (!options.dryRun && !treeexConfigured()) return summary;

  const locationsSnap = await db.collection("locations").select().get();

  for (const locSnap of locationsSnap.docs) {
    const loc = locationDoc(db, locSnap.id);
    const sessionsSnap = await loc.collection("sportsSessions").where("isActive", "==", true).get();

    for (const sDoc of sessionsSnap.docs) {
      summary.sessionsChecked += 1;
      const sportSession = { ...(sDoc.data() as SportsSession), id: sDoc.id };
      if (!isSessionDueForReminder(sportSession, clock)) continue;
      summary.sessionsDue += 1;

      const logRef = loc.collection("sportsReminderLogs").doc(`${sportSession.id}__${clock.dateKey}`);
      const [enrollSnap, logSnap] = await Promise.all([
        loc
          .collection("sportsEnrollments")
          .where("sessionId", "==", sportSession.id)
          .where("isActive", "==", true)
          .get(),
        logRef.get(),
      ]);

      const alreadySent = new Set<string>(
        ((logSnap.data() as { sentEnrollmentIds?: string[] } | undefined)?.sentEnrollmentIds ?? []).map(String)
      );

      const newlySent: string[] = [];

      for (const eDoc of enrollSnap.docs) {
        const enrollment = { ...(eDoc.data() as SportsEnrollment), id: eDoc.id };
        if (alreadySent.has(enrollment.id)) {
          summary.skippedAlreadySent += 1;
          continue;
        }
        const phone = resolveStudentReminderPhone(enrollment);
        if (!phone) {
          summary.skippedNoPhone += 1;
          continue;
        }

        if (options.dryRun) {
          summary.sent += 1;
          continue;
        }

        try {
          const variables = buildSportsReminderVariables(
            enrollment,
            sportSession,
            clock.dateKey,
            config.variables
          );
          await sendTemplate({
            to: phone,
            template: config.template,
            ...(config.templateId ? { templateId: config.templateId } : {}),
            ...(config.channelId ? { channelId: config.channelId } : {}),
            languageCode: config.languageCode,
            variables,
            idempotencyKey: `sports_${sportSession.id}_${clock.dateKey}_${enrollment.id}`,
          });
          newlySent.push(enrollment.id);
          summary.sent += 1;
        } catch (err) {
          summary.failed += 1;
          console.error(`[sports-reminders] send failed for ${enrollment.id}:`, err);
        }
      }

      if (!options.dryRun && newlySent.length > 0) {
        await logRef.set(
          {
            sessionId: sportSession.id,
            gameId: sportSession.gameId,
            date: clock.dateKey,
            sentEnrollmentIds: FieldValue.arrayUnion(...newlySent),
            updatedAt: new Date(),
          },
          { merge: true }
        );
      }
    }
  }

  return summary;
}

