import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { appealSchema } from "@/lib/schemas";
import { checkText } from "@/lib/textGuard";
import { requireActiveUser, requireAdminUser, type Actor } from "./actor";
import type { Db } from "./db";
import { AppError, isUniqueViolation } from "./errors";
import { guardFlag } from "./listings";
import { safeSend, type Notifier } from "./notify";
import { QUIET_MINUTES, isQuiet, quietEndsAt } from "./quietPeriod";
import { cancelTakedownNotice, scheduleTakedownNotice } from "./takedownNotice";
import { cancelOpenVisits, visitsInvolving } from "./visits";

async function audit(db: Prisma.TransactionClient, actorId: string, action: string, targetType: string, targetId: string, detail?: string) {
  await db.auditLog.create({ data: { actorId, action, targetType, targetId, detail } });
}

async function reporterEmail(db: Db, reporterId: string): Promise<string | null> {
  const u = await db.user.findUnique({ where: { id: reporterId }, select: { email: true, status: true } });
  return u && u.status === "ACTIVE" && !u.email.endsWith("@deleted.invalid") ? u.email : null;
}

async function applyRestriction(db: Prisma.TransactionClient, type: string, id: string) {
  if (type === "LISTING") await db.listing.updateMany({ where: { id }, data: { status: "PAUSED", flagged: true } });
  if (type === "REQUIREMENT") await db.requirement.updateMany({ where: { id }, data: { status: "PAUSED", flagged: true } });
  if (type === "USER") {
    await db.user.updateMany({ where: { id }, data: { status: "BANNED" } });
    await cancelOpenVisits(db, visitsInvolving(id));
  }
}

async function releaseRestriction(db: Prisma.TransactionClient, type: string, id: string) {
  if (type === "LISTING") await db.listing.updateMany({ where: { id }, data: { flagged: false } });
  if (type === "REQUIREMENT") await db.requirement.updateMany({ where: { id }, data: { flagged: false } });
  if (type === "USER") await db.user.updateMany({ where: { id, status: "BANNED" }, data: { status: "ACTIVE" } });
}

/** True when something other than this report still calls for the hold: another report, the wording or the pin. */
async function heldForAnotherReason(db: Prisma.TransactionClient, reportId: string, type: string, id: string): Promise<boolean> {
  // Only an upheld report keeps an account banned. An open one never banned it.
  const status = type === "USER" ? (["ACTIONED"] as const) : (["OPEN", "UNDER_REVIEW", "ACTIONED"] as const);
  if ((await db.report.count({ where: { id: { not: reportId }, targetType: type as "LISTING" | "REQUIREMENT" | "USER", targetId: id, status: { in: [...status] } } })) > 0) return true;
  if (type === "LISTING") {
    const l = await db.listing.findUnique({ where: { id }, select: { title: true, description: true, quietHours: true, addressLine: true, occupancyNote: true, screeningQuestions: true, locationStatus: true } });
    return Boolean(l) && (l!.locationStatus === "FAR_FROM_AREA" || guardFlag({ ...l!, addressLine: l!.addressLine ?? "" }));
  }
  if (type === "REQUIREMENT") {
    const r = await db.requirement.findUnique({ where: { id }, select: { intro: true } });
    return Boolean(r) && checkText(r!.intro).verdict === "flag";
  }
  return false;
}

export async function startReview(db: Db, actor: Actor | null, reportId: string, admins?: string[]) {
  const admin = await requireAdminUser(db, actor, admins);
  const res = await db.report.updateMany({ where: { id: reportId, status: "OPEN" }, data: { status: "UNDER_REVIEW" } });
  if (res.count === 0) throw new AppError("CONFLICT", "That report is not waiting for review.");
  await audit(db, admin.id, "REPORT_REVIEW_STARTED", "REPORT", reportId);
  // No email here. The reporter already has a receipt and hears again when the report is decided, which saves quota.
}

const resolveSchema = z.object({ outcome: z.enum(["ACTION", "DISMISS"]), note: z.string().trim().min(3).max(500) });

/**
 * Closes a report with a recorded reason. ACTION restricts the reported item or account. DISMISS closes the report
 * without restricting anything further. Either way the reporter is told the outcome, without details.
 * A report is not treated as proven until an admin decides.
 */
