import { AwsClient } from "aws4fetch";

export interface PhotoStorage {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  remove(key: string): Promise<void>;
  urlFor(key: string): string;
}

/** Why storage refused or could not be reached. Holds only a status and a short code, so it is safe to log. */
export class StorageError extends Error {
  constructor(
    readonly status: number | null,
    readonly code: string,
  ) {
    super(`Storage upload failed (${status ?? "no reply"}, ${code})`);
    this.name = "StorageError";
  }
}

/** A short code such as "SignatureDoesNotMatch" or "ENOTFOUND". Anything else could carry private text. */
export const safeCode = (value: unknown) => (typeof value === "string" && /^[A-Za-z0-9_]{1,64}$/.test(value) ? value : "unknown");

/** Values pasted into a hosting dashboard often arrive with quotes, spaces or a line break around them. */
export const cleanSetting = (value: string | undefined) => (value ?? "").trim().replace(/^(["'])(.*)\1$/, "$2").trim();

/** Accepts the bare account id, or the whole storage address pasted in its place. */
export const cleanAccountId = (value: string | undefined) =>
  cleanSetting(value).replace(/^https?:\/\//i, "").replace(/\.r2\.cloudflarestorage\.com.*$/i, "");

/** Cloudflare R2 through its S3-compatible API. Public reads go through the bucket's public URL. */
export class R2Storage implements PhotoStorage {
  private readonly client: AwsClient;
  private readonly base: string;

  constructor(
    accountId: string,
    accessKeyId: string,
    secretAccessKey: string,
    private readonly bucket: string,
    private readonly publicBase: string,
  ) {
    this.client = new AwsClient({ accessKeyId, secretAccessKey, service: "s3", region: "auto" });
    this.base = `https://${accountId}.r2.cloudflarestorage.com/${bucket}`;
  }

  async put(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    const body = bytes.slice().buffer as ArrayBuffer;
    const init = { method: "PUT", body, headers: { "Content-Type": contentType, "Cache-Control": "public, max-age=31536000, immutable" } };
    let res: Response;
    try {
      // Sign first, then send the plain bytes ourselves. The client's own fetch wraps them in a Request, which turns
      // the body into a stream; inside the Next.js server that is sent without its size, and R2 refuses larger
      // photos with 411 MissingContentLength.
      const signed = await this.client.sign(`${this.base}/${key}`, init);
      res = await fetch(signed.url, { method: "PUT", headers: signed.headers, body });
    } catch (e) {
      const cause = e instanceof Error ? (e.cause as { code?: unknown } | undefined) : undefined;
      throw new StorageError(null, safeCode(cause?.code ?? (e as Error)?.name));
    }
    if (!res.ok) {
      const reply = await res.text().catch(() => "");
      throw new StorageError(res.status, safeCode(reply.match(/<Code>([^<]*)<\/Code>/)?.[1]));
    }
  }

  async remove(key: string): Promise<void> {
    const res = await this.client.fetch(`${this.base}/${key}`, { method: "DELETE" });
    if (!res.ok && res.status !== 404) throw new Error(`Storage delete failed with status ${res.status}`);
  }

  urlFor(key: string): string {
    return `${this.publicBase.replace(/\/$/, "")}/${key}`;
  }
}

let cached: PhotoStorage | null | undefined;

/** Null when R2 is not configured, so the rest of the site keeps working without photos. */
export function getStorage(): PhotoStorage | null {
  if (cached !== undefined) return cached;
  const e = process.env;
  const account = cleanAccountId(e.R2_ACCOUNT_ID);
  const [keyId, secret, bucket, publicBase] = [e.R2_ACCESS_KEY_ID, e.R2_SECRET_ACCESS_KEY, e.R2_BUCKET, e.R2_PUBLIC_BASE_URL].map(cleanSetting) as [string, string, string, string];
  cached = account && keyId && secret && bucket && publicBase ? new R2Storage(account, keyId, secret, bucket, publicBase) : null;
  return cached;
}

/** Turns stored keys into public URLs. Returns an empty list when storage is not configured. */
export function photoUrls(keys: string[]): string[] {
  const s = getStorage();
  return s ? keys.map((k) => s.urlFor(k)) : [];
}
