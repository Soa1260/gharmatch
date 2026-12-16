import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDb, makeUser, validListing, validRequirement } from "@/test/testDb";
import { blockUser } from "./account";
import type { Db } from "./db";
import { sendInterestAlert } from "./interestAlerts";
import { OTHER_PER_DAY } from "./mailBudget";
import { inviteTenant, respondToInterest, sendInterest, withdrawInterest } from "./interests";
import { createListing } from "./listings";
import { SkippedNotifier, type Notifier } from "./notify";
import { PostgresRateLimiter, type RateLimiter } from "./rateLimit";
import { createRequirement } from "./requirements";

let db: Db;
let close: () => Promise<void>;
let limiter: PostgresRateLimiter;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  limiter = new PostgresRateLimiter(db);
});
afterAll(async () => close());
// Each test starts with unused limits, including the shared daily one.
beforeEach(async () => {
  await db.rateLimit.deleteMany({});
});

/** Records what would be emailed. */
function mailbox() {
  const sent: Array<{ to: string; subject: string; text: string }> = [];
  const notifier: Notifier = {
    async send(to, subject, text) {
      sent.push({ to, subject, text });
    },
  };
  return { sent, notifier };
}

const hello = { message: "Hello, call me on the usual number, I like this home." };
const emailOf = async (id: string) => (await db.user.findUniqueOrThrow({ where: { id }, select: { email: true } })).email;

async function home() {
  const landlord = await makeUser(db, { isLandlord: true, name: "Meena Landlord" });
  const listing = await createListing(db, limiter, landlord, validListing);
  return { landlord, listing };
}

async function seeker() {
  const tenant = await makeUser(db, { isTenant: true, name: "Asha Seeker" });
  const requirement = await createRequirement(db, limiter, tenant, validRequirement);
  return { tenant, requirement };
}

async function request() {
  const { landlord, listing } = await home();
  const { tenant, requirement } = await seeker();
  const interest = await sendInterest(db, limiter, tenant, listing.id, requirement.id, hello);
  return { landlord, tenant, listing, requirement, interest };
}

describe("a new request or invitation", () => {
  it("emails the landlord, with no names, numbers, addresses or anyone's words", async () => {
    const { landlord, tenant, interest } = await request();
    const box = mailbox();
    expect(await sendInterestAlert(db, limiter, box.notifier, interest.id, "NEW")).toBe(true);
    expect(box.sent).toHaveLength(1);
    const [mail] = box.sent;
    expect(mail?.to).toBe(await emailOf(landlord.id));
    expect(mail?.subject).toBe("Gharmatch: a new request for your home");
    expect(mail?.text).toContain("/dashboard");
    const whole = `${mail?.subject}\n${mail?.text}`;
    for (const secret of ["Asha", "Meena", "Hello, call me", "9876543210", validListing.title, validListing.addressLine, await emailOf(tenant.id)]) {
      expect(whole).not.toContain(secret);
    }
  });

  it("emails the tenant when a landlord invites them", async () => {
    const { landlord, listing } = await home();
    const { tenant, requirement } = await seeker();
    const invite = await inviteTenant(db, limiter, landlord, listing.id, requirement.id, hello);
    const box = mailbox();
    await sendInterestAlert(db, limiter, box.notifier, invite.id, "NEW");
    expect(box.sent.map((m) => [m.to, m.subject])).toEqual([[await emailOf(tenant.id), "Gharmatch: a landlord has invited you"]]);
  });

  it("sends one email, not one for every request that follows", async () => {
    const { listing, interest } = await request();
    const second = await seeker();
    const another = await sendInterest(db, limiter, second.tenant, listing.id, second.requirement.id, hello);
    const box = mailbox();
    expect(await sendInterestAlert(db, limiter, box.notifier, interest.id, "NEW")).toBe(true);
    expect(await sendInterestAlert(db, limiter, box.notifier, another.id, "NEW")).toBe(false);
    expect(box.sent).toHaveLength(1);
  });

  it("is not sent for a request withdrawn before the email went out", async () => {
    const { tenant, interest } = await request();
    await withdrawInterest(db, tenant, interest.id);
    const box = mailbox();
    expect(await sendInterestAlert(db, limiter, box.notifier, interest.id, "NEW")).toBe(false);
    expect(box.sent).toHaveLength(0);
  });
});

