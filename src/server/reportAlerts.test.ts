import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADVISORY_BATCH, ADVISORY_EVERY_DAYS } from "@/lib/advisory";
import { createTestDb, makeUser, validListing } from "@/test/testDb";
import { fileReport } from "./account";
import { sendDueAdvisories } from "./advisory";
import type { Db } from "./db";
import { createListing } from "./listings";
import { EmailError, SkippedNotifier, type Notifier } from "./notify";
import { PostgresRateLimiter } from "./rateLimit";
import { alertsAreOn, sendReportAlerts, timeLimit } from "./reportAlerts";

let db: Db;
let close: () => Promise<void>;
let limiter: PostgresRateLimiter;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  limiter = new PostgresRateLimiter(db);
});
afterAll(async () => close());

/** Records what would be emailed. `failFor` makes sending to one address throw. */
function mailbox(failFor?: string) {
  const sent: Array<{ to: string; subject: string; text: string }> = [];
  const notifier: Notifier = {
    async send(to, subject, text) {
      if (to === failFor) throw new Error("mail down");
      sent.push({ to, subject, text });
    },
  };
  return { sent, notifier };
}

const emailOf = async (id: string) => (await db.user.findUniqueOrThrow({ where: { id }, select: { email: true } })).email;

async function reportedHome(category: string, details?: string) {
  const landlord = await makeUser(db, { isLandlord: true, phone: "9876543210" });
  const home = await createListing(db, limiter, landlord, validListing);
  const reporter = await makeUser(db, { isTenant: true });
  const filed = await fileReport(db, limiter, reporter, { targetType: "LISTING", targetId: home.id, category, details });
  return { home, reporter, filed };
}

describe("a report of impersonation or a private image", () => {
  it("pauses the home at once, on a single report", async () => {
    const { home, filed } = await reportedHome("IMPERSONATION_PRIVATE_IMAGE");
    expect(filed).toMatchObject({ category: "IMPERSONATION_PRIVATE_IMAGE", severity: "CRITICAL", targetType: "LISTING" });
    expect(await db.listing.findUniqueOrThrow({ where: { id: home.id } })).toMatchObject({ status: "PAUSED", flagged: true });
    // The page uses this to drop the cached public copy straight away.
    expect(filed.held).toBe(true);
    expect((await reportedHome("OTHER")).filed.held).toBe(false);
  });

  it("emails the team as urgent with the 2-hour limit, and sends the reporter a receipt", async () => {
    const { reporter, filed } = await reportedHome("IMPERSONATION_PRIVATE_IMAGE", "My photo is on this listing, Sunrise Heights.");
    const mail = mailbox();
    const result = await sendReportAlerts(db, mail.notifier, filed, reporter.id, ["team@example.test"]);
    expect(result).toEqual({ teamAlerted: 1, acknowledged: true });

    const [team, receipt] = mail.sent;
    expect(team?.to).toBe("team@example.test");
    expect(team?.subject).toMatch(/^URGENT: /);
    expect(team?.text).toMatch(/within 2 hours/);
    expect(team?.text).toContain(filed.id);
    expect(receipt?.to).toBe(await emailOf(reporter.id));
    expect(receipt?.text).toContain(filed.id);
    expect(receipt?.text).toMatch(/call 112/);
  });

  it("keeps names, addresses and the reporter's words out of the emails", async () => {
    const { reporter, filed } = await reportedHome("IMPERSONATION_PRIVATE_IMAGE", "SECRET-DETAIL about Sunrise Heights");
    const mail = mailbox();
    await sendReportAlerts(db, mail.notifier, filed, reporter.id, ["team@example.test"]);
    const everything = mail.sent.map((m) => `${m.subject}\n${m.text}`).join("\n");
    expect(everything).not.toContain("SECRET-DETAIL");
    expect(everything).not.toContain("Sunrise");
    expect(everything).not.toContain(await emailOf(reporter.id));
  });
});

