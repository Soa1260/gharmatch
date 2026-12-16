import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDb, makeUser, pastQuietPeriod, validListing, validRequirement } from "@/test/testDb";
import { blockUser, fileReport } from "./account";
import type { Db } from "./db";
import { listAppealable, quietHolds } from "./incidents";
import { respondToInterest, sendInterest } from "./interests";
import { createListing, setListingStatus } from "./listings";
import type { Notifier } from "./notify";
import { QUIET_MINUTES, quietEndsAt } from "./quietPeriod";
import { PostgresRateLimiter } from "./rateLimit";
import { createRequirement } from "./requirements";
import { scheduleTakedownNotice } from "./takedownNotice";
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

const MIN = 60_000;

function mailbox() {
  const sent: Array<{ to: string; subject: string; sendAt?: Date }> = [];
  const notifier: Notifier = {
    async send(to, subject, _text, sendAt) {
      sent.push({ to, subject, sendAt });
      return `mail_${sent.length}`;
    },
    async cancel() {},
  };
  return { sent, notifier };
}

function minutesAhead(d: Date | undefined, from: number) {
  return d ? (d.getTime() - from) / MIN : null;
}

async function liveHome() {
  const owner = await makeUser(db, { isLandlord: true });
  const listing = await createListing(db, limiter, owner, validListing);
  await db.listing.update({ where: { id: listing.id }, data: { flagged: false, status: "ACTIVE" } });
  return { owner, listing };
}

const report = async (targetId: string, category = "LANDLORD_HARASSMENT") =>
  fileReport(db, limiter, await makeUser(db, { isTenant: true }), { targetType: "LISTING", targetId, category });

describe("the quiet period after a report", () => {
  it("ends 30 to 50 minutes after the report, the same moment every time for that report", () => {
    const at = new Date("2026-12-16T10:00:00Z");
    for (const id of ["a", "b", "c", "cmxq1", "cmxq2", "cmxq3", "cmxq4"]) {
      const mins = (quietEndsAt(id, at).getTime() - at.getTime()) / MIN;
      expect(mins).toBeGreaterThanOrEqual(QUIET_MINUTES.min);
      expect(mins).toBeLessThanOrEqual(QUIET_MINUTES.max);
      expect(quietEndsAt(id, at)).toEqual(quietEndsAt(id, at));
    }
  });

  it("keeps the report off the owner's dashboard until it ends", async () => {
    const { owner, listing } = await liveHome();
    const filed = await report(listing.id);
    expect(await listAppealable(db, owner)).toEqual([]);
    expect(await listAppealable(db, owner, new Date(Date.now() + 51 * MIN))).toHaveLength(1);
    await pastQuietPeriod(db, filed.id);
    expect((await listAppealable(db, owner))[0]).toMatchObject({ id: filed.id });
  });

  it("shows the owner their home as it was before the hold until it ends", async () => {
    const { owner, listing } = await liveHome();
    const filed = await report(listing.id);
    expect(filed.held).toBe(true);
    expect((await quietHolds(db, owner)).get(listing.id)).toEqual({ status: "ACTIVE", flagged: false });
    expect((await quietHolds(db, owner, new Date(Date.now() + 51 * MIN))).has(listing.id)).toBe(false);
  });

  it("hides nothing the owner could already see from an earlier report", async () => {
    const { owner, listing } = await liveHome();
    const first = await report(listing.id);
    await pastQuietPeriod(db, first.id);
    await report(listing.id, "PROPERTY_SAFETY_VIOLATION");
    expect((await quietHolds(db, owner)).has(listing.id)).toBe(false);
    expect(await listAppealable(db, owner)).toHaveLength(1);
  });

  it("hides nothing from anyone else's dashboard", async () => {
    const { listing } = await liveHome();
    await report(listing.id);
    const stranger = await makeUser(db, { isLandlord: true });
    expect((await quietHolds(db, stranger)).size).toBe(0);
  });

  it("times the owner's email to the end of the same quiet period", async () => {
    const { listing } = await liveHome();
    const filed = await report(listing.id);
    const box = mailbox();
    await scheduleTakedownNotice(db, box.notifier, "LISTING", listing.id, new Date(), quietEndsAt(filed.id, filed.createdAt));
    expect(box.sent[0]?.sendAt).toEqual(quietEndsAt(filed.id, filed.createdAt));
  });
});

