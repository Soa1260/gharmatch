import { afterEach, describe, expect, it, vi } from "vitest";
import { R2Storage, StorageError, cleanAccountId, cleanSetting, safeCode } from "./storage";

const SECRET = "secret-value-that-must-not-appear";
const storage = () => new R2Storage("0123456789abcdef0123456789abcdef", "key-id", SECRET, "photos", "https://pub.example.test/");
const bytes = new Uint8Array([0xff, 0xd8, 0xff]);

afterEach(() => vi.unstubAllGlobals());

describe("pasted settings", () => {
  it("drops quotes, spaces and line breaks around a value", () => {
    for (const pasted of ['"abc123"', "'abc123'", "  abc123\n", ' "abc123" \r\n']) expect(cleanSetting(pasted)).toBe("abc123");
    expect(cleanSetting(undefined)).toBe("");
  });

  it("leaves a value with a quote on only one side alone", () => {
    expect(cleanSetting('abc"')).toBe('abc"');
  });

  it("accepts the whole storage address where the account id belongs", () => {
    expect(cleanAccountId("https://abc123.r2.cloudflarestorage.com/photos")).toBe("abc123");
    expect(cleanAccountId("abc123")).toBe("abc123");
  });
});

describe("an upload", () => {
  it("hands over a signed address and the plain bytes, so the size goes with them", async () => {
    const calls: Array<[unknown, RequestInit | undefined]> = [];
    vi.stubGlobal("fetch", async (input: unknown, init?: RequestInit) => {
      calls.push([input, init]);
      return new Response(null, { status: 200 });
    });
    await storage().put("a.jpg", bytes, "image/jpeg");
    expect(calls).toHaveLength(1);
    const [input, init] = calls[0]!;
    // A Request object here would turn the body into a stream, which R2 refuses.
    expect(typeof input).toBe("string");
    expect(init?.body).toBeInstanceOf(ArrayBuffer);
    expect((init?.body as ArrayBuffer).byteLength).toBe(bytes.length);
    expect(new Headers(init?.headers).get("authorization")).toContain("AWS4-HMAC-SHA256");
    expect(new Headers(init?.headers).get("content-type")).toBe("image/jpeg");
  });
});

describe("a failed upload", () => {
  it("keeps the status and the service's error code, and nothing else from the reply", async () => {
    vi.stubGlobal("fetch", async () => new Response(`<Error><Code>SignatureDoesNotMatch</Code><Message>${SECRET}</Message></Error>`, { status: 403 }));
    const failure = await storage().put("a.jpg", bytes, "image/jpeg").catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(StorageError);
    expect(failure).toMatchObject({ status: 403, code: "SignatureDoesNotMatch" });
    expect(String((failure as Error).message)).not.toContain(SECRET);
  });

  it("says why the service could not be reached", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } });
    });
    await expect(storage().put("a.jpg", bytes, "image/jpeg")).rejects.toMatchObject({ status: null, code: "ENOTFOUND" });
  });

  it("never passes free text through as a code", () => {
    expect(safeCode("NoSuchBucket")).toBe("NoSuchBucket");
    for (const value of ["someone@example.test", "two words", "x".repeat(65), 42, undefined]) expect(safeCode(value)).toBe("unknown");
  });
});
