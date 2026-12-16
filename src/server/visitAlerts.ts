import { after } from "next/server";
import type { Prisma } from "@/generated/prisma/client";
import type { Actor } from "./actor";
import type { Db } from "./db";
import { takeFromDailyBudget } from "./mailBudget";
import { SkippedNotifier, getNotifier, safeSend, type Notifier } from "./notify";
import { QUIET_MINUTES, quietTime } from "./quietPeriod";
import { PostgresRateLimiter, type RateLimiter } from "./rateLimit";
import { visitsInvolving } from "./visits";

const PER_PERSON_PER_DAY = 5;

/** Confirmed visits still to come that match. Read this before doing anything that might cancel them. */
export async function confirmedVisits(db: Db, which: Prisma.VisitWhereInput): Promise<string[]> {
  const rows = await db.visit.findMany({
    where: { AND: [which, { status: "CONFIRMED", scheduledAt: { gt: new Date() } }] },
    select: { id: true },
    take: 100,
  });
  return rows.map((r) => r.id);
}

/** True when the person acting has, in the last 50 minutes, reported this person or one of their homes or searches. */
async function reportedRecently(db: Db, actorId: string, personId: string, now: Date): Promise<boolean> {
  const [listings, requirements] = await Promise.all([
    db.listing.findMany({ where: { ownerId: personId }, select: { id: true }, take: 50 }),
    db.requirement.findMany({ where: { tenantId: personId }, select: { id: true }, take: 50 }),
  ]);
  const n = await db.report.count({
    where: {
      reporterId: actorId,
      createdAt: { gte: new Date(now.getTime() - QUIET_MINUTES.max * 60_000) },
      OR: [
        { targetType: "USER", targetId: personId },
        { targetType: "LISTING", targetId: { in: listings.map((l) => l.id) } },
        { targetType: "REQUIREMENT", targetId: { in: requirements.map((r) => r.id) } },
      ],
    },
  });
  return n > 0;
}

/**
 * Of the visits read beforehand, emails about the ones that are cancelled now, so nobody travels to them. It goes to
 * the other person: not to whoever cancelled, and not to an account that is banned or deleted. No names, no address
 * and no reason. Never throws. Returns how many were sent.
 *
 * Safety rule: when the cancellation comes from a block (`blocked`), or from someone who has just reported the person
 * being told, the email is held for 30 to 50 minutes, like the owner notice, so it cannot point to the report. If the
 * visit is due before then, it goes at once: telling someone not to come matters more.
 */
export async function sendVisitCancelledAlerts(db: Db, limiter: RateLimiter, notifier: Notifier, visitIds: string[], actorId: string, blocked = false, now = new Date()): Promise<number> {
  if (visitIds.length === 0 || notifier instanceof SkippedNotifier) return 0;
  let sent = 0;
  try {
    const visits = await db.visit.findMany({
      where: { id: { in: visitIds }, status: "CANCELLED", scheduledAt: { gt: new Date() } },
      orderBy: { scheduledAt: "asc" },
      select: {
        scheduledAt: true,
        tenant: { select: { id: true, email: true, status: true } },
        listing: { select: { owner: { select: { id: true, email: true, status: true } } } },
      },
    });
    for (const v of visits) {
      const when = v.scheduledAt.toLocaleString("en-IN", { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
      for (const person of [v.tenant, v.listing.owner]) {
        if (person.id === actorId || person.status !== "ACTIVE") continue;
        if ((await limiter.hit(`alert-visit:${person.id}`, 86_400)) > PER_PERSON_PER_DAY) continue;
        if (!(await takeFromDailyBudget(limiter))) return sent;
        let sendAt: Date | undefined;
        if (blocked || (await reportedRecently(db, actorId, person.id, now))) {
          const later = quietTime(now);
          if (v.scheduledAt.getTime() > later.getTime()) sendAt = later;
        }
        const text = [
          "A visit that had been confirmed on Gharmatch has been cancelled. Please do not travel for it.",
          `Was due: ${when}`,
          `Open your dashboard: ${process.env.NEXT_PUBLIC_SITE_URL ?? ""}/dashboard`,
        ].join("\n");
        if (await safeSend(notifier, person.email, "A visit has been cancelled", text, sendAt)) sent += 1;
      }
    }
  } catch {
    console.error(JSON.stringify({ level: "error", msg: "visit cancellation alerts failed" }));
  }
  return sent;
}

/**
 * Runs something that may cancel visits and, once the response has gone, emails about any confirmed visit it did
 * cancel. `which` defaults to the visits of the person acting. `blocked` marks a block, whose emails are held back.
 * An error from `run` is passed on unchanged.
 */
export async function alertCancelledVisitsAfter<T>(db: Db, actor: Actor | null, run: () => Promise<T>, which?: Prisma.VisitWhereInput, blocked = false): Promise<T> {
  const before = actor ? await confirmedVisits(db, which ?? visitsInvolving(actor.id)).catch(() => []) : [];
  try {
    return await run();
  } finally {
    if (actor && before.length > 0) after(() => sendVisitCancelledAlerts(db, new PostgresRateLimiter(db), getNotifier(), before, actor.id, blocked));
  }
}
