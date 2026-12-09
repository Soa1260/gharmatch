import type { Db } from "./db";
import { sendDueAdvisories } from "./advisory";
import { purgeDeletedAccounts } from "./deletion";
import { getNotifier } from "./notify";
import { purgeRemovedPhotos } from "./photos";
import { getStorage } from "./storage";

/** Daily housekeeping. One bounded pass per task so a single run stays inside Hobby limits. */
export async function runDailyMaintenance(db: Db) {
  const now = new Date();
  const expired = await db.listing.updateMany({
    where: { status: "ACTIVE", expiresAt: { lte: now } },
    data: { status: "EXPIRED" },
  });
  const limits = await db.rateLimit.deleteMany({ where: { windowStart: { lt: new Date(now.getTime() - 2 * 86_400_000) } } });
  const tokens = await db.verificationToken.deleteMany({ where: { expires: { lt: now } } });
  const removedPhotos = await purgeRemovedPhotos(db, getStorage());
  const purged = await purgeDeletedAccounts(db);
  // Email is last and never fails the job: everything above has already run.
  const advisories = await sendDueAdvisories(db, getNotifier(), now).catch(() => {
    console.error(JSON.stringify({ level: "error", msg: "advisory emails failed" }));
    return 0;
  });
  return { expiredListings: expired.count, rateLimitRows: limits.count, tokens: tokens.count, purgedAccounts: purged, removedPhotos, advisories };
}