describe("the email about a cancelled visit", () => {
  async function confirmedVisit() {
    const { owner, listing } = await liveHome();
    const tenant = await makeUser(db, { isTenant: true });
    const requirement = await createRequirement(db, limiter, tenant, validRequirement);
    const interest = await sendInterest(db, limiter, tenant, listing.id, requirement.id, { message: "I would like to see this home please." });
    await respondToInterest(db, owner, interest.id, "ACCEPT");
    const v = await proposeVisit(db, tenant, interest.id, { scheduledAt: new Date(Date.now() + 2 * 86_400_000) });
    await confirmVisit(db, owner, v.id, { representativeName: "Ramesh", representativeRole: "CARETAKER" });
    return { owner, tenant, listing, id: v.id };
  }

  it("goes at once when the visitor simply cancels", async () => {
    const v = await confirmedVisit();
    const before = await confirmedVisits(db, visitsInvolving(v.tenant.id));
    await cancelVisit(db, v.tenant, v.id);
    const box = mailbox();
    expect(await sendVisitCancelledAlerts(db, limiter, box.notifier, before, v.tenant.id)).toBe(1);
    expect(box.sent[0]?.sendAt).toBeUndefined();
  });

  it("is held 30 to 50 minutes when the visitor has just reported the owner's home", async () => {
    const v = await confirmedVisit();
    await fileReport(db, limiter, v.tenant, { targetType: "LISTING", targetId: v.listing.id, category: "LANDLORD_HARASSMENT" });
    const before = await confirmedVisits(db, visitsInvolving(v.tenant.id));
    await cancelVisit(db, v.tenant, v.id);
    const box = mailbox();
    const now = Date.now();
    await sendVisitCancelledAlerts(db, limiter, box.notifier, before, v.tenant.id, false, new Date(now));
    const mins = minutesAhead(box.sent[0]?.sendAt, now)!;
    expect(mins).toBeGreaterThanOrEqual(QUIET_MINUTES.min);
    expect(mins).toBeLessThanOrEqual(QUIET_MINUTES.max);
  });

  it("is held 30 to 50 minutes when it comes from a block", async () => {
    const v = await confirmedVisit();
    const before = await confirmedVisits(db, visitsInvolving(v.tenant.id));
    await blockUser(db, v.tenant, v.owner.id);
    const box = mailbox();
    const now = Date.now();
    await sendVisitCancelledAlerts(db, limiter, box.notifier, before, v.tenant.id, true, new Date(now));
    expect(minutesAhead(box.sent[0]?.sendAt, now)).toBeGreaterThanOrEqual(QUIET_MINUTES.min);
  });

  it("goes at once, even after a block, when the visit is due before the delay ends", async () => {
    const v = await confirmedVisit();
    await db.visit.update({ where: { id: v.id }, data: { scheduledAt: new Date(Date.now() + 20 * MIN) } });
    const before = await confirmedVisits(db, visitsInvolving(v.tenant.id));
    await blockUser(db, v.owner, v.tenant.id);
    const box = mailbox();
    await sendVisitCancelledAlerts(db, limiter, box.notifier, before, v.owner.id, true);
    expect(box.sent).toHaveLength(1);
    expect(box.sent[0]?.sendAt).toBeUndefined();
  });

  it("is not held for a report about somebody else", async () => {
    const v = await confirmedVisit();
    const other = await liveHome();
    await fileReport(db, limiter, v.tenant, { targetType: "LISTING", targetId: other.listing.id, category: "LANDLORD_HARASSMENT" });
    await setListingStatus(db, other.owner, other.listing.id, "PAUSED");
    const before = await confirmedVisits(db, visitsInvolving(v.tenant.id));
    await cancelVisit(db, v.tenant, v.id);
    const box = mailbox();
    await sendVisitCancelledAlerts(db, limiter, box.notifier, before, v.tenant.id);
    expect(box.sent[0]?.sendAt).toBeUndefined();
  });
});
