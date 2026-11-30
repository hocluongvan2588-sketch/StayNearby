import type { Locale } from '@/lib/i18n';

/**
 * Brand email layout for journey notifications.
 *
 * Rules: table-based, inline styles (works in Gmail/Outlook mobile), no icon
 * fonts, no emoji, no AI-styled gradients. Brand palette matches the site:
 * deep green #164E3F, warm paper #F7F4EC, ink #17221E, line #E5DFD3.
 */

export interface EmailFact {
  label: string;
  value: string;
}

export interface EmailAction {
  label: string;
  href: string;
  variant?: 'primary' | 'secondary';
}

export interface JourneyEmailInput {
  locale: Locale;
  preheader: string;
  headline: string;
  intro: string;
  facts?: EmailFact[];
  paragraphs?: string[];
  actions?: EmailAction[];
  note?: string;
  footerNote?: string;
  /** Optional list block (e.g. local suggestions). */
  listTitle?: string;
  list?: string[];
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function actionMarkup(action: EmailAction): string {
  const primary = action.variant !== 'secondary';
  const style = primary
    ? 'display:inline-block;padding:13px 22px;margin:0 8px 8px 0;border-radius:10px;background:#164E3F;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;'
    : 'display:inline-block;padding:12px 20px;margin:0 8px 8px 0;border-radius:10px;background:#ffffff;border:1px solid #164E3F;color:#164E3F;font-size:14px;font-weight:600;text-decoration:none;';
  return `<a href="${escapeHtml(action.href)}" style="${style}">${escapeHtml(action.label)}</a>`;
}

export function renderJourneyEmail(input: JourneyEmailInput): string {
  const facts = (input.facts ?? [])
    .map(
      (fact) => `
            <tr>
              <td style="padding:6px 0;color:#53635D;font-size:13px;width:44%;vertical-align:top;">${escapeHtml(fact.label)}</td>
              <td style="padding:6px 0;color:#17221E;font-size:13px;font-weight:600;">${escapeHtml(fact.value)}</td>
            </tr>`,
    )
    .join('');

  const paragraphs = (input.paragraphs ?? [])
    .map(
      (p) =>
        `<p style="margin:0 0 12px 0;color:#17221E;font-size:14px;line-height:1.6;">${escapeHtml(p)}</p>`,
    )
    .join('');

  const list = input.list?.length
    ? `<div style="margin:18px 0;padding:14px 16px;background:#F7F4EC;border-radius:10px;">
          ${
            input.listTitle
              ? `<div style="margin:0 0 8px 0;color:#17221E;font-size:13px;font-weight:700;">${escapeHtml(input.listTitle)}</div>`
              : ''
          }
          <ul style="margin:0;padding-left:18px;color:#17221E;font-size:13px;line-height:1.7;">
            ${input.list.map((item) => `<li style="margin-bottom:4px;">${escapeHtml(item)}</li>`).join('')}
          </ul>
        </div>`
    : '';

  const actions = input.actions?.length
    ? `<div style="margin:22px 0 6px 0;">${input.actions.map(actionMarkup).join('')}</div>`
    : '';

  const note = input.note
    ? `<p style="margin:14px 0 0 0;color:#53635D;font-size:12px;line-height:1.6;">${escapeHtml(input.note)}</p>`
    : '';

  const footerNote =
    input.footerNote ??
    (input.locale === 'vi'
      ? 'Email này được gửi vì bạn có một kỳ lưu trú đang hoạt động trên VietNomad Stays.'
      : 'You received this email because you have an active stay on VietNomad Stays.');

  const footerLinks =
    input.locale === 'vi'
      ? `<a href="{{APP}}/dashboard" style="color:#53635D;text-decoration:underline;">Chuyến đi của bạn</a> &nbsp;·&nbsp; <a href="{{APP}}/dashboard#notification-preferences" style="color:#53635D;text-decoration:underline;">Tùy chọn nhận thông báo</a>`
      : `<a href="{{APP}}/dashboard" style="color:#53635D;text-decoration:underline;">My trips</a> &nbsp;·&nbsp; <a href="{{APP}}/dashboard#notification-preferences" style="color:#53635D;text-decoration:underline;">Notification preferences</a>`;

  return `<!doctype html>
<html lang="${input.locale}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(input.headline)}</title>
  </head>
  <body style="margin:0;padding:0;background:#F7F4EC;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(input.preheader)}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F7F4EC;padding:24px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #E5DFD3;border-radius:14px;overflow:hidden;">
            <tr>
              <td style="padding:22px 26px 18px 26px;border-bottom:1px solid #E5DFD3;">
                <div style="font-size:15px;font-weight:700;letter-spacing:0.08em;color:#164E3F;">VIETNOMAD</div>
                <div style="font-size:11px;letter-spacing:0.22em;color:#53635D;">VIETNAM STAYS</div>
              </td>
            </tr>
            <tr>
              <td style="padding:26px 26px 8px 26px;">
                <h1 style="margin:0 0 12px 0;color:#17221E;font-size:21px;line-height:1.35;font-weight:700;">${escapeHtml(input.headline)}</h1>
                <p style="margin:0 0 16px 0;color:#17221E;font-size:14px;line-height:1.6;">${escapeHtml(input.intro)}</p>
                ${facts ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #E5DFD3;padding-top:6px;margin-bottom:6px;">${facts}</table>` : ''}
                ${list}
                ${paragraphs}
                ${actions}
                ${note}
              </td>
            </tr>
            <tr>
              <td style="padding:18px 26px 24px 26px;border-top:1px solid #E5DFD3;">
                <p style="margin:0 0 10px 0;color:#53635D;font-size:12px;line-height:1.6;">${escapeHtml(footerNote)}</p>
                <p style="margin:0;color:#53635D;font-size:12px;">${footerLinks}</p>
                <p style="margin:12px 0 0 0;color:#8A9A94;font-size:11px;">VietNomad Stays · 0% host commission · Service fee shown before payment</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

/** Absolute links inside an email body. */
export function withAppBase(html: string, appBaseUrl: string): string {
  return html.replaceAll('{{APP}}', appBaseUrl);
}
