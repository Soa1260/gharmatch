import { label, pick } from "@/lib/labels";
import { adminEmails } from "@/lib/env";
import type { Db } from "./db";
import { SkippedNotifier, safeSend, type Notifier } from "./notify";

export interface FiledReport {
  id: string;
  category: string;
  severity: string;
  targetType: string;
}

/** Who hears about a new report. ALERT_EMAILS (for example an address that rings a phone) wins over the admin list. */
export function alertRecipients(): string[] {
  const own = (process.env.ALERT_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return own.length > 0 ? own : adminEmails();
}

/** False when a new report would reach nobody, so the admin page can say so. */
export function alertsAreOn(notifier: Notifier, recipients: string[] = alertRecipients()): boolean {
  return !(notifier instanceof SkippedNotifier) && recipients.length > 0;
}

/** The time limit to show with a report. These follow section 9 of the Terms. */
export function timeLimit(category: string, severity: string): string {
  if (category === "IMPERSONATION_PRIVATE_IMAGE") return "It must be removed or disabled within 2 hours of its receipt.";
  if (severity !== "MEDIUM") return "Kindly attend to it at once. It must be acknowledged within 24 hours and, should it concern unlawful content, resolved within 36 hours.";
  return "It must be acknowledged within 24 hours and resolved within 7 days, or within 36 hours should it concern unlawful content.";
}

/** Tells the team that somebody has appealed. Like the report alert, it carries a reference only, none of their words. */
export async function sendAppealAlert(notifier: Notifier, reportId: string, recipients: string[] = alertRecipients()): Promise<number> {
  if (recipients.length === 0) console.error(JSON.stringify({ level: "error", msg: "new appeal, but nobody is set to be alerted" }));
  const text = [
    "An appeal has been received, and it awaits your review.",
    `Reference: ${reportId}`,
    `Review the appeal: ${process.env.NEXT_PUBLIC_SITE_URL ?? ""}/admin/reports`,
  ].join("\n");
  let alerted = 0;
  for (const to of recipients) if (await safeSend(notifier, to, "An appeal awaits your review", text)) alerted += 1;
  return alerted;
}

/**
 * Tells the team about a new report, then confirms to the reporter that it arrived. The team's email carries the
 * category and a reference only: no names, no addresses and none of the reporter's words. A failed email never
 * undoes the report, which is already saved and, where it applies, already paused.
 */
export async function sendReportAlerts(db: Db, notifier: Notifier, report: FiledReport, reporterId: string, recipients: string[] = alertRecipients()) {
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? "";
  const kind = pick(label.reportCategory, report.category);
  const urgent = report.severity !== "MEDIUM";

  if (recipients.length === 0) console.error(JSON.stringify({ level: "error", msg: "new report, but nobody is set to be alerted" }));
  const subject = `${urgent ? "Urgent: " : ""}A report awaits your review`;
  const text = [
    `A report of ${report.severity.toLowerCase()} concern has been received regarding a ${report.targetType === "REQUIREMENT" ? "search" : report.targetType.toLowerCase()}, and it awaits your review.`,
    `Category: ${kind}`,
    `Reference: ${report.id}`,
    timeLimit(report.category, report.severity),
    `Review the report: ${site}/admin/reports`,
  ].join("\n");
  let teamAlerted = 0;
  for (const to of recipients) if (await safeSend(notifier, to, subject, text)) teamAlerted += 1;

  const reporter = await db.user.findUnique({ where: { id: reporterId }, select: { email: true } });
  const grievance = process.env.NEXT_PUBLIC_GRIEVANCE_EMAIL?.trim();
  const acknowledged = reporter?.email
    ? await safeSend(
        notifier,
        reporter.email,
        "Your report has been received",
        [
          "Thank you for bringing this matter to our attention. Your report has safely reached us, and a member of our team shall review it with due care.",
          `Reference: ${report.id}`,
          "Should you be in any danger, we urge you to call 112 at once. Gharmatch is neither an emergency service nor the police.",
          ...(grievance ? [`Should you wish to add anything further, kindly write to ${grievance}, quoting the reference above.`] : []),
        ].join("\n"),
      )
    : false;

  return { teamAlerted, acknowledged };
}
