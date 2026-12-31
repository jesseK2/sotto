import { FREE_SESSION_MINUTES, FREE_TRIALS } from "./plans";

/**
 * Transactional email through Resend (https://resend.com).
 *
 * Sends over plain fetch so it works on both Node and Cloudflare Workers.
 * Email is best-effort: a missing key, network error or provider error is
 * logged and never blocks signup, login or a password change.
 *
 * Environment:
 *   RESEND_API_KEY   required to actually send
 *   EMAIL_FROM       e.g. "Sotto <hello@yourdomain.com>" (default: Resend test sender)
 *   APP_URL          public site URL used in links (default: production site)
 */

const RESEND_ENDPOINT =
  (process.env.RESEND_API_BASE || "https://api.resend.com").replace(/\/$/, "") +
  "/emails";
const CONTACT_EMAIL = process.env.PRIVACY_EMAIL || "pozoude@gmail.com";

export function appUrl(): string {
  return (process.env.APP_URL || "https://sotto-ymtx2f.freebuff.site").replace(
    /\/$/,
    "",
  );
}

function fromAddress(): string {
  return process.env.EMAIL_FROM || "Sotto <onboarding@resend.dev>";
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

type EmailInput = {
  to: string;
  subject: string;
  html: string;
  text: string;
};

export async function sendEmail(input: EmailInput): Promise<boolean> {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    console.warn("email skipped: RESEND_API_KEY is not set");
    return false;
  }
  try {
    const res = await fetch(RESEND_ENDPOINT, {
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        from: fromAddress(),
        to: [input.to],
        subject: input.subject,
        html: input.html,
        text: input.text,
        reply_to: CONTACT_EMAIL,
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.error("email send failed:", res.status, body.slice(0, 300));
      return false;
    }
    return true;
  } catch (err) {
    console.error("email send error:", err);
    return false;
  }
}

/* --------------------------------------------------------------- layout */

function layout(opts: {
  preheader: string;
  heading: string;
  /** Inner HTML for the card body, already escaped by the caller. */
  bodyHtml: string;
  cta?: { label: string; href: string };
  footerNote: string;
}): string {
  const esc = escapeHtml;
  const button = opts.cta
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0 8px">
        <tr><td style="border-radius:8px;background:#111827">
          <a href="${esc(opts.cta.href)}" style="display:inline-block;padding:12px 22px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px">${esc(opts.cta.label)}</a>
        </td></tr>
      </table>`
    : "";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${esc(opts.heading)}</title>
</head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(opts.preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:32px 16px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
        <tr><td style="padding:0 4px 16px;font-size:18px;font-weight:700;letter-spacing:-0.01em;color:#111827">
          Sotto
        </td></tr>
        <tr><td style="background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:32px 28px">
          <h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;font-weight:700;color:#111827">${esc(opts.heading)}</h1>
          ${opts.bodyHtml}
          ${button}
        </td></tr>
        <tr><td style="padding:16px 4px 0;font-size:12px;line-height:1.6;color:#6b7280">
          ${esc(opts.footerNote)}<br />
          Questions? Email <a href="mailto:${esc(CONTACT_EMAIL)}" style="color:#374151">${esc(CONTACT_EMAIL)}</a>.<br />
          <a href="${esc(appUrl())}/privacy" style="color:#374151">Privacy policy</a>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

const P = 'style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#374151"';
const LI = 'style="margin:0 0 8px;font-size:15px;line-height:1.6;color:#374151"';

/* ------------------------------------------------------------- requests */

export type RequestDetails = {
  ip: string;
  device: string;
  location: string;
  when: string;
};

/** Reads what the edge/proxy tells us about the request, for login alerts. */
export function requestDetails(req: Request): RequestDetails {
  const h = req.headers;
  const forwarded = h.get("x-forwarded-for") || "";
  const ip = (
    h.get("cf-connecting-ip") ||
    forwarded.split(",")[0] ||
    ""
  ).trim();
  const ua = h.get("user-agent") || "";
  const country = decodeURIComponent(h.get("cf-ipcountry") || "").trim();
  const city = decodeURIComponent(h.get("cf-ipcity") || "").trim();
  const location =
    [city, country].filter(Boolean).join(", ") || "Not available";
  return {
    ip: ip || "Not available",
    device: describeDevice(ua),
    location,
    when: new Date().toUTCString(),
  };
}

function describeDevice(ua: string): string {
  if (!ua) return "Unknown device";
  let browser = "A browser";
  if (/Edg\//.test(ua)) browser = "Edge";
  else if (/OPR\//.test(ua)) browser = "Opera";
  else if (/Chrome\//.test(ua)) browser = "Chrome";
  else if (/Firefox\//.test(ua)) browser = "Firefox";
  else if (/Safari\//.test(ua)) browser = "Safari";
  else if (/curl|node|python/i.test(ua)) browser = "An app";
  let os = "";
  if (/Windows/.test(ua)) os = "Windows";
  else if (/Android/.test(ua)) os = "Android";
  else if (/iPhone|iPad|iPod/.test(ua)) os = "iOS";
  else if (/Mac OS X|Macintosh/.test(ua)) os = "macOS";
  else if (/Linux/.test(ua)) os = "Linux";
  return os ? `${browser} on ${os}` : browser;
}

/* ------------------------------------------------------------- templates */

function detailRows(rows: [string, string][]): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden">
    ${rows
      .map(
        ([label, value], i) => `<tr>
          <td style="padding:10px 14px;font-size:13px;color:#6b7280;${i ? "border-top:1px solid #e5e7eb;" : ""}width:38%">${escapeHtml(label)}</td>
          <td style="padding:10px 14px;font-size:13px;color:#111827;font-weight:600;${i ? "border-top:1px solid #e5e7eb;" : ""}word-break:break-word">${escapeHtml(value)}</td>
        </tr>`,
      )
      .join("")}
  </table>`;
}

export async function sendWelcomeEmail(email: string): Promise<boolean> {
  const url = appUrl();
  const bodyHtml = `
    <p ${P}>Your Sotto account is ready. You signed up with <strong>${escapeHtml(email)}</strong>.</p>
    <p ${P}>Your free plan includes:</p>
    <ul style="margin:0 0 14px;padding-left:20px">
      <li ${LI}>${FREE_TRIALS} free calls, ${FREE_SESSION_MINUTES} minutes each</li>
      <li ${LI}>Suggested answers in your browser while you speak</li>
      <li ${LI}>Transcript and notes you can review later</li>
      <li ${LI}>No card needed</li>
    </ul>
    <p ${P}>To start:</p>
    <ol style="margin:0 0 14px;padding-left:20px">
      <li ${LI}>Open your dashboard and create a call session.</li>
      <li ${LI}>Paste the job description or the context for the call.</li>
      <li ${LI}>Press <strong>Start listening</strong> when the call begins.</li>
    </ol>
    <p ${P}>Your audio is never stored. You can delete any session, document or your whole account from the dashboard at any time.</p>`;
  const text = [
    "Welcome to Sotto",
    "",
    `Your Sotto account is ready. You signed up with ${email}.`,
    "",
    "Your free plan includes:",
    `- ${FREE_TRIALS} free calls, ${FREE_SESSION_MINUTES} minutes each`,
    "- Suggested answers in your browser while you speak",
    "- Transcript and notes you can review later",
    "- No card needed",
    "",
    "To start:",
    `1. Open your dashboard: ${url}/dashboard`,
    "2. Paste the job description or the context for the call.",
    "3. Press Start listening when the call begins.",
    "",
    "Your audio is never stored. You can delete any session, document or your whole account from the dashboard at any time.",
    "",
    `Privacy policy: ${url}/privacy`,
    `Questions? Email ${CONTACT_EMAIL}`,
  ].join("\n");
  return sendEmail({
    to: email,
    subject: "Welcome to Sotto — your free calls are ready",
    html: layout({
      preheader: `${FREE_TRIALS} free calls, ${FREE_SESSION_MINUTES} minutes each. No card needed.`,
      heading: "Welcome to Sotto",
      bodyHtml,
      cta: { label: "Open your dashboard", href: `${url}/dashboard` },
      footerNote:
        "You received this email because you created a Sotto account with this address.",
    }),
    text,
  });
}

export async function sendLoginAlertEmail(
  email: string,
  details: RequestDetails,
): Promise<boolean> {
  const url = appUrl();
  const rows: [string, string][] = [
    ["When (UTC)", details.when],
    ["Device", details.device],
    ["IP address", details.ip],
    ["Approximate location", details.location],
  ];
  const bodyHtml = `
    <p ${P}>Your Sotto account was just signed in to. Here are the details:</p>
    ${detailRows(rows)}
    <p ${P}>If this was you, no action is needed.</p>
    <p ${P}><strong>If this was not you,</strong> reset your password now and email <a href="mailto:${escapeHtml(CONTACT_EMAIL)}" style="color:#111827">${escapeHtml(CONTACT_EMAIL)}</a> so we can secure the account.</p>`;
  const text = [
    "New sign-in to your Sotto account",
    "",
    "Your Sotto account was just signed in to.",
    ...rows.map(([k, v]) => `${k}: ${v}`),
    "",
    "If this was you, no action is needed.",
    "If this was not you, reset your password now:",
    `${url}/forgot-password`,
    `Then email ${CONTACT_EMAIL} so we can secure the account.`,
    "",
    `Privacy policy: ${url}/privacy`,
  ].join("\n");
  return sendEmail({
    to: email,
    subject: "New sign-in to your Sotto account",
    html: layout({
      preheader: `New sign-in from ${details.device} (${details.location}).`,
      heading: "New sign-in to your Sotto account",
      bodyHtml,
      cta: { label: "Reset password", href: `${url}/forgot-password` },
      footerNote:
        "You received this security email because someone signed in to your Sotto account.",
    }),
    text,
  });
}

export async function sendPasswordChangedEmail(
  email: string,
  details: RequestDetails,
): Promise<boolean> {
  const url = appUrl();
  const rows: [string, string][] = [
    ["When (UTC)", details.when],
    ["Device", details.device],
    ["IP address", details.ip],
  ];
  const bodyHtml = `
    <p ${P}>Your Sotto password was changed.</p>
    ${detailRows(rows)}
    <p ${P}>If you did this, no action is needed. You can sign in with your new password.</p>
    <p ${P}><strong>If you did not do this,</strong> change your password again now and email <a href="mailto:${escapeHtml(CONTACT_EMAIL)}" style="color:#111827">${escapeHtml(CONTACT_EMAIL)}</a> so we can secure the account.</p>`;
  const text = [
    "Your Sotto password was changed",
    "",
    ...rows.map(([k, v]) => `${k}: ${v}`),
    "",
    "If you did this, no action is needed.",
    "If you did not, change your password again now:",
    `${url}/forgot-password`,
    `Then email ${CONTACT_EMAIL} so we can secure the account.`,
    "",
    `Privacy policy: ${url}/privacy`,
  ].join("\n");
  return sendEmail({
    to: email,
    subject: "Your Sotto password was changed",
    html: layout({
      preheader: "Your account password was changed.",
      heading: "Your Sotto password was changed",
      bodyHtml,
      cta: { label: "Reset password", href: `${url}/forgot-password` },
      footerNote:
        "You received this security email because the password on your Sotto account changed.",
    }),
    text,
  });
}
