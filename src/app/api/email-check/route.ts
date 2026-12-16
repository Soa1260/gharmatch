import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { domainOf, getNotifier, senderAddress, trySend } from "@/server/notify";

export const dynamic = "force-dynamic";

/**
 * A locked, one-off check for a test build only. It sends one test email through the same sending code the live site
 * uses (getNotifier + trySend), to the single address in EMAIL_CHECK_TO. It does nothing (404) unless EMAIL_CHECK_TOKEN
 * is set and the request carries it. It never takes an address from the request and never prints keys or addresses.
 */

function tokenOk(given: string | null): boolean {
  const want = process.env.EMAIL_CHECK_TOKEN?.trim();
  if (!want || want.length < 24 || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  if (!tokenOk(url.searchParams.get("token"))) return new NextResponse("Not found", { status: 404 });

  const configured = process.env.EMAIL_FROM?.trim();
  const verified = process.env.RESEND_EMAIL_DOMAIN?.trim().toLowerCase();
  const from = senderAddress();
  const setup = {
    hasKey: Boolean(process.env.RESEND_API_KEY?.trim()),
    hasVerifiedDomain: Boolean(verified),
    senderOnVerifiedDomain: Boolean(from && verified && domainOf(from) === verified),
    hasReplyTo: Boolean(process.env.NEXT_PUBLIC_GRIEVANCE_EMAIL?.trim()),
    hasEmailFrom: Boolean(configured),
  };

  const to = process.env.EMAIL_CHECK_TO?.trim();
  if (!to) return NextResponse.json({ setup, sent: false, note: "no test address set" });

  const text = [
    "This message has been sent to confirm that Gharmatch's correspondence is in good order.",
    "It travelled by the very same route as the emails our members receive.",
    `Sent: ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`,
    "Should it have reached you, report alerts, receipts, decisions and requests shall reach our members in the same manner.",
    `Visit Gharmatch: ${process.env.NEXT_PUBLIC_SITE_URL ?? "https://gharmatch.space"}`,
  ].join("\n");

  const result = await trySend(getNotifier(), to, "A test of Gharmatch correspondence", text);
  return NextResponse.json({ setup, result });
}
