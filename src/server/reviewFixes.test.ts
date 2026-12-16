import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { parseCoordinates } from "@/lib/location";
import { visitIcs } from "@/lib/ics";
import { indiaStamp, startOfIndiaDay, todayInIndia } from "@/lib/time";
import { createTestDb, pastQuietPeriod, makeUser, validListing, validRequirement } from "@/test/testDb";
import { blockUser, fileReport } from "./account";
import type { Db } from "./db";
import { deleteAccount } from "./deletion";
import { decideAppeal, fileAppeal, resolveReport } from "./incidents";
import { respondToInterest, sendInterest } from "./interests";
import { createListing, setListingStatus, updateListing } from "./listings";
import { runDailyMaintenance } from "./maintenance";
import { SkippedNotifier } from "./notify";
import { purgeRemovedPhotos } from "./photos";
import { PostgresRateLimiter } from "./rateLimit";
import { createRequirement, listBoard, setRequirementStatus, updateRequirement } from "./requirements";
import type { PhotoStorage } from "./storage";
import { checkIn, confirmVisit, proposeVisit } from "./visits";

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
afterEach(() => vi.useRealTimers());

async function matched() {
  const landlord = await makeUser(db, { isLandlord: true });
  const tenant = await makeUser(db, { isTenant: true });
  const listing = await createListing(db, limiter, landlord, validListing);
  const requirement = await createRequirement(db, limiter, tenant, validRequirement);
  const interest = await sendInterest(db, limiter, tenant, listing.id, requirement.id, { message: "Hello, I like this home." });
  await respondToInterest(db, landlord, interest.id, "ACCEPT");
  return { landlord, tenant, listing, requirement, interest };
}

async function confirmedVisit(m: Awaited<ReturnType<typeof matched>>) {
  const visit = await proposeVisit(db, m.tenant, m.interest.id, { scheduledAt: new Date(Date.now() + 86_400_000) });
  await confirmVisit(db, m.landlord, visit.id, { representativeName: "Owner Person", representativeRole: "OWNER" });
  return visit.id;
}
const visitStatus = async (id: string) => (await db.visit.findUniqueOrThrow({ where: { id } })).status;
const adminUser = async () => {
  const admin = await makeUser(db);
  const { email } = await db.user.findUniqueOrThrow({ where: { id: admin.id }, select: { email: true } });
  return { admin, admins: [email] };
};

describe("India time", () => {
  it("reads typed times as India time, so check-in, the calendar and reports work at the real moment", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T03:30:00Z")); // 09:00 in India
    const m = await matched();
    const visit = await proposeVisit(db, m.tenant, m.interest.id, { scheduledAt: "2026-12-01T12:00" });
    const { scheduledAt } = await db.visit.findUniqueOrThrow({ where: { id: visit.id } });
    expect(scheduledAt.toISOString()).toBe("2026-12-01T06:30:00.000Z");
    expect(visitIcs({ id: "v", start: scheduledAt, title: "t", area: "a" })).toContain("DTSTART:20261201T063000Z");
    await confirmVisit(db, m.landlord, visit.id, { representativeName: "Owner Person", representativeRole: "OWNER" });
    vi.setSystemTime(new Date("2026-12-01T06:30:00Z")); // 12:00 in India
    await expect(checkIn(db, m.tenant, visit.id)).resolves.toBeUndefined();
    await expect(
      fileReport(db, limiter, m.tenant, { targetType: "LISTING", targetId: m.listing.id, category: "BROKER_OR_FEE", incidentAt: "2026-12-01T11:50" }),
    ).resolves.toMatchObject({ category: "BROKER_OR_FEE" });
  });

  it("still refuses a report dated in the future, and accepts one with no time", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T06:30:00Z"));
    const m = await matched();
    const base = { targetType: "LISTING", targetId: m.listing.id, category: "BROKER_OR_FEE" };
    await expect(fileReport(db, limiter, m.tenant, { ...base, incidentAt: "2026-12-01T15:00" })).rejects.toThrow();
    await expect(fileReport(db, limiter, m.tenant, base)).resolves.toBeTruthy();
  });

  it("knows India's date and midnight just after it turns", () => {
    const justAfter = new Date("2026-11-30T18:40:00Z"); // 00:10 on 1 December in India
    expect(todayInIndia(justAfter)).toBe("2026-12-01");
    expect(startOfIndiaDay(justAfter).toISOString()).toBe("2026-11-30T18:30:00.000Z");
    expect(indiaStamp(justAfter)).toBe("2026-12-01 00:10");
  });
});

describe("a held search", () => {
  it("stays held through an edit and a resume", async () => {
    const tenant = await makeUser(db, { isTenant: true });
    const search = await createRequirement(db, limiter, tenant, validRequirement);
    const landlord = await makeUser(db, { isLandlord: true });
    await createListing(db, limiter, landlord, validListing);
    await fileReport(db, limiter, landlord, { targetType: "REQUIREMENT", targetId: search.id, category: "IMPERSONATION_PRIVATE_IMAGE" });
    await updateRequirement(db, tenant, search.id, validRequirement);
    await setRequirementStatus(db, tenant, search.id, "ACTIVE");
    expect((await db.requirement.findUniqueOrThrow({ where: { id: search.id } })).flagged).toBe(true);
    expect((await listBoard(db, landlord, {})).items.some((i) => i.id === search.id)).toBe(false);
  });
});

