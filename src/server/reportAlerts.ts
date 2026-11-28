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
  if (category === "IMPERSONATION_PRIVATE_IMAGE") return "Remove or disable within 2 hours of receipt.";
  if (severity !== "MEDIUM") return "Look now. If it complains of unlawful content, handle it within 36 hours. Acknowledge within 24 hours.";
  return "Acknowledge within 24 hours. Resolve within 7 days, or within 36 hours if it complains of unlawful content.";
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
  const subject = `${urgent ? "URGENT: " : ""}Gharmatch report: ${kind}`;
  const text = [
    `A new ${report.severity.toLowerCase()} report about a ${report.targetType === "REQUIREMENT" ? "search" : report.targetType.toLowerCase()} has arrived.`,
    `Type: ${kind}`,
    `Reference: ${report.id}`,
    timeLimit(report.category, report.severity),
    `Open it: ${site}/admin/reports`,
  ].join("\n");
  let teamAlerted = 0;
  for (const to of recipients) if (await safeSend(notifier, to, subject, text)) teamAlerted += 1;

  const reporter = await db.user.findUnique({ where: { id: reporterId }, select: { email: true } });
  const grievance = process.env.NEXT_PUBLIC_GRIEVANCE_EMAIL?.trim();
  const acknowledged = reporter?.email
    ? await safeSend(
        notifier,
        reporter.email,
        "We have received your report",
        [
          `Your report has arrived. Reference: ${report.id}.`,
          "A person will review it. If you are in danger, call 112 now. Gharmatch is not an emergency or police service.",
          ...(grievance ? [`To add something, write to ${grievance} and quote the reference.`] : []),
        ].join("\n"),
      )
    : false;

  return { teamAlerted, acknowledged };
}
