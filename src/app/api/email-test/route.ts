import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { adminEmails } from "@/lib/env";
import { EmailError, ResendNotifier, domainOf, senderAddress } from "@/server/notify";

export const dynamic = "force-dynamic";

/**
 * A locked check that sends one test email, so the email setup can be confirmed on a real deployment.
 * It does nothing (404) unless EMAIL_TEST_TOKEN is set and the request carries it. It can only mail Resend's test
 * inbox or the first admin address, never an address taken from the request, and never prints keys or addresses.
 */

const TEST_INBOX = "delivered@resend.dev";

function tokenOk(given: string | null): boolean {
  const want = process.env.EMAIL_TEST_TOKEN?.trim();
  if (!want || want.length < 24 || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

function mask(addr: string): string {
  const [user = "", domain = ""] = addr.split("@");
  return `${user.slice(0, 2)}***@${domain}`;
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  if (!tokenOk(url.searchParams.get("token"))) return new NextResponse("Not found", { status: 404 });

  const key = process.env.RESEND_API_KEY?.trim();
  const configured = process.env.EMAIL_FROM?.trim();
  const verified = process.env.RESEND_EMAIL_DOMAIN?.trim().toLowerCase();
  const from = senderAddress();
  const setup = {
    hasKey: Boolean(key),
    hasFrom: Boolean(configured),
    hasVerifiedDomain: Boolean(verified),
    fromDomainMatchesVerified: verified && configured ? domainOf(configured) === verified : null,
    usingVerifiedDomainSender: Boolean(from && from !== configured),
  };

  const which = url.searchParams.get("to");
  const to = which === "admin" ? adminEmails()[0] : which === "resend" ? TEST_INBOX : undefined;
  if (!to || !key || !from) return NextResponse.json({ setup, sent: false, note: !to ? "pick to=resend or to=admin" : "email not configured" });

  const text = [
    "This message has been sent to confirm that Gharmatch's correspondence is in good order.",
    "Status: Delivered",
    `Sent: ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`,
    "Should it have reached you, report alerts, receipts and decisions shall reach our members in the same manner.",
    `Visit Gharmatch: ${process.env.NEXT_PUBLIC_SITE_URL ?? "https://gharmatch.space"}`,
  ].join("\n");

  try {
    await new ResendNotifier(key, from).send(to, "A test of Gharmatch correspondence", text);
    return NextResponse.json({ setup, sent: true, to: mask(to) });
  } catch (e) {
    const status = e instanceof EmailError ? e.status : undefined;
    const reason = e instanceof EmailError ? e.reason : e instanceof Error ? e.name : "unknown";
    return NextResponse.json({ setup, sent: false, to: mask(to), status, reason });
  }
}
