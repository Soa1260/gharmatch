import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDb, makeUser, validListing, validRequirement } from "@/test/testDb";
import { blockUser } from "./account";
import type { Db } from "./db";
import { deleteAccount } from "./deletion";
import { respondToInterest, sendInterest } from "./interests";
import { createListing, setListingStatus } from "./listings";
import { OTHER_PER_DAY } from "./mailBudget";
import type { Notifier } from "./notify";
import { PostgresRateLimiter, type RateLimiter } from "./rateLimit";
import { sendAppealAlert } from "./reportAlerts";
import { createRequirement } from "./requirements";
import { confirmedVisits, sendVisitCancelledAlerts } from "./visitAlerts";
import { cancelVisit, confirmVisit, proposeVisit, visitsInvolving } from "./visits";

let db: Db;
let close: () => Promise<void>;
let limiter: PostgresRateLimiter;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  limiter = new PostgresRateLimiter(db);
});
afterAll(async () => close());
beforeEach(async () => {
  await db.rateLimit.deleteMany({});
});

function mailbox() {
  const sent: Array<{ to: string; subject: string; text: string }> = [];
  const notifier: Notifier = {
    async send(to, subject, text) {
      sent.push({ to, subject, text });
    },
  };
  return { sent, notifier };
}

const emailOf = async (id: string) => (await db.user.findUniqueOrThrow({ where: { id }, select: { email: true } })).email;

async function visit(confirmed = true) {
  const owner = await makeUser(db, { isLandlord: true, name: "Meena Landlord" });
  const listing = await createListing(db, limiter, owner, validListing);
  await db.listing.update({ where: { id: listing.id }, data: { flagged: false, status: "ACTIVE" } });
  const tenant = await makeUser(db, { isTenant: true, name: "Asha Seeker" });
  const requirement = await createRequirement(db, limiter, tenant, validRequirement);
  const interest = await sendInterest(db, limiter, tenant, listing.id, requirement.id, { message: "I would like to see this home please." });
  await respondToInterest(db, owner, interest.id, "ACCEPT");
  const v = await proposeVisit(db, tenant, interest.id, { scheduledAt: new Date(Date.now() + 2 * 86_400_000) });
  if (confirmed) await confirmVisit(db, owner, v.id, { representativeName: "Ramesh", representativeRole: "CARETAKER" });
  return { owner, tenant, listing, id: v.id };
}

describe("a confirmed visit that is cancelled", () => {
  it("emails the owner when the visitor cancels, with no names or address", async () => {
    const v = await visit();
    const before = await confirmedVisits(db, visitsInvolving(v.tenant.id));
    await cancelVisit(db, v.tenant, v.id);
    const box = mailbox();
    expect(await sendVisitCancelledAlerts(db, limiter, box.notifier, before, v.tenant.id)).toBe(1);
    expect(box.sent.map((m) => [m.to, m.subject])).toEqual([[await emailOf(v.owner.id), "A visit has been cancelled"]]);
    for (const secret of ["Asha", "Meena", "Ramesh", validListing.title, validListing.addressLine]) expect(box.sent[0]?.text).not.toContain(secret);
  });

  it("emails the visitor when the owner cancels", async () => {
    const v = await visit();
    const before = await confirmedVisits(db, visitsInvolving(v.owner.id));
    await cancelVisit(db, v.owner, v.id);
    const box = mailbox();
    await sendVisitCancelledAlerts(db, limiter, box.notifier, before, v.owner.id);
    expect(box.sent.map((m) => m.to)).toEqual([await emailOf(v.tenant.id)]);
  });

  it("emails the visitor when the owner deletes the home", async () => {
    const v = await visit();
    const before = await confirmedVisits(db, visitsInvolving(v.owner.id));
    await setListingStatus(db, v.owner, v.listing.id, "DELETED", null);
    const box = mailbox();
    await sendVisitCancelledAlerts(db, limiter, box.notifier, before, v.owner.id);
    expect(box.sent.map((m) => m.to)).toEqual([await emailOf(v.tenant.id)]);
  });

  it("emails the other person after a block, without saying why", async () => {
    const v = await visit();
    const before = await confirmedVisits(db, visitsInvolving(v.tenant.id));
    await blockUser(db, v.tenant, v.owner.id);
    const box = mailbox();
    await sendVisitCancelledAlerts(db, limiter, box.notifier, before, v.tenant.id);
    expect(box.sent.map((m) => m.to)).toEqual([await emailOf(v.owner.id)]);
    expect(box.sent[0]?.text.toLowerCase()).not.toContain("block");
  });

  it("emails the other person when somebody deletes their account", async () => {
    const v = await visit();
    const before = await confirmedVisits(db, visitsInvolving(v.owner.id));
    await deleteAccount(db, v.owner, null);
    const box = mailbox();
    await sendVisitCancelledAlerts(db, limiter, box.notifier, before, v.owner.id);
    expect(box.sent.map((m) => m.to)).toEqual([await emailOf(v.tenant.id)]);
  });

  it("emails only the person left when an admin bans the other one", async () => {
    const v = await visit();
    const admin = await makeUser(db);
    const before = await confirmedVisits(db, visitsInvolving(v.owner.id));
    await db.user.update({ where: { id: v.owner.id }, data: { status: "BANNED" } });
    await db.visit.update({ where: { id: v.id }, data: { status: "CANCELLED" } });
    const box = mailbox();
    await sendVisitCancelledAlerts(db, limiter, box.notifier, before, admin.id);
    expect(box.sent.map((m) => m.to)).toEqual([await emailOf(v.tenant.id)]);
  });

  it("sends nothing for a visit that was only requested", async () => {
    const v = await visit(false);
    expect(await confirmedVisits(db, visitsInvolving(v.tenant.id))).toEqual([]);
  });

  it("sends nothing if the visit was not cancelled after all", async () => {
    const v = await visit();
    const box = mailbox();
    expect(await sendVisitCancelledAlerts(db, limiter, box.notifier, [v.id], v.tenant.id)).toBe(0);
  });

  it("stops once the day's allowance is used up", async () => {
    const v = await visit();
    await cancelVisit(db, v.tenant, v.id);
    const spent: RateLimiter = { hit: async (key) => (key === "mail-other:all" ? OTHER_PER_DAY + 1 : 1) };
    const box = mailbox();
    expect(await sendVisitCancelledAlerts(db, spent, box.notifier, [v.id], v.tenant.id)).toBe(0);
    expect(box.sent).toHaveLength(0);
  });
});

describe("a new appeal", () => {
  it("emails the team a reference and a link, nothing else", async () => {
    const box = mailbox();
    expect(await sendAppealAlert(box.notifier, "rep_123", ["team@example.test"])).toBe(1);
    expect(box.sent.map((m) => [m.to, m.subject])).toEqual([["team@example.test", "An appeal awaits your review"]]);
    expect(box.sent[0]?.text).toContain("rep_123");
    expect(box.sent[0]?.text).toContain("/admin/reports");
  });

  it("does not throw when mail is down", async () => {
    const down: Notifier = {
      async send() {
        throw new Error("mail down");
      },
    };
    await expect(sendAppealAlert(down, "rep_123", ["team@example.test"])).resolves.toBe(0);
  });
});
