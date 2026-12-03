import { instanceOrigin } from 'common/instance-origin'
import { queueEmails, type EmailJob } from 'shared/email/send'
import type { EmailData, EmailTemplate } from 'shared/email/templates'
import { getNotificationSettingsUrl } from 'shared/unsubscribe-links'

export type EmailOptions = {
  /** Shown as the sender, as "Ann on Maniflare". */
  fromName?: string
}

export const toEmailJob = (
  to: string,
  subject: string,
  template: EmailTemplate,
  data: EmailData,
  options?: EmailOptions
): EmailJob => ({
  to,
  subject,
  template,
  data,
  fromName: options?.fromName,
  unsubscribeUrl: data.unsubscribeUrl || undefined,
  settingsUrl: getNotificationSettingsUrl(),
  origin: instanceOrigin(),
})

/** Queues one notification email. */
export const sendTemplateEmail = (
  to: string,
  subject: string,
  template: EmailTemplate,
  data: EmailData,
  options?: EmailOptions
) => queueEmails([toEmailJob(to, subject, template, data, options)])
