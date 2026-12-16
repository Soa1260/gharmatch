import { isBlockedEitherWay } from "./actor";
import type { Db } from "./db";
import { takeFromDailyBudget } from "./mailBudget";
import { SkippedNotifier, safeSend, type Notifier } from "./notify";
import type { RateLimiter } from "./rateLimit";

/**
 * One busy home must not fill a person's inbox, and these emails share a daily allowance (see mailBudget) so they
 * cannot crowd out safety emails. A skipped email loses nothing: the dashboard always has the full list.
 */
export const INTEREST_ALERT_LIMITS = {
  newPerPerson: { max: 1, windowSeconds: 3 * 3600 },
  answerPerPerson: { max: 10, windowSeconds: 86_400 },
} as const;

/** NEW: a request or invitation has arrived. ANSWER: one has been accepted. A decline is not emailed. */
export type InterestAlertKind = "NEW" | "ANSWER";

function message(kind: InterestAlertKind, fromTenant: boolean) {
  if (kind === "NEW") {
    return {
      subject: fromTenant ? "Gharmatch: a new request for your home" : "Gharmatch: a landlord has invited you",
      lines: [
        fromTenant ? "Someone has sent interest in a home you posted on Gharmatch." : "A landlord on Gharmatch has invited you to look at a home.",
        "Open your dashboard to accept or decline.",
        "To keep your inbox quiet, we may not email you about others that arrive soon after this one.",
      ],
    };
  }
  const what = fromTenant ? "request" : "invitation";
  return {
    subject: `Gharmatch: your ${what} was accepted`,
    lines: [`Your ${what} was accepted.`, "Open your dashboard to see the contact details."],
  };
}

async function deliver(db: Db, limiter: RateLimiter, notifier: Notifier, interestId: string, kind: InterestAlertKind) {
  const interest = await db.interest.findUnique({
    where: { id: interestId },
    select: { origin: true, status: true, listing: { select: { ownerId: true } }, requirement: { select: { tenantId: true } } },
  });
  if (!interest) return false;
  // Something withdrawn or already answered by the time we get here needs no email.
  const expected = kind === "NEW" ? ["PENDING"] : ["ACCEPTED"];
  if (!expected.includes(interest.status)) return false;

  const fromTenant = interest.origin === "TENANT";
  const { ownerId } = interest.listing;
  const { tenantId } = interest.requirement;
  const [startedBy, sentTo] = fromTenant ? [tenantId, ownerId] : [ownerId, tenantId];
  const recipientId = kind === "NEW" ? sentTo : startedBy;
  if (await isBlockedEitherWay(db, ownerId, tenantId)) return false;
  const recipient = await db.user.findUnique({ where: { id: recipientId }, select: { email: true, status: true } });
  if (!recipient?.email || recipient.status !== "ACTIVE") return false;

  // The person's own limit comes first, so an email held back for them does not use up the shared budget.
  const own = kind === "NEW" ? INTEREST_ALERT_LIMITS.newPerPerson : INTEREST_ALERT_LIMITS.answerPerPerson;
  if ((await limiter.hit(`alert-${kind.toLowerCase()}:${recipientId}`, own.windowSeconds)) > own.max) return false;
  if (!(await takeFromDailyBudget(limiter))) return false;

  const { subject, lines } = message(kind, fromTenant);
  const text = [
    ...lines,
    `${process.env.NEXT_PUBLIC_SITE_URL ?? ""}/dashboard`,
    "Never pay a deposit or advance before the home has been seen in person.",
    "This is a service email about your Gharmatch account. It leaves out names, contact details and messages.",
  ].join("\n");
  return safeSend(notifier, recipient.email, subject, text);
}

/**
 * Emails the person who now needs to look at their dashboard. The email carries no names, contact details,
 * addresses or anyone's words, so nothing private sits in an inbox or on a lock screen. It never throws:
 * the request or answer is already saved, and a failed email must not look like a failed action.
 */
export async function sendInterestAlert(db: Db, limiter: RateLimiter, notifier: Notifier, interestId: string, kind: InterestAlertKind): Promise<boolean> {
  if (notifier instanceof SkippedNotifier) return false;
  try {
    return await deliver(db, limiter, notifier, interestId, kind);
  } catch {
    console.error(JSON.stringify({ level: "error", msg: "interest alert failed" }));
    return false;
  }
}
