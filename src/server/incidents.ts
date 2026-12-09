import { z } from "zod";
import { appealSchema } from "@/lib/schemas";
import { checkText } from "@/lib/textGuard";
import { requireActiveUser, requireAdminUser, type Actor } from "./actor";
import type { Db } from "./db";
import { AppError, isUniqueViolation } from "./errors";
import { guardFlag } from "./listings";
import { safeSend, type Notifier } from "./notify";
import { cancelOpenVisits, visitsInvolving } from "./visits";

async function audit(db: Db, actorId: string, action: string, targetType: string, targetId: string, detail?: string) {
  await db.auditLog.create({ data: { actorId, action, targetType, targetId, detail } });
}

async function reporterEmail(db: Db, reporterId: string): Promise<string | null> {
  const u = await db.user.findUnique({ where: { id: reporterId }, select: { email: true, status: true } });
  return u && u.status === "ACTIVE" && !u.email.endsWith("@deleted.invalid") ? u.email : null;
}

async function applyRestriction(db: Db, type: string, id: string) {
  if (type === "LISTING") await db.listing.updateMany({ where: { id }, data: { status: "PAUSED", flagged: true } });
  if (type === "REQUIREMENT") await db.requirement.updateMany({ where: { id }, data: { status: "PAUSED", flagged: true } });
  if (type === "USER") {
    await db.user.updateMany({ where: { id }, data: { status: "BANNED" } });
    await cancelOpenVisits(db, visitsInvolving(id));
  }
}

async function releaseRestriction(db: Db, type: string, id: string) {
  if (type === "LISTING") await db.listing.updateMany({ where: { id }, data: { flagged: false } });
  if (type === "REQUIREMENT") await db.requirement.updateMany({ where: { id }, data: { flagged: false } });
  if (type === "USER") await db.user.updateMany({ where: { id, status: "BANNED" }, data: { status: "ACTIVE" } });
}

/** True when something other than this report still calls for the hold: another report, the wording or the pin. */
async function heldForAnotherReason(db: Db, reportId: string, type: string, id: string): Promise<boolean> {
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
  const report = await db.report.findUnique({ where: { id: reportId }, select: { id: true, status: true, targetType: true, targetId: true, reporterId: true } });
  if (!report) throw new AppError("NOT_FOUND", "Report not found.");
  if (report.status === "ACTIONED" || report.status === "DISMISSED") throw new AppError("CONFLICT", "That report is already closed.");

  // Close it only if it is still open, so a double click or two admins at once cannot decide it, or email, twice.
  const closed = await db.report.updateMany({
    where: { id: reportId, status: { in: ["OPEN", "UNDER_REVIEW"] } },
    data: { status: input.outcome === "ACTION" ? "ACTIONED" : "DISMISSED", resolutionNote: input.note, resolvedAt: new Date() },
  });
  if (closed.count === 0) throw new AppError("CONFLICT", "That report is already closed.");
  if (input.outcome === "ACTION") await applyRestriction(db, report.targetType, report.targetId);
  await audit(db, admin.id, input.outcome === "ACTION" ? "REPORT_ACTIONED" : "REPORT_DISMISSED", "REPORT", reportId, input.note);

  const to = await reporterEmail(db, report.reporterId);
  if (to) {
    const body =
      input.outcome === "ACTION"
        ? "We have reviewed your report with care and have taken action upon it. We are grateful to you for bringing the matter to our notice."
        : "We have reviewed your report with care, but found insufficient grounds upon which to act. Should you still feel unsafe, we would ask that you report the matter again with further detail and, in an emergency, call 112 at once.";
    await safeSend(notifier, to, "A decision on your report", body);
  }
}

/** Reports about things you own or are, with the reporter and details removed. Used to offer an appeal. */
export async function listAppealable(db: Db, actor: Actor | null) {
  const user = await requireActiveUser(db, actor);
  const [listings, requirements] = await Promise.all([
    db.listing.findMany({ where: { ownerId: user.id }, select: { id: true }, take: 50 }),
    db.requirement.findMany({ where: { tenantId: user.id }, select: { id: true }, take: 50 }),
  ]);
  const rows = await db.report.findMany({
    where: {
      status: { in: ["OPEN", "UNDER_REVIEW", "ACTIONED"] },
      OR: [
        { targetType: "USER", targetId: user.id },
        { targetType: "LISTING", targetId: { in: listings.map((l) => l.id) } },
        { targetType: "REQUIREMENT", targetId: { in: requirements.map((r) => r.id) } },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: 10,
    select: { id: true, category: true, status: true, createdAt: true, targetType: true, appeals: { where: { appellantId: user.id }, select: { id: true, status: true } } },
  });
  return rows.map((r) => ({ id: r.id, category: r.category, status: r.status, createdAt: r.createdAt, targetType: r.targetType, appeal: r.appeals[0] ?? null }));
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

  // Decide it only if it is still open, so it cannot be decided, or emailed, twice.
  const decided = await db.appeal.updateMany({ where: { id: appealId, status: "OPEN" }, data: { status: input.outcome, decisionNote: input.note, decidedAt: new Date() } });
  if (decided.count === 0) throw new AppError("CONFLICT", "That appeal is already decided.");
  let stillHeld = false;
  if (input.outcome === "UPHELD") {
    stillHeld = await heldForAnotherReason(db, appeal.report.id, appeal.report.targetType, appeal.report.targetId);
    if (!stillHeld) await releaseRestriction(db, appeal.report.targetType, appeal.report.targetId);
    await db.report.update({ where: { id: appeal.report.id }, data: { status: "DISMISSED", resolutionNote: `Appeal upheld: ${input.note}`, resolvedAt: new Date() } });
  }
  await audit(db, admin.id, input.outcome === "UPHELD" ? "APPEAL_UPHELD" : "APPEAL_REJECTED", "APPEAL", appealId, input.note);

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