describe("an answer", () => {
  it("emails the tenant when their request is accepted", async () => {
    const { landlord, tenant, interest } = await request();
    await respondToInterest(db, landlord, interest.id, "ACCEPT");
    const box = mailbox();
    await sendInterestAlert(db, limiter, box.notifier, interest.id, "ANSWER");
    expect(box.sent.map((m) => [m.to, m.subject])).toEqual([[await emailOf(tenant.id), "Gharmatch: your request was accepted"]]);
    expect(box.sent[0]?.text).not.toContain("9876543210");
  });

  it("sends nothing when a request is declined", async () => {
    const { landlord, interest } = await request();
    await respondToInterest(db, landlord, interest.id, "DECLINE");
    const box = mailbox();
    expect(await sendInterestAlert(db, limiter, box.notifier, interest.id, "ANSWER")).toBe(false);
    expect(box.sent).toHaveLength(0);
  });

  it("emails the landlord when a tenant accepts their invitation", async () => {
    const { landlord, listing } = await home();
    const { tenant, requirement } = await seeker();
    const invite = await inviteTenant(db, limiter, landlord, listing.id, requirement.id, hello);
    await respondToInterest(db, tenant, invite.id, "ACCEPT");
    const box = mailbox();
    await sendInterestAlert(db, limiter, box.notifier, invite.id, "ANSWER");
    expect(box.sent.map((m) => [m.to, m.subject])).toEqual([[await emailOf(landlord.id), "Gharmatch: your invitation was accepted"]]);
  });

  it("is not sent while there is no answer yet", async () => {
    const { interest } = await request();
    const box = mailbox();
    expect(await sendInterestAlert(db, limiter, box.notifier, interest.id, "ANSWER")).toBe(false);
    expect(box.sent).toHaveLength(0);
  });
});

describe("who is left alone, and the limits", () => {
  it("sends nothing once either side has blocked the other", async () => {
    const { landlord, tenant, interest } = await request();
    await blockUser(db, landlord, tenant.id);
    const box = mailbox();
    expect(await sendInterestAlert(db, limiter, box.notifier, interest.id, "NEW")).toBe(false);
    expect(box.sent).toHaveLength(0);
  });

  it("sends nothing to an account that is no longer active", async () => {
    const { landlord, interest } = await request();
    await db.user.update({ where: { id: landlord.id }, data: { status: "BANNED" } });
    const box = mailbox();
    expect(await sendInterestAlert(db, limiter, box.notifier, interest.id, "NEW")).toBe(false);
    expect(box.sent).toHaveLength(0);
  });

  it("stops at the shared daily budget, which leaves room for safety emails", async () => {
    const { interest } = await request();
    const spent: RateLimiter = { hit: async (key) => (key === "mail-other:all" ? OTHER_PER_DAY + 1 : 1) };
    const box = mailbox();
    expect(await sendInterestAlert(db, spent, box.notifier, interest.id, "NEW")).toBe(false);
    expect(box.sent).toHaveLength(0);
    expect(OTHER_PER_DAY).toBeLessThanOrEqual(50);
  });

  it("uses no budget while email is not set up", async () => {
    const { interest } = await request();
    await db.rateLimit.deleteMany({});
    expect(await sendInterestAlert(db, limiter, new SkippedNotifier(), interest.id, "NEW")).toBe(false);
    expect(await db.rateLimit.count()).toBe(0);
  });

  it("never throws, whether the mail service or the database fails", async () => {
    const { interest } = await request();
    const down: Notifier = {
      async send() {
        throw new Error("mail down");
      },
    };
    await expect(sendInterestAlert(db, limiter, down, interest.id, "NEW")).resolves.toBe(false);
    const broken: RateLimiter = {
      hit: async () => {
        throw new Error("database down");
      },
    };
    await expect(sendInterestAlert(db, broken, mailbox().notifier, interest.id, "NEW")).resolves.toBe(false);
  });
});