export async function resolveReport(db: Db, notifier: Notifier, actor: Actor | null, reportId: string, raw: unknown, admins?: string[]) {
  const admin = await requireAdminUser(db, actor, admins);
  const input = resolveSchema.parse(raw);
  const report = await db.report.findUnique({ where: { id: reportId }, select: { id: true, status: true, targetType: true, targetId: true, reporterId: true, createdAt: true } });
  if (!report) throw new AppError("NOT_FOUND", "Report not found.");
  if (report.status === "ACTIONED" || report.status === "DISMISSED") throw new AppError("CONFLICT", "That report is already closed.");

  // One transaction: if the restriction cannot be applied, the report stays open and can be decided again.
  await db.$transaction(async (tx) => {
    // Close it only if it is still open, so a double click or two admins at once cannot decide it, or email, twice.
    const closed = await tx.report.updateMany({
      where: { id: reportId, status: { in: ["OPEN", "UNDER_REVIEW"] } },
      data: { status: input.outcome === "ACTION" ? "ACTIONED" : "DISMISSED", resolutionNote: input.note, resolvedAt: new Date() },
    });
    if (closed.count === 0) throw new AppError("CONFLICT", "That report is already closed.");
    if (input.outcome === "ACTION") await applyRestriction(tx, report.targetType, report.targetId);
    await audit(tx, admin.id, input.outcome === "ACTION" ? "REPORT_ACTIONED" : "REPORT_DISMISSED", "REPORT", reportId, input.note);
  }, { maxWait: 10_000, timeout: 15_000 });

  if (input.outcome === "ACTION") await scheduleTakedownNotice(db, notifier, report.targetType, report.targetId, new Date(), quietEndsAt(report.id, report.createdAt));
  else if (!(await heldForAnotherReason(db, report.id, report.targetType, report.targetId))) await cancelTakedownNotice(db, notifier, report.targetType, report.targetId);

  const to = await reporterEmail(db, report.reporterId);
  if (to) {
    const body =
      input.outcome === "ACTION"
        ? "We have reviewed your report with care and have taken action upon it. We are grateful to you for bringing the matter to our notice."
        : "We have reviewed your report with care, but found insufficient grounds upon which to act. Should you still feel unsafe, we would ask that you report the matter again with further detail and, in an emergency, call 112 at once.";
    await safeSend(notifier, to, "A decision on your report", body);
  }
}

const LIVE_REPORT = ["OPEN", "UNDER_REVIEW", "ACTIONED"] as const;

/** Reports, still open or upheld, about this person or the homes and searches they own. */
async function aboutYou(db: Db, userId: string): Promise<Prisma.ReportWhereInput> {
  const [listings, requirements] = await Promise.all([
    db.listing.findMany({ where: { ownerId: userId }, select: { id: true }, take: 50 }),
    db.requirement.findMany({ where: { tenantId: userId }, select: { id: true }, take: 50 }),
  ]);
  return {
    status: { in: [...LIVE_REPORT] },
    OR: [
      { targetType: "USER", targetId: userId },
      { targetType: "LISTING", targetId: { in: listings.map((l) => l.id) } },
      { targetType: "REQUIREMENT", targetId: { in: requirements.map((r) => r.id) } },
    ],
  };
}

/**
 * Reports about things you own or are, with the reporter and details removed. Used to offer an appeal.
 * A report stays out of this list for its quiet period (see quietPeriod.ts), so the dashboard cannot tip anyone off.
 */
export async function listAppealable(db: Db, actor: Actor | null, now = new Date()) {
  const user = await requireActiveUser(db, actor);
  const rows = await db.report.findMany({
    where: await aboutYou(db, user.id),
    orderBy: { createdAt: "desc" },
    take: 20,
    select: { id: true, category: true, status: true, createdAt: true, targetType: true, appeals: { where: { appellantId: user.id }, select: { id: true, status: true } } },
  });
  return rows
    .filter((r) => !isQuiet(r, now))
    .slice(0, 10)
    .map((r) => ({ id: r.id, category: r.category, status: r.status, createdAt: r.createdAt, targetType: r.targetType, appeal: r.appeals[0] ?? null }));
}

export type ShownState = { status: string; flagged: boolean };

/**
 * For each of your homes or searches put on hold by a report that is still in its quiet period, how it looked just
 * before that report, which is what your dashboard shows until the quiet period ends. A hold you could already see
 * (from an earlier report, or for its wording or map pin) is never hidden, since hiding it would itself be a sign.
 */
