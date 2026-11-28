import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, makeUser, validListing, validRequirement } from "@/test/testDb";
import type { Db } from "./db";
import { buildSnapshot } from "./evidence";
import { getAgreedRules, inviteTenant, listMyInterests, respondToInterest, sendInterest } from "./interests";
import { browseListings, createListing, getPublicListing, updateListing } from "./listings";
import { PostgresRateLimiter } from "./rateLimit";
import { createRequirement, listBoard, updateRequirement } from "./requirements";

let db: Db;
let close: () => Promise<void>;
let limiter: PostgresRateLimiter;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  limiter = new PostgresRateLimiter(db);
});
afterAll(async () => close());

const hello = { message: "Hello, we would like to see the home this week." };

/** A private room in a home where two working women live. */
const validRoom = {
  ...validListing,
  title: "Private room in a 3 BHK near Bopal",
  stayType: "PRIVATE_ROOM",
  rent: 9000,
  deposit: 9000,
  bhk: 3,
  maxOccupants: undefined,
  genderPolicy: "WOMEN_ONLY",
  tenantTypes: ["WORKING_WOMEN", "STUDENTS", "BACHELORS"],
  spotsFree: 1,
  currentResidents: 2,
  residentGroup: "WOMEN",
  residentOccupation: "WORKING",
  roomLock: true,
  bathroom: "SHARED",
  declareResidents: true,
};

/** A man looking alone, for a room or a whole home. */
const roomSeeker = { ...validRequirement, openTo: ["PRIVATE_ROOM", "WHOLE_HOME"], occupants: 1 };
const womanSeeker = { ...roomSeeker, occupantGroup: "WOMEN", tenantType: "WORKING_WOMEN" };

async function landlordWith(home: Record<string, unknown>) {
  const landlord = await makeUser(db, { isLandlord: true, phone: "9876543210" });
  const listing = await createListing(db, limiter, landlord, home);
  return { landlord, listing };
}

async function tenantWith(search: Record<string, unknown>) {
  const tenant = await makeUser(db, { isTenant: true });
  const requirement = await createRequirement(db, limiter, tenant, search);
  return { tenant, requirement };
}

const row = (id: string) => db.listing.findUniqueOrThrow({ where: { id } });

