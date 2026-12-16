import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDb, pastQuietPeriod, makeUser, validListing } from "@/test/testDb";
import { fileReport } from "./account";
import type { Db } from "./db";
import { decideAppeal, fileAppeal, resolveReport } from "./incidents";
import { createListing } from "./listings";
import { SkippedNotifier, type Notifier } from "./notify";
import { PostgresRateLimiter } from "./rateLimit";
import { cancelTakedownNotice, scheduleTakedownNotice } from "./takedownNotice";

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
  const sent: Array<{ id: string; to: string; subject: string; text: string; sendAt?: Date }> = [];
  const cancelled: string[] = [];
  const notifier: Notifier = {
    async send(to, subject, text, sendAt) {
      const id = `mail_${sent.length + 1}`;
      sent.push({ id, to, subject, text, sendAt });
      return id;
    },
    async cancel(id) {
      cancelled.push(id);
    },
  };
  return { sent, cancelled, notifier };
}

const emailOf = async (id: string) => (await db.user.findUniqueOrThrow({ where: { id }, select: { email: true } })).email;
const NOTICE = "Your listing is not visible at present";

async function reported(category = "LANDLORD_HARASSMENT") {
  const owner = await makeUser(db, { isLandlord: true, name: "Meena Landlord" });
  const listing = await createListing(db, limiter, owner, validListing);
  await db.listing.update({ where: { id: listing.id }, data: { flagged: false, status: "ACTIVE" } });
  const reporter = await makeUser(db, { isTenant: true, name: "Asha Seeker" });
  const report = await fileReport(db, limiter, reporter, { targetType: "LISTING", targetId: listing.id, category, details: "They followed me to the bus stop." });
  return { owner, listing, reporter, report };
}

async function admin() {
  const user = await makeUser(db);
  return { actor: user, admins: [await emailOf(user.id)] };
}

