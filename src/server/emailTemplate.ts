/**
 * Turns a plain-text notification into Gharmatch's branded HTML email. The plain text stays the source of truth and is
 * sent alongside, so nothing depends on the HTML rendering. Colours and fonts follow globals.css. Mail apps that load
 * web fonts (Apple Mail, iOS) show Bricolage Grotesque and Manrope; the rest, Gmail included, use Helvetica or Arial.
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
const FONTS = "https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600&family=Manrope:wght@400;600;700&display=swap";

const URL_LINE = /^(.{1,40}?):\s*(https?:\/\/\S+)$/;
const FIELD_LINE = /^([A-Z][A-Za-z ]{1,14}):\s+(\S.{0,120})$/;

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** True for the alerts that go to the team rather than to members. */
export function isForTeam(subject: string): boolean {
  return /awaits your review/i.test(subject);
}

/** The small label above the heading: what kind of message this is. */
export function kickerFor(subject: string): string {
  if (/test/i.test(subject)) return "Test message";
  if (isForTeam(subject)) return "For the Gharmatch team";
  if (/report|appeal/i.test(subject)) return "Safety and trust";
  if (/rules|reminder/i.test(subject)) return "House rules";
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

const LABEL = `font-family:${SANS};font-size:11px;font-weight:600;letter-spacing:.16em;text-transform:uppercase`;

function button(label: string, href: string): string {
  return `<table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" style="margin:12px auto 28px"><tr><td align="center" style="border-radius:999px;background:${C.lamp}"><a href="${escapeHtml(href)}" style="display:inline-block;padding:14px 30px;font-family:${SANS};font-size:14px;font-weight:700;line-height:1;letter-spacing:.01em;color:${C.void};text-decoration:none;border-radius:999px">${escapeHtml(label)}</a></td></tr></table>`;
}

function renderBlock(b: Block, onlyLinkBlock: boolean): string {
  const p = `margin:0 0 18px;font-family:${SANS};font-size:15px;line-height:1.75;color:${C.soft}`;
  switch (b.kind) {
    case "para":
      return `<p style="${p}">${escapeHtml(b.text)}</p>`;
    case "list":
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px">${b.items
        .map(
          (i) =>
            `<tr><td valign="top" width="18" style="padding:0 0 10px;font-family:${SANS};font-size:15px;line-height:1.75;color:${C.lamp}">&middot;</td><td style="padding:0 0 10px;font-family:${SANS};font-size:15px;line-height:1.75;color:${C.soft}">${escapeHtml(i)}</td></tr>`,
        )
        .join("")}</table>`;
    case "fields":
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 24px;border-top:1px solid ${C.line}">${b.rows
        .map(
          ([k, v]) =>
            `<tr><td valign="top" style="padding:13px 0;border-bottom:1px solid ${C.line};${LABEL};color:${C.faint}">${escapeHtml(k)}</td><td valign="top" align="right" style="padding:13px 0 13px 16px;border-bottom:1px solid ${C.line};font-family:${SANS};font-size:14px;font-weight:600;line-height:1.5;color:${C.text};word-break:break-word">${escapeHtml(v)}</td></tr>`,
        )
        .join("")}</table>`;
    case "links":
      if (onlyLinkBlock && b.links.length === 1 && b.links[0]) return button(b.links[0][0], b.links[0][1]);
      return `<p style="${p};text-align:center">${b.links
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
  const team = isForTeam(subject);
  const why = team
    ? "You are receiving this message as a member of the Gharmatch team."
    : "You are receiving this message because it concerns your Gharmatch account.";
  const signoff = team
    ? ""
    : `<p style="margin:10px 0 0;font-family:${SANS};font-size:14px;line-height:1.7;color:${C.soft};text-align:center">Yours faithfully,<br><span style="font-family:${DISPLAY};font-size:16px;font-weight:600;letter-spacing:-.02em;color:${C.text}">The Gharmatch Team</span></p>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="supported-color-schemes" content="dark">
<title>${escapeHtml(subject)}</title>
<link rel="stylesheet" href="${FONTS}">
</head>
<body style="margin:0;padding:0;background:${C.void}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${C.void}">${escapeHtml(preheader?.kind === "para" ? preheader.text : subject)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.void}">
<tr><td align="center" style="padding:40px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:540px">
<tr><td align="center" style="padding:0 0 28px">
<a href="${escapeHtml(base)}" style="text-decoration:none"><img src="${escapeHtml(base)}/apple-icon.png" width="44" height="44" alt="Gharmatch" style="display:block;margin:0 auto 12px;border:0;border-radius:10px"><span style="font-family:${DISPLAY};font-size:22px;font-weight:600;letter-spacing:-.04em;color:${C.text}">Gharmatch</span></a>
</td></tr>
<tr><td style="background:${C.surface};border:1px solid ${C.line};border-radius:8px;padding:40px 36px 36px">
<p style="margin:0 0 14px;${LABEL};color:${C.lamp};text-align:center">${escapeHtml(kickerFor(subject))}</p>
<h1 style="margin:0;font-family:${DISPLAY};font-size:28px;line-height:1.15;font-weight:600;letter-spacing:-.035em;color:${C.text};text-align:center">${escapeHtml(subject)}</h1>
<table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" style="margin:22px auto 28px"><tr><td width="40" height="1" style="width:40px;height:1px;line-height:1px;font-size:1px;background:${C.lamp}">&nbsp;</td></tr></table>
${body}
${signoff}
</td></tr>
<tr><td align="center" style="padding:26px 12px 0;font-family:${SANS};font-size:12px;line-height:1.8;color:${C.faint};text-align:center">
Gharmatch &middot; Homes to let in Ahmedabad and Gandhinagar<br>
${why}<br>
<a href="${escapeHtml(base)}" style="color:${C.faint};text-decoration:underline">${escapeHtml(base.replace(/^https?:\/\//, ""))}</a>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}