describe("posting a room", () => {
  it("leaves a whole home as before, and drops room details sent with one", async () => {
    const { listing } = await landlordWith({ ...validListing, spotsFree: 2, currentResidents: 3, residentGroup: "MEN", roomLock: true, bathroom: "OWN" });
    expect(await row(listing.id)).toMatchObject({
      stayType: "WHOLE_HOME", maxOccupants: 3, spotsFree: null, currentResidents: null, residentGroup: null,
      residentOccupation: null, roomLock: null, bathroom: null, residentsDeclaredAt: null,
    });
  });

  it("saves the room details, and takes the most people from the free spots", async () => {
    const { listing } = await landlordWith({ ...validRoom, spotsFree: 2, maxOccupants: 9 });
    const saved = await row(listing.id);
    expect(saved).toMatchObject({ stayType: "PRIVATE_ROOM", spotsFree: 2, maxOccupants: 2, currentResidents: 2, residentGroup: "WOMEN", roomLock: true, bathroom: "SHARED" });
    expect(saved.residentsDeclaredAt).toBeInstanceOf(Date);
  });

  it("insists on every fact a person needs before sharing a home", async () => {
    const landlord = await makeUser(db, { isLandlord: true, phone: "9876543210" });
    for (const missing of ["spotsFree", "currentResidents", "roomLock", "bathroom", "genderPolicy", "residentGroup", "residentOccupation"]) {
      await expect(createListing(db, limiter, landlord, { ...validRoom, [missing]: undefined }), missing).rejects.toThrow();
    }
    await expect(createListing(db, limiter, landlord, { ...validRoom, spotsFree: 0 })).rejects.toThrow();
    await expect(createListing(db, limiter, landlord, { ...validListing, maxOccupants: undefined })).rejects.toThrow();
    expect(await db.listing.count({ where: { ownerId: landlord.id } })).toBe(0);
  });

  it("needs no resident description when no one lives there yet", async () => {
    const { listing } = await landlordWith({ ...validRoom, currentResidents: 0, residentGroup: undefined, residentOccupation: undefined });
    expect(await row(listing.id)).toMatchObject({ currentResidents: 0, residentGroup: null, residentOccupation: null });
  });

  it("refuses a women-only or men-only label that the people living there contradict", async () => {
    const landlord = await makeUser(db, { isLandlord: true, phone: "9876543210" });
    await expect(createListing(db, limiter, landlord, { ...validRoom, residentGroup: "MIXED" })).rejects.toThrow(/women-only/);
    await expect(createListing(db, limiter, landlord, { ...validRoom, residentGroup: "MEN" })).rejects.toThrow(/women-only/);
    await expect(createListing(db, limiter, landlord, { ...validRoom, genderPolicy: "MEN_ONLY" })).rejects.toThrow(/men-only/);
    await expect(createListing(db, limiter, landlord, { ...validRoom, genderPolicy: "ANY", residentGroup: "MIXED" })).resolves.toBeTruthy();
  });

  it("lets a current flatmate post a room, but not a whole home or an empty one", async () => {
    const landlord = await makeUser(db, { isLandlord: true, phone: "9876543210" });
    await expect(createListing(db, limiter, landlord, { ...validListing, postedBy: "FLATMATE" })).rejects.toThrow(/flatmate/);
    await expect(createListing(db, limiter, landlord, { ...validRoom, postedBy: "FLATMATE", currentResidents: 0 })).rejects.toThrow(/count yourself/);
    await expect(createListing(db, limiter, landlord, { ...validRoom, postedBy: "FLATMATE" })).resolves.toBeTruthy();
  });

  it("allows only the owner or a current tenant to post, never a broker, agent, relative or caretaker", async () => {
    const landlord = await makeUser(db, { isLandlord: true, phone: "9876543210" });
    for (const postedBy of ["AGENT", "BROKER", "FAMILY_MEMBER", "CARETAKER"]) {
      await expect(createListing(db, limiter, landlord, { ...validListing, postedBy }), postedBy).rejects.toThrow(/current tenant/);
      await expect(createListing(db, limiter, landlord, { ...validRoom, postedBy }), postedBy).rejects.toThrow(/current tenant/);
    }
    expect(await db.listing.count({ where: { ownerId: landlord.id } })).toBe(0);
  });

  it("needs the owner-and-residents declaration once, and keeps its date on later edits", async () => {
    const landlord = await makeUser(db, { isLandlord: true, phone: "9876543210" });
    await expect(createListing(db, limiter, landlord, { ...validRoom, declareResidents: false })).rejects.toThrow(/everyone who lives here/);
    const made = await createListing(db, limiter, landlord, validRoom);
    const first = (await row(made.id)).residentsDeclaredAt;
    await updateListing(db, landlord, made.id, { ...validRoom, declareResidents: false, rent: 9500 });
    expect(await row(made.id)).toMatchObject({ rent: 9500, residentsDeclaredAt: first });
  });

  it("never lets a posted listing turn into a different kind of offer", async () => {
    const home = await landlordWith(validListing);
    await expect(updateListing(db, home.landlord, home.listing.id, validRoom)).rejects.toThrow(/cannot change/);
    const room = await landlordWith(validRoom);
    await expect(updateListing(db, room.landlord, room.listing.id, validListing)).rejects.toThrow(/cannot change/);
    await expect(updateListing(db, room.landlord, room.listing.id, { ...validRoom, stayType: "SHARED_ROOM" })).rejects.toThrow(/cannot change/);
    expect((await row(room.listing.id)).stayType).toBe("PRIVATE_ROOM");
  });

  it("shows the room facts publicly, without the address, and can be filtered by kind", async () => {
    const { listing } = await landlordWith({ ...validRoom, stayType: "SHARED_ROOM" });
    const page = await getPublicListing(db, listing.slug);
    expect(page).toMatchObject({ stayType: "SHARED_ROOM", spotsFree: 1, currentResidents: 2, residentGroup: "WOMEN", residentOccupation: "WORKING", roomLock: true, bathroom: "SHARED" });
    expect(JSON.stringify(page)).not.toContain("Sunrise Heights");
    expect(page).not.toHaveProperty("residentsDeclaredAt");
    const found = await browseListings(db, { stayType: "SHARED_ROOM" });
    expect(found.items.length).toBeGreaterThan(0);
    expect(found.items.every((i) => i.stayType === "SHARED_ROOM")).toBe(true);
  });
});

