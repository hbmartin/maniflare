import { INVITATION_LINK_HOURS } from 'common/auth/sign-in-link'
import { html, type SafeHtml } from './html'

// The emails this instance sends. Each template turns its data (strings, as
// the builders in shared/emails.ts make them) into the email's body; the
// layout adds the instance's name and the unsubscribe footer.

export type EmailData = Record<string, string>

type EmailBranding = {
  instanceName: string
  accentText: string
  accentButton: string
}

type Body = (data: EmailData, branding: EmailBranding) => SafeHtml

const INK = '#1f2937'
const MUTED = '#6b7280'

const para = (content: SafeHtml | string) =>
  html`<p style="margin:0 0 16px;line-height:1.5">${content}</p>`

const link = (href: string, label: string, color: string) =>
  html`<a href="${href}" style="color:${color}">${label}</a>`

const button = (href: string, label: string, background: string) =>
  html`<p style="margin:24px 0">
    <a
      href="${href}"
      style="background-color:${background};color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:6px;display:inline-block;font-weight:600"
      >${label}</a
    >
  </p>`

// The text's own line breaks become <br>s.
const quote = (text: string) =>
  html`<blockquote
    style="margin:0 0 16px;padding:8px 12px;border-left:3px solid #d1d5db;color:${INK}"
  >
    ${text.split('\n').map((line, i) => (i ? [html`<br />`, line] : line))}
  </blockquote>`

const greeting = (name: string | undefined) => (name ? `Hi ${name},` : 'Hi,')

// A sign-in code in groups of three. The gap is padding, not a character,
// so the code stays one word: a double-click or long-press selects all of
// it, and a copy, the text part or AutoFill gives just the digits.
const codeInGroups = (code: string) =>
  html`<span>${code.slice(0, 3)}</span><span style="padding-left:0.35em">${code.slice(3)}</span>`

// Numbered fields, as bettor1Name … bettor5Name, while they have a value.
const numbered = (data: EmailData, field: (i: number) => string, max: number) =>
  Array.from({ length: max }, (_, i) => i + 1).filter((i) => !!data[field(i)])

const resolutionLine = (data: EmailData, accentText: string, follows: boolean) => {
  const market = link(data.url, data.question, accentText)
  if (data.cancellation === 'answer')
    return html`${data.creatorName} cancelled
    ${data.answerText ? html`<b>${data.answerText}</b>` : 'an answer'} on ${market}.`
  if (data.cancellation === 'market') return html`${data.creatorName} cancelled ${market}.`
  return html`${data.creatorName}'s market ${market}${follows ? ', which you follow,' : ''} resolved
    <b>${data.outcome}</b>.`
}

