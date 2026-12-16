import { createHash, randomInt } from "node:crypto";

/**
 * Safety rule: for a random 30 to 50 minutes after a report, the person reported learns nothing of it from Gharmatch.
 * No email reaches them and their dashboard does not show the report or the hold, so nothing they see can be matched
 * to the minute a visitor reported them.
 */
export const QUIET_MINUTES = { min: 30, max: 50 };

/** A random moment 30 to 50 minutes after `now`. */
export function quietTime(now: Date): Date {
  return new Date(now.getTime() + randomInt(QUIET_MINUTES.min * 60, QUIET_MINUTES.max * 60 + 1) * 1000);
}

/**
 * When one report's quiet period ends: a moment 30 to 50 minutes after it was filed, fixed for that report, so the
 * dashboard and the email agree on it without storing anything. The report id is never shown to the person reported.
 */
export function quietEndsAt(reportId: string, createdAt: Date): Date {
  const n = createHash("sha256").update(`quiet:${reportId}`).digest().readUInt32BE(0);
  const span = (QUIET_MINUTES.max - QUIET_MINUTES.min) * 60 + 1;
  return new Date(createdAt.getTime() + (QUIET_MINUTES.min * 60 + (n % span)) * 1000);
}

export function isQuiet(report: { id: string; createdAt: Date }, now = new Date()): boolean {
  return quietEndsAt(report.id, report.createdAt).getTime() > now.getTime();
}
