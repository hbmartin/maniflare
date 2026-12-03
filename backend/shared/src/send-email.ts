import { log } from './utils'

// Phase 6 of the Cloudflare port sends these through Cloudflare Email Service,
// from a queue, rendered from backend/email-templates. Until then they are
// written to the log, as sign-in codes are with AUTH_EMAIL_DELIVERY=log.

export type EmailOptions = { from?: string }

export const sendTextEmail = async (
  to: string,
  subject: string,
  text: string,
  options?: EmailOptions
) => {
  log('email not sent', { to, subject, from: options?.from, text })
  return null
}

export const sendTemplateEmail = async (
  to: string,
  subject: string,
  templateId: string,
  templateData: Record<string, string>,
  options?: EmailOptions
) => {
  log('email not sent', {
    to,
    subject,
    from: options?.from,
    templateId,
    templateData,
  })
  return null
}
