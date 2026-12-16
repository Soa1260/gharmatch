import { renderEmail } from "./emailTemplate";

export interface Notifier {
  /** `sendAt` asks the mail service to hold the message until then. Returns the service's id for it, when there is one. */
  send(to: string, subject: string, text: string, sendAt?: Date): Promise<string | void>;
  /** Calls off a message that is still being held. */
  cancel?(id: string): Promise<void>;
}

/** Thrown when Resend answers with an error. Carries the status and Resend's error name, never the address or content. */
export class EmailError extends Error {
  constructor(
    readonly status: number,
    readonly reason: string,
  ) {
    super(`Email failed with status ${status}${reason ? ` (${reason})` : ""}`);
  }

  /** 429 with daily_quota_exceeded or monthly_quota_exceeded: nothing else will go out until the quota resets. */
  get quotaHit(): boolean {
    return this.status === 429 && /quota/i.test(this.reason);
  }
}

/** Sends plain email through Resend. Messages are kept generic on purpose: no names, no details of an incident. */
export class ResendNotifier implements Notifier {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly replyTo?: string,
  ) {}

  async send(to: string, subject: string, text: string, sendAt?: Date): Promise<string | void> {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
      // Plain text is always sent too, so a client that blocks HTML still shows the whole message.
      body: JSON.stringify({ from: this.from, to, subject, text, html: renderEmail(subject, text), ...(this.replyTo ? { reply_to: this.replyTo } : {}), ...(sendAt ? { scheduled_at: sendAt.toISOString() } : {}) }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw await errorFrom(res);
    try {
      const body = (await res.json()) as { id?: unknown };
      if (typeof body?.id === "string") return body.id;
    } catch {
      // The message was accepted. Only a held message needs its id.
    }
  }

  async cancel(id: string): Promise<void> {
    const res = await fetch(`https://api.resend.com/emails/${encodeURIComponent(id)}/cancel`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.apiKey}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw await errorFrom(res);
  }
}

async function errorFrom(res: Response): Promise<EmailError> {
  let reason = "";
  try {
    const body = (await res.json()) as { name?: unknown };
    if (typeof body?.name === "string") reason = body.name.slice(0, 60);
  } catch {
    // The body is only used for the log line.
  }
  return new EmailError(res.status, reason);
}

/** Used when email is not configured. Records that a message was skipped, never its address or content. */
export class SkippedNotifier implements Notifier {
  async send(): Promise<void> {
    console.info(JSON.stringify({ level: "info", msg: "notification skipped, email not configured" }));
  }
}

/**
 * The address emails go out from. Resend refuses a sender whose domain it has not verified, so EMAIL_FROM is used only
 * when it is on the verified domain (RESEND_EMAIL_DOMAIN, set by the Resend integration). Otherwise the emails go out
 * as Gharmatch from that verified domain, so a mistyped EMAIL_FROM cannot stop every email.
 */
export function senderAddress(from = process.env.EMAIL_FROM, verified = process.env.RESEND_EMAIL_DOMAIN): string | undefined {
  const f = from?.trim();
  const v = verified?.trim().toLowerCase();
  if (f && (!v || domainOf(f) === v)) return f;
  return v ? `Gharmatch <notifications@${v}>` : undefined;
}

export function getNotifier(): Notifier {
  const key = process.env.RESEND_API_KEY?.trim();
  const from = senderAddress();
  // Replies go to the grievance inbox, which someone reads, rather than to an address nobody checks.
  const replyTo = process.env.NEXT_PUBLIC_GRIEVANCE_EMAIL?.trim() || undefined;
  return key && from ? new ResendNotifier(key, from, replyTo) : new SkippedNotifier();
}

export type SendResult = "sent" | "failed" | "stop";

/**
 * Like safeSend, but says whether further messages are worth trying. "stop" means every message would fail the same
 * way: the key is refused (401, 403) or the rate or quota is used up (429). Never throws.
 */
export async function trySend(n: Notifier, to: string, subject: string, text: string, sendAt?: Date): Promise<SendResult> {
  try {
    await n.send(to, subject, text, sendAt);
    return "sent";
  } catch (e) {
    const status = e instanceof EmailError ? e.status : undefined;
    const reason = e instanceof EmailError ? e.reason : e instanceof Error ? e.name : "unknown";
    console.error(JSON.stringify({ level: "error", msg: "notification failed", status, reason }));
    return status === 401 || status === 403 || status === 429 ? "stop" : "failed";
  }
}

/**
 * A notification must never break the action that caused it. Returns false on any failure (Resend down, timeout,
 * quota used up, bad key) and logs why, without the address or the message.
 */
export async function safeSend(n: Notifier, to: string, subject: string, text: string, sendAt?: Date): Promise<boolean> {
  return (await trySend(n, to, subject, text, sendAt)) === "sent";
}

/** The domain part of a sender such as `Gharmatch <alerts@mail.example.com>`. */
export function domainOf(from: string | undefined): string | undefined {
  const m = from?.match(/@([^\s>]+)\s*>?\s*$/);
  return m?.[1]?.toLowerCase();
}
