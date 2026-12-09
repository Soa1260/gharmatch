import { describe, expect, it } from "vitest";
import { escapeHtml, kickerFor, renderEmail } from "./emailTemplate";

describe("renderEmail", () => {
  it("escapes everything that comes from users", () => {
    const html = renderEmail("Report <script>", 'Reason: <img src=x onerror="alert(1)">\nDetails: a & b');
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("a &amp; b");
  });

  it("turns one link line into a button and keeps several as links", () => {
    const one = renderEmail("A decision on your report", "We looked at it.\nOpen your report: https://gharmatch.space/me");
    expect(one).toContain('href="https://gharmatch.space/me"');
    expect(one).toContain(">Open your report</a>");
    const two = renderEmail("New report", "Open: https://gharmatch.space/a\nAdmin: https://gharmatch.space/b");
    expect(two).not.toContain("padding:14px 30px");
    expect(two).toContain('href="https://gharmatch.space/b"');
  });

  it("does not link a javascript: url", () => {
    const html = renderEmail("x", "Open: javascript:alert(1)");
    expect(html).not.toContain('href="javascript');
  });

  it("uses the site address for the logo and footer", () => {
    const html = renderEmail("x", "hello", "https://example.test/");
    expect(html).toContain('src="https://example.test/apple-icon.png"');
    expect(html).toContain(">example.test<");
  });

  it("labels the message by its subject", () => {
    expect(kickerFor("Urgent: A report awaits your review")).toBe("For the Gharmatch team");
    expect(kickerFor("A decision on your appeal")).toBe("Safety and trust");
    expect(kickerFor("A test of Gharmatch correspondence")).toBe("Test message");
    expect(kickerFor("A reminder of the Gharmatch house rules")).toBe("House rules");
  });

  it("escapes quotes", () => {
    expect(escapeHtml(`"'`)).toBe("&quot;&#39;");
  });
});