describe("report alerts", () => {
  it("also announce a lower-priority report, without calling it urgent", async () => {
    const { reporter, filed } = await reportedHome("OTHER");
    const mail = mailbox();
    await sendReportAlerts(db, mail.notifier, filed, reporter.id, ["team@example.test"]);
    expect(mail.sent[0]?.subject).not.toMatch(/URGENT/);
    expect(mail.sent[0]?.text).toMatch(/7 days/);
  });

  it("never throw when mail fails, and still send the receipt", async () => {
    const { reporter, filed } = await reportedHome("NEED_HELP");
    const mail = mailbox("team@example.test");
    await expect(sendReportAlerts(db, mail.notifier, filed, reporter.id, ["team@example.test"])).resolves.toEqual({ teamAlerted: 0, acknowledged: true });
    const none = mailbox();
    await expect(sendReportAlerts(db, none.notifier, filed, reporter.id, [])).resolves.toEqual({ teamAlerted: 0, acknowledged: true });
  });

  it("are reported as off when email or recipients are missing", () => {
    expect(alertsAreOn(new SkippedNotifier(), ["team@example.test"])).toBe(false);
    expect(alertsAreOn(mailbox().notifier, [])).toBe(false);
    expect(alertsAreOn(mailbox().notifier, ["team@example.test"])).toBe(true);
    expect(timeLimit("UNAUTHORIZED_ENTRY", "CRITICAL")).toMatch(/36 hours/);
  });
});

describe("the three-month reminder", () => {
  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
  const agreed = async (days: number, status: "ACTIVE" | "BANNED" = "ACTIVE") => {
    const user = await makeUser(db, { status });
    await db.user.update({ where: { id: user.id }, data: { onboarded: true, termsAcceptedAt: daysAgo(days) } });
    return emailOf(user.id);
  };

  it("sends nothing unless switched on and email works, and records nothing", async () => {
    await agreed(200);
    expect(await sendDueAdvisories(db, mailbox().notifier, new Date(), false)).toBe(0);
    expect(await sendDueAdvisories(db, new SkippedNotifier(), new Date(), true)).toBe(0);
    expect(await db.auditLog.count({ where: { action: "USER_ADVISORY_SENT" } })).toBe(0);
  });

  it("reaches people who are due, once per period, and tries a failed one again", async () => {
    await db.user.updateMany({ data: { termsAcceptedAt: new Date() } });
    const due = await agreed(ADVISORY_EVERY_DAYS + 1);
    const unlucky = await agreed(ADVISORY_EVERY_DAYS + 5);
    const fresh = await agreed(10);
    const banned = await agreed(200, "BANNED");

    const first = mailbox(unlucky);
    expect(await sendDueAdvisories(db, first.notifier, new Date(), true)).toBe(1);
    expect(first.sent.map((m) => m.to)).toEqual([due]);
    expect(first.sent[0]?.text).toMatch(/suspend or end your account/);

    const second = mailbox();
    expect(await sendDueAdvisories(db, second.notifier, new Date(), true)).toBe(1);
    expect(second.sent.map((m) => m.to)).toEqual([unlucky]);
    expect(second.sent.map((m) => m.to)).not.toContain(fresh);
    expect(second.sent.map((m) => m.to)).not.toContain(banned);

    const later = mailbox();
    await sendDueAdvisories(db, later.notifier, new Date(Date.now() + (ADVISORY_EVERY_DAYS + 1) * 86_400_000), true);
    expect(later.sent.map((m) => m.to)).toEqual(expect.arrayContaining([due, unlucky]));
  });

  it("stops the run when the email quota is used up, and records only what was sent", async () => {
    await db.user.updateMany({ data: { termsAcceptedAt: new Date() } });
    for (let i = 0; i < 5; i++) await agreed(400);
    let calls = 0;
    const quota: Notifier = {
      async send() {
        calls += 1;
        if (calls > 2) throw new EmailError(429, "daily_quota_exceeded");
      },
    };
    const before = await db.auditLog.count({ where: { action: "USER_ADVISORY_SENT" } });
    expect(await sendDueAdvisories(db, quota, new Date(), true)).toBe(2);
    expect(calls).toBe(3);
    expect(await db.auditLog.count({ where: { action: "USER_ADVISORY_SENT" } })).toBe(before + 2);
  });

  it("sends no more than one batch in a run", async () => {
    await db.user.updateMany({ data: { termsAcceptedAt: new Date() } });
    for (let i = 0; i < ADVISORY_BATCH + 3; i++) await agreed(300);
    expect(await sendDueAdvisories(db, mailbox().notifier, new Date(), true)).toBe(ADVISORY_BATCH);
  });
});