describe("searches and requests", () => {
  it("are for a whole home unless the person asks for rooms", async () => {
    const { tenant, requirement } = await tenantWith(validRequirement);
    expect((await db.requirement.findUniqueOrThrow({ where: { id: requirement.id } })).openTo).toEqual(["WHOLE_HOME"]);
    await updateRequirement(db, tenant, requirement.id, { ...validRequirement, openTo: ["SHARED_ROOM"] });
    expect((await db.requirement.findUniqueOrThrow({ where: { id: requirement.id } })).openTo).toEqual(["SHARED_ROOM"]);
    await expect(updateRequirement(db, tenant, requirement.id, { ...validRequirement, openTo: [] })).rejects.toThrow();
    await expect(updateRequirement(db, tenant, requirement.id, { ...validRequirement, openTo: ["CASTLE"] })).rejects.toThrow();
  });

  it("ask a whole-home searcher to confirm before writing to a room", async () => {
    const { listing } = await landlordWith(validRoom);
    const { tenant, requirement } = await tenantWith({ ...womanSeeker, openTo: ["WHOLE_HOME"] });
    await expect(sendInterest(db, limiter, tenant, listing.id, requirement.id, hello)).rejects.toThrow(/private room/);
    await expect(sendInterest(db, limiter, tenant, listing.id, requirement.id, { ...hello, acknowledgeConflicts: true })).resolves.toBeTruthy();
  });

  it("keep a man out of a women-only room even if he acknowledges clashes", async () => {
    const { listing } = await landlordWith(validRoom);
    const { tenant, requirement } = await tenantWith(roomSeeker);
    await expect(sendInterest(db, limiter, tenant, listing.id, requirement.id, { ...hello, acknowledgeConflicts: true })).rejects.toThrow(/women only/);
  });

  it("save who lived there in the agreed rules once accepted", async () => {
    const { landlord, listing } = await landlordWith(validRoom);
    const { tenant, requirement } = await tenantWith(womanSeeker);
    const sent = await sendInterest(db, limiter, tenant, listing.id, requirement.id, hello);
    await respondToInterest(db, landlord, sent.id, "ACCEPT");
    await updateListing(db, landlord, listing.id, { ...validRoom, currentResidents: 5 });
    const agreed = await getAgreedRules(db, tenant, sent.id);
    expect(agreed?.shared).toMatchObject({ stayType: "PRIVATE_ROOM", currentResidents: 2, residentGroup: "WOMEN", roomLock: true });

    const whole = await landlordWith(validListing);
    const other = await tenantWith(validRequirement);
    const plain = await sendInterest(db, limiter, other.tenant, whole.listing.id, other.requirement.id, hello);
    await respondToInterest(db, whole.landlord, plain.id, "ACCEPT");
    expect((await getAgreedRules(db, other.tenant, plain.id))?.shared).toBeUndefined();
  });

  it("keep the room facts in the copy saved with a report", async () => {
    const { listing } = await landlordWith(validRoom);
    const reporter = await makeUser(db, { isTenant: true });
    const copy = JSON.parse(await buildSnapshot(db, reporter.id, "LISTING", listing.id)) as { listing: Record<string, unknown> };
    expect(copy.listing).toMatchObject({ stayType: "PRIVATE_ROOM", currentResidents: 2, residentGroup: "WOMEN", postedBy: "OWNER" });
  });
});

describe("invitations to rooms", () => {
  const invite = { message: "Your search fits this home." };

  it("only reach searches that asked for that kind of home", async () => {
    const { landlord, listing } = await landlordWith({ ...validRoom, genderPolicy: "ANY" });
    const { requirement } = await tenantWith(validRequirement);
    await expect(inviteTenant(db, limiter, landlord, listing.id, requirement.id, invite)).rejects.toThrow(/not looking for a private room/);
  });

  it("never reach a woman's search from a shared home where men live, though she may still write", async () => {
    for (const residentGroup of ["MEN", "MIXED"]) {
      const { landlord, listing } = await landlordWith({ ...validRoom, genderPolicy: "ANY", residentGroup });
      const { tenant, requirement } = await tenantWith(womanSeeker);
      await expect(inviteTenant(db, limiter, landlord, listing.id, requirement.id, invite), residentGroup).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(sendInterest(db, limiter, tenant, listing.id, requirement.id, hello), residentGroup).resolves.toBeTruthy();
    }
  });

  it("can reach a woman's search from a home where only women live", async () => {
    const { landlord, listing } = await landlordWith(validRoom);
    const { tenant, requirement } = await tenantWith(womanSeeker);
    await expect(inviteTenant(db, limiter, landlord, listing.id, requirement.id, invite)).resolves.toBeTruthy();
    const [received] = await listMyInterests(db, tenant, "received");
    expect(received?.listing.id).toBe(listing.id);
  });

  it("show on the board what each person is looking for", async () => {
    const { landlord } = await landlordWith(validListing);
    const { requirement } = await tenantWith({ ...womanSeeker, openTo: ["SHARED_ROOM"] });
    const board = await listBoard(db, { id: landlord.id }, {});
    const mine = board.items.find((i) => i.id === requirement.id);
    expect(mine).toMatchObject({ openTo: ["SHARED_ROOM"], displayName: "Verified tenant", intro: null });
  });
});
