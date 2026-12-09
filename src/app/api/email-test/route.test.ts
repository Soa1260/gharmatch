import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { domainOf } from "@/server/notify";
import { GET } from "./route";

const TOKEN = "t".repeat(32);
const saved = { ...process.env };

beforeEach(() => {
  process.env.EMAIL_TEST_TOKEN = TOKEN;
  process.env.RESEND_API_KEY = "re_test";
  process.env.EMAIL_FROM = "Gharmatch <alerts@mail.example.com>";
  process.env.RESEND_EMAIL_DOMAIN = "mail.example.com";
  process.env.ADMIN_EMAILS = "boss@example.com, other@example.com";
});
afterEach(() => {
  process.env = { ...saved };
  vi.unstubAllGlobals();
});

const call = (q: string) => GET(new Request(`https://x.test/api/email-test?${q}`));

describe("email test route", () => {
  it("is hidden without the token, or when no token is set", async () => {
    expect((await call("to=resend")).status).toBe(404);
    expect((await call(`token=wrong&to=resend`)).status).toBe(404);
    delete process.env.EMAIL_TEST_TOKEN;
    expect((await call(`token=${TOKEN}&to=resend`)).status).toBe(404);
  });

  it("only mails the test inbox or the first admin, never an address from the request", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const r1 = await (await call(`token=${TOKEN}&to=resend`)).json();
    expect(r1).toMatchObject({ sent: true, setup: { hasKey: true, hasFrom: true, fromDomainMatchesVerified: true } });
    expect(JSON.parse(fetch.mock.calls[0]?.[1].body).to).toBe("delivered@resend.dev");
    await call(`token=${TOKEN}&to=admin`);
    expect(JSON.parse(fetch.mock.calls[1]?.[1].body).to).toBe("boss@example.com");
    const r3 = await (await call(`token=${TOKEN}&to=someone@evil.test`)).json();
    expect(r3.sent).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("reports a Resend refusal without throwing or printing the key", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ name: "validation_error" }), { status: 403 })));
    const res = await call(`token=${TOKEN}&to=resend`);
    const body = await res.text();
    expect(JSON.parse(body)).toMatchObject({ sent: false, status: 403, reason: "validation_error" });
    expect(body).not.toContain("re_test");
  });

  it("spots a sender on another domain and sends from the verified domain instead", async () => {
    process.env.EMAIL_FROM = "alerts@other.com";
    const fetch = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const r = await (await call(`token=${TOKEN}&to=resend`)).json();
    expect(r.setup).toMatchObject({ fromDomainMatchesVerified: false, usingVerifiedDomainSender: true });
    expect(JSON.parse(fetch.mock.calls[0]?.[1].body).from).toBe("Gharmatch <notifications@mail.example.com>");
    expect(domainOf("Name <a@B.com>")).toBe("b.com");
  });
});