export async function quietHolds(db: Db, actor: Actor | null, now = new Date()): Promise<Map<string, ShownState>> {
  const user = await requireActiveUser(db, actor);
  const shown = new Map<string, ShownState>();
  const since = new Date(now.getTime() - QUIET_MINUTES.max * 60_000);
  const fresh = await db.report.findMany({
    where: { AND: [await aboutYou(db, user.id), { createdAt: { gte: since }, targetType: { in: ["LISTING", "REQUIREMENT"] } }] },
    orderBy: { createdAt: "asc" },
    select: { id: true, createdAt: true, targetType: true, targetId: true, snapshot: true },
  });
  const seen = new Set<string>();
  for (const r of fresh) {
    if (seen.has(r.targetId)) continue;
    seen.add(r.targetId);
    // The first report in the window decides. If it is already visible, the hold already is too.
    if (!isQuiet(r, now)) continue;
    const older = await db.report.count({ where: { targetType: r.targetType, targetId: r.targetId, status: { in: [...LIVE_REPORT] }, createdAt: { lt: r.createdAt } } });
    if (older > 0) continue;
    const before = beforeReport(r.snapshot, r.targetType);
    if (before && !before.flagged) shown.set(r.targetId, before);
  }
  return shown;
}

function beforeReport(snapshot: string | null, type: string): ShownState | null {
  if (!snapshot) return null;
  try {
    const s = JSON.parse(snapshot) as { listing?: { status?: string; flagged?: boolean } | null; requirement?: { status?: string; flagged?: boolean } | null };
    const item = type === "LISTING" ? s.listing : s.requirement;
    return item?.status ? { status: item.status, flagged: Boolean(item.flagged) } : null;
  } catch {
    return null;
  }
}

export async function fileAppeal(db: Db, actor: Actor | null, raw: unknown) {
  const user = await requireActiveUser(db, actor);
  const input = appealSchema.parse(raw);
  const allowed = (await listAppealable(db, actor)).some((r) => r.id === input.reportId);
  if (!allowed) throw new AppError("NOT_FOUND", "Report not found.");
  try {
    await db.appeal.create({ data: { reportId: input.reportId, appellantId: user.id, message: input.message } });
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError("CONFLICT", "You have already appealed this.");
    throw e;
  }
}

const decideSchema = z.object({ outcome: z.enum(["UPHELD", "REJECTED"]), note: z.string().trim().min(3).max(500) });

/** UPHELD means the appeal succeeded: the hold is released and the report is closed as dismissed. */
export async function decideAppeal(db: Db, notifier: Notifier, actor: Actor | null, appealId: string, raw: unknown, admins?: string[]) {
  const admin = await requireAdminUser(db, actor, admins);
  const input = decideSchema.parse(raw);
  const appeal = await db.appeal.findUnique({
    where: { id: appealId },
    select: { id: true, status: true, appellantId: true, report: { select: { id: true, targetType: true, targetId: true } } },
  });
  if (!appeal) throw new AppError("NOT_FOUND", "Appeal not found.");
  if (appeal.status !== "OPEN") throw new AppError("CONFLICT", "That appeal is already decided.");

  // One transaction, so an appeal is never marked decided while its hold and report were left as they were.
  const stillHeld = await db.$transaction(async (tx) => {
    // Decide it only if it is still open, so it cannot be decided, or emailed, twice.
    const decided = await tx.appeal.updateMany({ where: { id: appealId, status: "OPEN" }, data: { status: input.outcome, decisionNote: input.note, decidedAt: new Date() } });
    if (decided.count === 0) throw new AppError("CONFLICT", "That appeal is already decided.");
    let held = false;
    if (input.outcome === "UPHELD") {
      held = await heldForAnotherReason(tx, appeal.report.id, appeal.report.targetType, appeal.report.targetId);
      if (!held) await releaseRestriction(tx, appeal.report.targetType, appeal.report.targetId);
      await tx.report.update({ where: { id: appeal.report.id }, data: { status: "DISMISSED", resolutionNote: `Appeal upheld: ${input.note}`, resolvedAt: new Date() } });
    }
    await audit(tx, admin.id, input.outcome === "UPHELD" ? "APPEAL_UPHELD" : "APPEAL_REJECTED", "APPEAL", appealId, input.note);
    return held;
  }, { maxWait: 10_000, timeout: 15_000 });

  if (input.outcome === "UPHELD" && !stillHeld) await cancelTakedownNotice(db, notifier, appeal.report.targetType, appeal.report.targetId);

  const u = await db.user.findUnique({ where: { id: appeal.appellantId }, select: { email: true, status: true } });
  if (u && u.status !== "DELETED") {
    await safeSend(
      notifier,
      u.email,
      "A decision on your appeal",
      stillHeld ? "Your appeal has been accepted. A hold nonetheless remains upon your listing for a separate reason, which still awaits review." : input.outcome === "UPHELD" ? "Your appeal has been accepted and the restriction lifted. You may resume your listing from your dashboard at your convenience." : "Your appeal has been reviewed with care, and the restriction shall remain. Should you wish the matter to be considered afresh, you may write to our grievance officer.",
    );
  }
}
