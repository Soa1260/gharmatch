import type { RateLimiter } from "./rateLimit";

/**
 * Resend's free plan allows 100 emails a day. Report and appeal emails, and the notice that a home was taken down,
 * are never counted here. Everything else shares OTHER_PER_DAY, so at least 40 a day are left for the safety emails
 * and 10 as a buffer.
 */
export const OTHER_PER_DAY = 50;

/** Takes one email from the day's allowance for interest and visit emails. False once it is used up. */
export async function takeFromDailyBudget(limiter: RateLimiter): Promise<boolean> {
  if ((await limiter.hit("mail-other:all", 86_400)) <= OTHER_PER_DAY) return true;
  console.info(JSON.stringify({ level: "info", msg: "email held back, daily budget used" }));
  return false;
}
