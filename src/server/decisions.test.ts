import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, pastQuietPeriod, makeUser, validListing } from "@/test/testDb";
import { fileReport } from "./account";
import type { Db } from "./db";
import { decideAppeal, fileAppeal, resolveReport } from "./incidents";
import { createListing } from "./listings";
import type { Notifier } from "./notify";
import { PostgresRateLimiter } from "./rateLimit";

class Recorder implements Notifier {
  sent: string[] = [];
  async send(_to: string, subject: string) {
    this.sent.push(subject);
  }
}

let db: Db;
let close: () => Promise<void>;
let limiter: PostgresRateLimiter;
let admin: { id: string };
let admins: string[];

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  limiter = new PostgresRateLimiter(db);
  admin = await makeUser(db);
  const row = await db.user.findUniqueOrThrow({ where: { id: admin.id }, select: { email: true } });
  admins = [row.email];
});
afterAll(async () => close());

/** Makes the database refuse every change to homes, as it would during an outage halfway through a decision. */
async function withListingWritesFailing(run: () => Promise<void>) {
  await db.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION refuse_listing_write() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'listing write refused'; END $f$`);
  await db.$executeRawUnsafe(`CREATE TRIGGER refuse_listing_write BEFORE UPDATE ON "Listing" FOR EACH ROW EXECUTE FUNCTION refuse_listing_write()`);
  try {
    await run();
  } finally {
    await db.$executeRawUnsafe(`DROP TRIGGER refuse_listing_write ON "Listing"`);
  }
}

async function reported(category: string) {
  const landlord = await makeUser(db, { isLandlord: true });
  const listing = await createListing(db, limiter, landlord, validListing);
  const reporter = await makeUser(db, { isTenant: true });
  const { id } = await fileReport(db, limiter, reporter, { targetType: "LISTING", targetId: listing.id, category });
  await pastQuietPeriod(db, id);
  return { landlord, listing, reportId: id };
}

describe("a decision that fails halfway", () => {
  it("leaves the report open when the home could not be taken down, and works on retry", async () => {
    const { listing, reportId } = await reported("OCCUPANCY_VIOLATION");
    const notifier = new Recorder();
    const decide = () => resolveReport(db, notifier, admin, reportId, { outcome: "ACTION", note: "Confirmed" }, admins);

    await withListingWritesFailing(async () => {
      await expect(decide()).rejects.toThrow();
    });
    expect((await db.report.findUniqueOrThrow({ where: { id: reportId } })).status).toBe("OPEN");
    expect(await db.auditLog.count({ where: { action: "REPORT_ACTIONED", targetId: reportId } })).toBe(0);
    expect(notifier.sent).toEqual([]);

    await decide();
    expect((await db.report.findUniqueOrThrow({ where: { id: reportId } })).status).toBe("ACTIONED");
    expect((await db.listing.findUniqueOrThrow({ where: { id: listing.id } })).status).toBe("PAUSED");
    expect(notifier.sent).toEqual(["Your listing is not visible at present", "A decision on your report"]);
  });

  it("leaves the appeal open when the hold could not be lifted, and works on retry", async () => {
    const { landlord, listing, reportId } = await reported("PROPERTY_SAFETY_VIOLATION");
    await fileAppeal(db, landlord, { reportId, message: "The wiring has been replaced and certified." });
    const appeal = await db.appeal.findFirstOrThrow({ where: { reportId } });
    const notifier = new Recorder();
    const decide = () => decideAppeal(db, notifier, admin, appeal.id, { outcome: "UPHELD", note: "Certificate seen" }, admins);

    await withListingWritesFailing(async () => {
      await expect(decide()).rejects.toThrow();
    });
    expect((await db.appeal.findUniqueOrThrow({ where: { id: appeal.id } })).status).toBe("OPEN");
    expect(notifier.sent).toEqual([]);

    await decide();
    expect((await db.appeal.findUniqueOrThrow({ where: { id: appeal.id } })).status).toBe("UPHELD");
    expect((await db.listing.findUniqueOrThrow({ where: { id: listing.id } })).flagged).toBe(false);
    expect(notifier.sent).toEqual(["A decision on your appeal"]);
  });
});