describe("visits that should no longer happen", () => {
  it.each(["block", "landlord deletes", "tenant deletes", "admin ban"])("are cancelled after: %s", async (how) => {
    const m = await matched();
    const other = await matched();
    const [visit, untouched] = [await confirmedVisit(m), await confirmedVisit(other)];
    if (how === "block") await blockUser(db, m.tenant, m.landlord.id);
    else if (how === "admin ban") {
      const { admin, admins } = await adminUser();
      const report = await fileReport(db, limiter, m.tenant, { targetType: "USER", targetId: m.landlord.id, category: "LANDLORD_HARASSMENT" });
      await resolveReport(db, new SkippedNotifier(), admin, report.id, { outcome: "ACTION", note: "Upheld after review" }, admins);
    } else await deleteAccount(db, how === "landlord deletes" ? m.landlord : m.tenant, null);
    expect(await visitStatus(visit)).toBe("CANCELLED");
    expect(await visitStatus(untouched)).toBe("CONFIRMED");
  });
});

function fakeStorage(failing = false) {
  const removed: string[] = [];
  const storage: PhotoStorage = {
    async put() {},
    async remove(key) {
      if (failing) throw new Error("storage down");
      removed.push(key);
    },
    urlFor: (k) => k,
  };
  return { storage, removed };
}

async function homeWithPhoto() {
  const landlord = await makeUser(db, { isLandlord: true });
  const home = await createListing(db, limiter, landlord, validListing);
  const key = `listings/${home.id}/a.jpg`;
  await db.listingPhoto.create({ data: { listingId: home.id, objectKey: key, contentType: "image/jpeg", bytes: 10, position: 0 } });
  return { landlord, home, key };
}
const photoRows = (listingId: string) => db.listingPhoto.count({ where: { listingId } });

describe("photos of deleted homes", () => {
  it("go with the home", async () => {
    const { landlord, home, key } = await homeWithPhoto();
    const { storage, removed } = fakeStorage();
    await setListingStatus(db, landlord, home.id, "PAUSED", storage);
    expect(removed).toEqual([]);
    await setListingStatus(db, landlord, home.id, "DELETED", storage);
    expect(removed).toEqual([key]);
    expect(await photoRows(home.id)).toBe(0);
  });

  it("go with the account", async () => {
    const { landlord, home, key } = await homeWithPhoto();
    const { storage, removed } = fakeStorage();
    await deleteAccount(db, landlord, storage);
    expect(removed).toEqual([key]);
    expect(await photoRows(home.id)).toBe(0);
  });

  it("keep their record when storage fails, and are retried later", async () => {
    const { landlord, home, key } = await homeWithPhoto();
    await setListingStatus(db, landlord, home.id, "DELETED", fakeStorage(true).storage);
    expect(await photoRows(home.id)).toBe(1);
    const { storage, removed } = fakeStorage();
    await purgeRemovedPhotos(db, storage, { id: home.id });
    expect(removed).toEqual([key]);
  });

  it("are kept while a report about the home has not been dismissed", async () => {
    const { landlord, home } = await homeWithPhoto();
    const reporter = await makeUser(db, { isTenant: true });
    await fileReport(db, limiter, reporter, { targetType: "LISTING", targetId: home.id, category: "IMPERSONATION_PRIVATE_IMAGE" });
    const { storage, removed } = fakeStorage();
    await setListingStatus(db, landlord, home.id, "DELETED", storage);
    expect(removed).toEqual([]);
    expect(await photoRows(home.id)).toBe(1);
  });

  it("does not stop the daily job when storage is not set up", async () => {
    await expect(runDailyMaintenance(db)).resolves.toMatchObject({ removedPhotos: 0 });
  });
});

describe("an accepted appeal", () => {
  async function reportedTwice(second: boolean) {
    const landlord = await makeUser(db, { isLandlord: true });
    const home = await createListing(db, limiter, landlord, validListing);
    const file = async () => fileReport(db, limiter, await makeUser(db, { isTenant: true }), { targetType: "LISTING", targetId: home.id, category: "IMPERSONATION_PRIVATE_IMAGE" });
    const first = await file();
    if (second) await file();
    await pastQuietPeriod(db, first.id);
    await fileAppeal(db, landlord, { reportId: first.id, message: "This report is mistaken, please look again." });
    const appeal = await db.appeal.findFirstOrThrow({ where: { reportId: first.id } });
    const { admin, admins } = await adminUser();
    await decideAppeal(db, new SkippedNotifier(), admin, appeal.id, { outcome: "UPHELD", note: "Appeal accepted" }, admins);
    return (await db.listing.findUniqueOrThrow({ where: { id: home.id } })).flagged;
  }

  it("lifts the hold when nothing else calls for it", async () => {
    expect(await reportedTwice(false)).toBe(false);
  });

  it("leaves the hold while another report is open", async () => {
    expect(await reportedTwice(true)).toBe(true);
  });
});

describe("refilling the map position on the edit page", () => {
  it("keeps decimals that end in zero, so an unchanged home can be saved", async () => {
    const landlord = await makeUser(db, { isLandlord: true });
    const home = await createListing(db, limiter, landlord, { ...validListing, mapsLink: "23.030000, 72.471100" });
    const l = await db.listing.findUniqueOrThrow({ where: { id: home.id } });
    const prefilled = `${l.lat!.toFixed(6)}, ${l.lng!.toFixed(6)}`;
    expect(parseCoordinates(prefilled)).toEqual({ lat: 23.03, lng: 72.4711 });
    await expect(updateListing(db, landlord, home.id, { ...validListing, mapsLink: prefilled })).resolves.toBeTruthy();
  });
});