export const TEMPLATES = {
  // The link signs in with the code; the code is for typing on another
  // device. Using either uses up both.
  'sign-in-code': ({ code, url, minutes }, { accentButton }) =>
    html`${para(
        `Open this link to sign in. If you open it in a different browser, confirm your account on the sign-in page.`
      )}
      ${button(url, 'Sign in', accentButton)} ${para(`Or enter this code on the sign-in page:`)}
      <p style="margin:0 0 16px;font-size:28px;font-weight:700;letter-spacing:4px">
        ${codeInGroups(code)}
      </p>
      ${para(
        `The link and the code work once, in the next ${minutes} minutes. If you didn't ask for them, you can ignore this email.`
      )}`,

  invitation: ({ signInUrl, inviterUsername }, { instanceName, accentButton }) =>
    html`${para(
      inviterUsername
        ? `@${inviterUsername} invited you to join ${instanceName}, a prediction market for its members.`
        : `You're invited to join ${instanceName}, a prediction market for its members.`
    )}
    ${para(
      `Sign in to pick a username. This link works once within ${INVITATION_LINK_HOURS} hours.`
    )}
    ${button(signInUrl, 'Sign in', accentButton)}`,

  'market-close': ({ name, question, volume, url }, { accentText, accentButton }) =>
    html`${para(greeting(name))}
    ${para(
      html`Your market ${link(url, question, accentText)} has closed, with ${volume} in bets.`
    )}
    ${para(
      `If you know the answer, resolve it: the Members who bet are waiting. If it closed too early, move its close date to reopen betting.`
    )}
    ${button(url, 'Resolve market', accentButton)}`,

  'market-answer': ({ name, answer, marketUrl }, { accentButton }) =>
    html`${para(`${name} added an answer:`)} ${quote(answer)}
    ${button(marketUrl, 'View answer', accentButton)}`,

  'new-unique-traders': (data, { accentText, accentButton }) =>
    html`${para(greeting(data.name))}
      ${para(
        html`Your market ${link(data.marketUrl, data.marketTitle, accentText)} now has
        ${data.totalPredictors} traders, ${data.newPredictors} of them new. The newest:`
      )}
      <ul style="margin:0 0 16px;padding-left:20px;line-height:1.6">
        ${numbered(data, (i) => `bettor${i}Name`, 5).map(
          (i) => html`<li>${data[`bettor${i}Name`]} ${data[`bet${i}Description`]}</li>`
        )}
      </ul>
      ${button(data.marketUrl, 'View market', accentButton)}`,

  'market-resolved-bulk': (data, { accentText, accentButton }) =>
    html`${para(greeting(data.name))} ${para(resolutionLine(data, accentText, false))}
    ${
      data.cancellation
        ? data.cancellationSettlement && para(data.cancellationSettlement)
        : para(`You spent ${data.investment}. Your payout is ${data.payout}.`)
    }
    ${button(data.url, 'View market', accentButton)}`,

  'market-resolved-no-bets-bulk': (data, { accentText, accentButton }) =>
    html`${para(greeting(data.name))} ${para(resolutionLine(data, accentText, true))}
    ${data.cancellationSettlement && para(data.cancellationSettlement)}
    ${button(data.url, 'View market', accentButton)}`,

  'market-comment-bulk': (data, { accentButton }) =>
    html`${para(
      data.betDescription
        ? `${data.commentorName} (${data.betDescription}) commented:`
        : `${data.commentorName} commented:`
    )}
    ${quote(data.comment)} ${button(data.marketUrl, 'View comment', accentButton)}`,

  'new-market-from-followed-user-bulk': (data, { accentText, accentButton }) =>
    html`${para(greeting(data.name))}
    ${para(
      html`${data.creatorName}, whom you follow, created a new market:
      ${link(data.questionUrl, data.questionTitle, accentText)}`
    )}
    ${button(data.questionUrl, 'View market', accentButton)}`,

  'market-movement-bulk': (data, { accentText }) =>
    html`${para(greeting(data.name))} ${para(`Some markets you follow have moved:`)}
      <table role="presentation" style="border-collapse:collapse;margin:0 0 16px;width:100%">
        ${numbered(data, (i) => `question${i}Title`, 6).map((i) => {
          const up = data[`question${i}Up`] === '1'
          return html`<tr>
            <td style="padding:6px 0;border-bottom:1px solid #e5e7eb">
              ${link(data[`question${i}Url`], data[`question${i}Title`], accentText)}
              ${
                data[`question${i}AnswerText`]
                  ? html`<br /><span style="color:${MUTED}"
                        >${data[`question${i}AnswerText`]}</span
                      >`
                  : ''
              }
            </td>
            <td
              style="padding:6px 0 6px 12px;border-bottom:1px solid #e5e7eb;white-space:nowrap;text-align:right"
            >
              ${data[`question${i}InitialProb`]} →
              <b style="color:${up ? '#0d9488' : '#dc2626'}">${data[`question${i}Prob`]}</b>
            </td>
          </tr>`
        })}
      </table>`,
} satisfies Record<string, Body>

export type EmailTemplate = keyof typeof TEMPLATES

/** The whole email: the instance's name, the body, and the footer. */
export function layout(
  opts: Pick<EmailBranding, 'instanceName' | 'accentText'> & {
    origin: string
    body: SafeHtml
    unsubscribeUrl?: string
    settingsUrl?: string
  }
) {
  const { instanceName, accentText, origin, body, unsubscribeUrl, settingsUrl } = opts
  return html`<!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </head>
      <body style="margin:0;padding:0;background:#f3f4f6">
        <div
          style="max-width:560px;margin:0 auto;padding:24px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;color:${INK}"
        >
          <div style="margin:0 0 16px;font-size:20px;font-weight:300;letter-spacing:2px">
            <a href="${origin}" style="color:${accentText};text-decoration:none"
              >${instanceName.toUpperCase()}</a
            >
          </div>
          <div style="background:#ffffff;border-radius:8px;padding:24px">${body}</div>
          <div style="margin:16px 0 0;font-size:12px;color:${MUTED};line-height:1.5">
            You're getting this email as a member of ${instanceName}.
            ${
              unsubscribeUrl
                ? html`<br />${link(unsubscribeUrl, 'Unsubscribe from these emails', accentText)}`
                : ''
            }
            ${
              settingsUrl
                ? html`<br />${link(settingsUrl, 'Notification settings', accentText)}`
                : ''
            }
          </div>
        </div>
      </body>
    </html>`
}
