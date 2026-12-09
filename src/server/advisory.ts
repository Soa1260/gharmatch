import { ADVISORY_BATCH, ADVISORY_EVERY_DAYS, ADVISORY_POINTS } from "@/lib/advisory";
import type { Db } from "./db";
import { SkippedNotifier, trySend, type Notifier } from "./notify";

const DAY_MS = 86_400_000;
const SENT = "USER_ADVISORY_SENT";

/**
 * Emails the reminder to people who have not had it, or agreed to the Terms, in the last ADVISORY_EVERY_DAYS days.
 * Off unless ADVISORY_EMAILS=1, because it writes to every user. Only a message that was really sent is recorded,
 * so a failure is tried again the next day. The run stops early when the quota is used up or the key is refused.
 */
export async function sendDueAdvisories(db: Db, notifier: Notifier, now = new Date(), enabled = process.env.ADVISORY_EMAILS === "1") {
  if (!enabled || notifier instanceof SkippedNotifier) return 0;
  const since = new Date(now.getTime() - ADVISORY_EVERY_DAYS * DAY_MS);

  const recent = await db.auditLog.findMany({ where: { action: SENT, createdAt: { gt: since } }, select: { targetId: true }, take: 5000 });
  const due = await db.user.findMany({
    where: { status: "ACTIVE", onboarded: true, termsAcceptedAt: { lt: since }, id: { notIn: recent.map((r) => r.targetId) } },
    orderBy: { termsAcceptedAt: "asc" },
    take: ADVISORY_BATCH,
    select: { id: true, email: true },
  });

  const site = process.env.NEXT_PUBLIC_SITE_URL ?? "";
  const text = [
    "This is a reminder about the rules you agreed to on Gharmatch. It is a service notice, not marketing.",
    ...ADVISORY_POINTS.map((p) => `- ${p}`),
    `Terms of Use: ${site}/terms`,
    `Privacy Policy: ${site}/privacy`,
  ].join("\n");

  let sent = 0;
  for (const user of due) {
    const result = await trySend(notifier, user.email, "A reminder about the Gharmatch rules", text);
    // A used-up quota or a refused key fails every message, so stop there. Tomorrow's run tries again.
    if (result === "stop") break;
    if (result === "failed") continue;
    await db.auditLog.create({ data: { actorId: "system", action: SENT, targetType: "ADVISORY", targetId: user.id, createdAt: now } });
    sent += 1;
  }
  return sent;
}
