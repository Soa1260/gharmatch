/**
 * Turns a plain-text notification into Gharmatch's branded HTML email. The plain text stays the source of truth and is
 * sent alongside, so nothing depends on the HTML rendering. Colours follow globals.css: void, surface, line, text,
 * soft and lamp. Web fonts rarely load in mail clients, so every font has a plain fallback.
 */

const C = {
  void: "#060709",
  surface: "#0d0f12",
  line: "#20242a",
  text: "#eef0f2",
  soft: "#a3a9b1",
  faint: "#7e858f",
  lamp: "#f0b56e",
};
const DISPLAY = "'Bricolage Grotesque','Helvetica Neue',Helvetica,Arial,sans-serif";
const SANS = "Manrope,'Helvetica Neue',Helvetica,Arial,sans-serif";
const MONO = "'DM Mono',ui-monospace,Menlo,Consolas,monospace";

const URL_LINE = /^(.{1,40}?):\s*(https?:\/\/\S+)$/;
const FIELD_LINE = /^([A-Z][A-Za-z ]{1,14}):\s+(\S.{0,120})$/;

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** The small label in the header: what kind of message this is. */
export function kickerFor(subject: string): string {
  if (/test/i.test(subject)) return "Test";
  if (/report|appeal/i.test(subject)) return "Safety";
  if (/reminder/i.test(subject)) return "Service notice";
  return "Gharmatch";
}

type Block =
  | { kind: "para"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "fields"; rows: Array<[string, string]> }
  | { kind: "links"; links: Array<[string, string]> };

function blocks(text: string): Block[] {
  const out: Block[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const last = out[out.length - 1];
    const url = URL_LINE.exec(line);
    if (url) {
      const link: [string, string] = [url[1] ?? "", url[2] ?? ""];
      if (last?.kind === "links") last.links.push(link);
      else out.push({ kind: "links", links: [link] });
      continue;
    }
    if (line.startsWith("- ")) {
      if (last?.kind === "list") last.items.push(line.slice(2));
      else out.push({ kind: "list", items: [line.slice(2)] });
      continue;
    }
    const field = FIELD_LINE.exec(line);
    const value = field?.[2];
    if (field && value && !value.includes(". ")) {
      const row: [string, string] = [field[1] ?? "", value];
      if (last?.kind === "fields") last.rows.push(row);
      else out.push({ kind: "fields", rows: [row] });
      continue;
    }
    out.push({ kind: "para", text: line });
  }
  return out;
}

function button(label: string, href: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 4px"><tr><td style="border-radius:999px;background:${C.lamp}"><a href="${escapeHtml(href)}" style="display:inline-block;padding:12px 22px;font-family:${SANS};font-size:14px;font-weight:700;line-height:1;color:${C.void};text-decoration:none;border-radius:999px">${escapeHtml(label)} &rarr;</a></td></tr></table>`;
}

function renderBlock(b: Block, onlyLinkBlock: boolean): string {
  const p = `margin:0 0 16px;font-family:${SANS};font-size:15px;line-height:1.6;color:${C.soft}`;
  switch (b.kind) {
    case "para":
      return `<p style="${p}">${escapeHtml(b.text)}</p>`;
    case "list":
      return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px">${b.items
        .map(
          (i) =>
            `<tr><td valign="top" style="padding:0 10px 8px 0;font-family:${MONO};font-size:13px;line-height:1.6;color:${C.lamp}">&mdash;</td><td style="padding:0 0 8px;font-family:${SANS};font-size:15px;line-height:1.6;color:${C.soft}">${escapeHtml(i)}</td></tr>`,
        )
        .join("")}</table>`;
    case "fields":
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px;border-top:1px solid ${C.line}">${b.rows
        .map(
          ([k, v]) =>
            `<tr><td valign="top" width="110" style="padding:10px 12px 10px 0;border-bottom:1px solid ${C.line};font-family:${MONO};font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:${C.faint}">${escapeHtml(k)}</td><td style="padding:10px 0;border-bottom:1px solid ${C.line};font-family:${MONO};font-size:13px;line-height:1.5;color:${C.text};word-break:break-word">${escapeHtml(v)}</td></tr>`,
        )
        .join("")}</table>`;
    case "links":
      if (onlyLinkBlock && b.links.length === 1 && b.links[0]) return button(b.links[0][0], b.links[0][1]);
      return `<p style="${p}">${b.links
        .map(([label, href]) => `<a href="${escapeHtml(href)}" style="color:${C.lamp};text-decoration:underline">${escapeHtml(label)}</a>`)
        .join(`<span style="color:${C.faint}">&nbsp;&nbsp;&middot;&nbsp;&nbsp;</span>`)}</p>`;
  }
}

export function renderEmail(subject: string, text: string, site = process.env.NEXT_PUBLIC_SITE_URL ?? "https://gharmatch.space"): string {
  const base = site.replace(/\/+$/, "");
  const parts = blocks(text);
  const linkBlocks = parts.filter((b) => b.kind === "links").length;
  const preheader = parts.find((b) => b.kind === "para");
  const body = parts.map((b) => renderBlock(b, linkBlocks === 1)).join("");
  const kicker = kickerFor(subject);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark light">
<meta name="supported-color-schemes" content="dark light">
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background:${C.void}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${C.void}">${escapeHtml(preheader?.kind === "para" ? preheader.text : subject)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.void}">
<tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px">
<tr><td style="padding:0 4px 18px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="middle"><a href="${escapeHtml(base)}" style="text-decoration:none"><img src="${escapeHtml(base)}/apple-icon.png" width="28" height="28" alt="" style="display:inline-block;vertical-align:middle;border:0;border-radius:6px"><span style="display:inline-block;vertical-align:middle;padding-left:10px;font-family:${DISPLAY};font-size:18px;font-weight:600;letter-spacing:-.01em;color:${C.text}">Gharmatch</span></a></td>
<td valign="middle" align="right" style="font-family:${MONO};font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:${C.lamp}">${escapeHtml(kicker)}</td>
</tr></table>
</td></tr>
<tr><td style="background:${C.surface};border:1px solid ${C.line};border-radius:6px;padding:32px 28px 16px">
<h1 style="margin:0 0 20px;font-family:${DISPLAY};font-size:24px;line-height:1.25;font-weight:600;letter-spacing:-.015em;color:${C.text}">${escapeHtml(subject)}</h1>
${body}
</td></tr>
<tr><td style="padding:20px 4px 0;font-family:${MONO};font-size:11px;line-height:1.7;letter-spacing:.04em;color:${C.faint}">
Gharmatch &middot; rentals in Ahmedabad and Gandhinagar<br>
A service email about your account. Not marketing.<br>
<a href="${escapeHtml(base)}" style="color:${C.faint};text-decoration:underline">${escapeHtml(base.replace(/^https?:\/\//, ""))}</a>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}
