import type { Db } from "./db";
import { SkippedNotifier, type Notifier } from "./notify";
import { QUIET_MINUTES, quietTime } from "./quietPeriod";

/**
 * Safety rule: an owner is never emailed the moment somebody reports their home. The notice is handed to the mail
 * service straight away but held there for a random 30 to 50 minutes, so its arrival cannot be matched to the minute
 * a visitor reported them. It says nothing about a report, who made it or why.
 */
export const NOTICE_DELAY_MINUTES = QUIET_MINUTES;

const SCHEDULED = "TAKEDOWN_NOTICE";
const CANCELLED = "TAKEDOWN_NOTICE_CANCELLED";
/** One notice per home in this period, so several reports, or a hold followed by a decision, send one email. */
const REPEAT_AFTER_MS = 7 * 86_400_000;

export const noticeTime = quietTime;

/** The report's own quiet-period end when it is still ahead, so email and dashboard agree; otherwise a fresh delay. */
function sendTime(now: Date, quietEnd?: Date): Date {
  return quietEnd && quietEnd.getTime() > now.getTime() + 60_000 ? quietEnd : noticeTime(now);
}

function logFailure(msg: string, e: unknown) {
  console.error(JSON.stringify({ level: "error", msg, name: e instanceof Error ? e.name : "unknown", status: (e as { status?: unknown })?.status }));
}

/**
 * Arranges the "your home is not visible" email, if this home is on hold and its owner has not had one lately.
 * Never throws: the hold itself is already saved.
 */
export async function scheduleTakedownNotice(db: Db, notifier: Notifier, targetType: string, targetId: string, now = new Date(), quietEnd?: Date): Promise<boolean> {
  if (targetType !== "LISTING" || notifier instanceof SkippedNotifier) return false;
  try {
    const home = await db.listing.findUnique({ where: { id: targetId }, select: { status: true, flagged: true, owner: { select: { email: true, status: true } } } });
    if (!home || !home.flagged || home.status !== "PAUSED" || home.owner.status !== "ACTIVE") return false;

    const last = await db.auditLog.findFirst({
      where: { targetType: "LISTING", targetId, action: { in: [SCHEDULED, CANCELLED] } },
      orderBy: { createdAt: "desc" },
      select: { action: true, createdAt: true },
    });
    if (last?.action === SCHEDULED && now.getTime() - last.createdAt.getTime() < REPEAT_AFTER_MS) return false;

    const site = process.env.NEXT_PUBLIC_SITE_URL ?? "";
    const text = [
      "A listing of yours is not being shown on Gharmatch at present, while it is looked into under our Terms of Use.",
      "This is not by itself a finding against you. Your dashboard shows where matters stand, and you may appeal from there should you believe this to be a mistake.",
      `Open your dashboard: ${site}/dashboard`,
    ].join("\n");
    const id = await notifier.send(home.owner.email, "Your listing is not visible at present", text, sendTime(now, quietEnd));
    await db.auditLog.create({ data: { actorId: "system", action: SCHEDULED, targetType: "LISTING", targetId, detail: id || null, createdAt: now } });
    return true;
  } catch (e) {
    logFailure("takedown notice failed", e);
    return false;
  }
}

/**
 * Calls off a notice that has not gone out yet, for when the report is dismissed or the appeal succeeds within the
 * delay. Never throws. If the notice has already been delivered there is nothing to do.
 */
export async function cancelTakedownNotice(db: Db, notifier: Notifier, targetType: string, targetId: string, now = new Date()): Promise<void> {
  if (targetType !== "LISTING" || !notifier.cancel) return;
  try {
    const last = await db.auditLog.findFirst({
      where: { targetType: "LISTING", targetId, action: { in: [SCHEDULED, CANCELLED] } },
      orderBy: { createdAt: "desc" },
      select: { action: true, createdAt: true, detail: true },
    });
    if (last?.action !== SCHEDULED || !last.detail) return;
    if (now.getTime() - last.createdAt.getTime() > NOTICE_DELAY_MINUTES.max * 60_000) return;
    await notifier.cancel(last.detail);
    await db.auditLog.create({ data: { actorId: "system", action: CANCELLED, targetType: "LISTING", targetId, createdAt: now } });
  } catch (e) {
    logFailure("takedown notice could not be called off", e);
  }
}