describe("the notice that a home is not visible", () => {
  it("is held for 30 to 50 minutes after the report", async () => {
    for (let n = 0; n < 8; n++) {
      const { owner, listing, report } = await reported();
      expect(report.held).toBe(true);
      const box = mailbox();
      const now = new Date();
      expect(await scheduleTakedownNotice(db, box.notifier, "LISTING", listing.id, now)).toBe(true);
      expect(box.sent).toHaveLength(1);
      expect(box.sent[0]?.to).toBe(await emailOf(owner.id));
      const minutes = (box.sent[0]!.sendAt!.getTime() - now.getTime()) / 60_000;
      expect(minutes).toBeGreaterThanOrEqual(30);
      expect(minutes).toBeLessThanOrEqual(50);
    }
  });

  it("gives nothing away about the report or the person who made it", async () => {
    const { listing, reporter } = await reported();
    const box = mailbox();
    await scheduleTakedownNotice(db, box.notifier, "LISTING", listing.id);
    const whole = (box.sent[0]!.subject + "\n" + box.sent[0]!.text).toLowerCase();
    for (const word of ["report", "harass", "asha", "bus stop", "visitor", "tenant", "complain", await emailOf(reporter.id)]) {
      expect(whole).not.toContain(word);
    }
  });

  it("is not arranged for a home that is still visible, or for a report about a person", async () => {
    const owner = await makeUser(db, { isLandlord: true });
    const listing = await createListing(db, limiter, owner, validListing);
    await db.listing.update({ where: { id: listing.id }, data: { flagged: false, status: "ACTIVE" } });
    const box = mailbox();
    expect(await scheduleTakedownNotice(db, box.notifier, "LISTING", listing.id)).toBe(false);
    expect(await scheduleTakedownNotice(db, box.notifier, "USER", owner.id)).toBe(false);
    expect(box.sent).toHaveLength(0);
  });

  it("is sent once, even when the admin then takes action", async () => {
    const { owner, listing, report } = await reported();
    const box = mailbox();
    await scheduleTakedownNotice(db, box.notifier, "LISTING", listing.id);
    const a = await admin();
    await resolveReport(db, box.notifier, a.actor, report.id, { outcome: "ACTION", note: "Confirmed" }, a.admins);
    expect(box.sent.filter((m) => m.subject === NOTICE).map((m) => m.to)).toEqual([await emailOf(owner.id)]);
  });

  it("is arranged when the admin takes down a home that no report had hidden yet, also with the delay", async () => {
    const { owner, report } = await reported("OTHER");
    expect(report.held).toBe(false);
    const box = mailbox();
    const a = await admin();
    const before = Date.now();
    await resolveReport(db, box.notifier, a.actor, report.id, { outcome: "ACTION", note: "Confirmed" }, a.admins);
    const notices = box.sent.filter((m) => m.subject === NOTICE);
    expect(notices.map((m) => m.to)).toEqual([await emailOf(owner.id)]);
    expect(notices[0]!.sendAt!.getTime()).toBeGreaterThanOrEqual(before + 30 * 60_000);
  });

  it("is called off when the report is dismissed before it goes out", async () => {
    const { listing, report } = await reported();
    const box = mailbox();
    await scheduleTakedownNotice(db, box.notifier, "LISTING", listing.id);
    const a = await admin();
    await resolveReport(db, box.notifier, a.actor, report.id, { outcome: "DISMISS", note: "Nothing in it" }, a.admins);
    expect(box.cancelled).toEqual(["mail_1"]);
  });

  it("is not called off while another report still holds the home", async () => {
    const { listing, report } = await reported();
    const second = await makeUser(db, { isTenant: true });
    await fileReport(db, limiter, second, { targetType: "LISTING", targetId: listing.id, category: "LANDLORD_HARASSMENT" });
    const box = mailbox();
    await scheduleTakedownNotice(db, box.notifier, "LISTING", listing.id);
    const a = await admin();
    await resolveReport(db, box.notifier, a.actor, report.id, { outcome: "DISMISS", note: "Nothing in this one" }, a.admins);
    expect(box.cancelled).toEqual([]);
  });

  it("is called off when an appeal succeeds before it goes out", async () => {
    const { owner, listing, report } = await reported();
    const box = mailbox();
    await scheduleTakedownNotice(db, box.notifier, "LISTING", listing.id);
    await pastQuietPeriod(db, report.id);
    await fileAppeal(db, owner, { reportId: report.id, message: "This is not true, please look again." });
    const appeal = await db.appeal.findFirstOrThrow({ where: { reportId: report.id } });
    const a = await admin();
    await decideAppeal(db, box.notifier, a.actor, appeal.id, { outcome: "UPHELD", note: "Agreed" }, a.admins);
    expect(box.cancelled).toEqual(["mail_1"]);
  });

  it("is not called off after the delay has passed", async () => {
    const { listing } = await reported();
    const box = mailbox();
    await scheduleTakedownNotice(db, box.notifier, "LISTING", listing.id);
    await cancelTakedownNotice(db, box.notifier, "LISTING", listing.id, new Date(Date.now() + 51 * 60_000));
    expect(box.cancelled).toEqual([]);
  });

  it("is not sent to an owner whose account is no longer active", async () => {
    const { owner, listing } = await reported();
    await db.user.update({ where: { id: owner.id }, data: { status: "BANNED" } });
    const box = mailbox();
    expect(await scheduleTakedownNotice(db, box.notifier, "LISTING", listing.id)).toBe(false);
  });

  it("never throws, and does nothing while email is off", async () => {
    const { listing } = await reported();
    expect(await scheduleTakedownNotice(db, new SkippedNotifier(), "LISTING", listing.id)).toBe(false);
    const down: Notifier = {
      async send() {
        throw new Error("mail down");
      },
    };
    await expect(scheduleTakedownNotice(db, down, "LISTING", listing.id)).resolves.toBe(false);
  });
});
