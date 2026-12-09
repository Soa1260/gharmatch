import { afterEach, describe, expect, it, vi } from "vitest";
import { EmailError, ResendNotifier, SkippedNotifier, getNotifier, safeSend, trySend } from "./notify";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function answer(status: number, body: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
}

describe("email", () => {
  it("skips email when the key or the sender is missing", () => {
    vi.stubEnv("RESEND_EMAIL_DOMAIN", "");
    vi.stubEnv("RESEND_API_KEY", "");
    vi.stubEnv("EMAIL_FROM", "Gharmatch <alerts@example.com>");
    expect(getNotifier()).toBeInstanceOf(SkippedNotifier);
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("EMAIL_FROM", " ");
    expect(getNotifier()).toBeInstanceOf(SkippedNotifier);
    vi.stubEnv("EMAIL_FROM", "Gharmatch <alerts@example.com>");
    expect(getNotifier()).toBeInstanceOf(ResendNotifier);
  });

  it("sends one plain message to Resend", async () => {
    const fetch = answer(200, { id: "abc" });
    vi.stubGlobal("fetch", fetch);
    expect(await safeSend(new ResendNotifier("re_test", "Gharmatch <a@example.com>"), "delivered@resend.dev", "Hi", "Body")).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect(JSON.parse(String(init.body))).toEqual({ from: "Gharmatch <a@example.com>", to: "delivered@resend.dev", subject: "Hi", text: "Body", html: expect.stringContaining("<h1") });
  });

  it("never throws when Resend refuses, is down or times out, and never logs the address", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const n = new ResendNotifier("re_test", "Gharmatch <a@example.com>");
    const cases: Array<[ReturnType<typeof vi.fn>, string]> = [
      [answer(429, { name: "daily_quota_exceeded" }), "stop"],
      [answer(429, { name: "monthly_quota_exceeded" }), "stop"],
      [answer(401, { name: "missing_api_key" }), "stop"],
      [answer(403, { name: "validation_error" }), "stop"],
      [answer(422, { name: "validation_error" }), "failed"],
      [answer(500, { name: "internal_server_error" }), "failed"],
      [vi.fn(async () => new Response("not json", { status: 502 })), "failed"],
      [vi.fn(async () => { throw new TypeError("fetch failed"); }), "failed"],
      [vi.fn(async () => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); }), "failed"],
    ];
    for (const [fetch, expected] of cases) {
      vi.stubGlobal("fetch", fetch);
      expect(await trySend(n, "someone@example.com", "Hi", "Body")).toBe(expected);
      expect(await safeSend(n, "someone@example.com", "Hi", "Body")).toBe(false);
    }
    expect(JSON.stringify(log.mock.calls)).not.toContain("someone@example.com");
    expect(JSON.stringify(log.mock.calls)).toContain("daily_quota_exceeded");
  });

  it("knows a used-up quota", () => {
    expect(new EmailError(429, "daily_quota_exceeded").quotaHit).toBe(true);
    expect(new EmailError(429, "rate_limit_exceeded").quotaHit).toBe(false);
  });
});

describe("senderAddress", () => {
  it("keeps EMAIL_FROM when it is on the verified domain, or when no domain is known", async () => {
    const { senderAddress } = await import("./notify");
    expect(senderAddress("Gharmatch <a@gharmatch.space>", "gharmatch.space")).toBe("Gharmatch <a@gharmatch.space>");
    expect(senderAddress("a@x.com", undefined)).toBe("a@x.com");
  });
  it("falls back to the verified domain when EMAIL_FROM is on another one or missing", async () => {
    const { senderAddress } = await import("./notify");
    expect(senderAddress("a@gmail.com", "Mail.Gharmatch.space")).toBe("Gharmatch <notifications@mail.gharmatch.space>");
    expect(senderAddress(undefined, "gharmatch.space")).toBe("Gharmatch <notifications@gharmatch.space>");
    expect(senderAddress(undefined, undefined)).toBeUndefined();
  });
});
