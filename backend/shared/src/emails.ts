import { ENV_CONFIG } from 'common/envs/constants'
import { instanceUrl } from 'common/instance-origin'
import { Bet } from 'common/bet'
import { getProbability } from 'common/calculate'
import { Contract, contractUrl, MultiContract, renderResolution } from 'common/contract'
import { PrivateUser, User } from 'common/user'
import {
  formatLargeNumber,
  formatMoney,
  formatMoneyWithDecimals,
  formatResolutionPercent,
} from 'common/util/format'
import { formatNumericProbability } from 'common/pseudo-numeric'
import { queueEmails } from 'shared/email/send'
import type { EmailTemplate } from 'shared/email/templates'
import { sendTemplateEmail, toEmailJob } from './send-email'
import { getUser } from 'shared/utils'
import {
  cancellationSettlementText,
  notification_reason_types,
  NotificationReason,
} from 'common/notification'
import { Dictionary } from 'lodash'
import { getEmailNotificationDestinations } from 'shared/unsubscribe-links'

const formatMoneyEmail = (amount: number) =>
  formatMoney(amount).replace(ENV_CONFIG.moneyMoniker, 'M')

const cancelledAnswer = (contract: Contract, answerId?: string) =>
  'answers' in contract ? contract.answers.find((answer) => answer.id === answerId) : undefined

export const getMarketResolutionEmail = (
  reason: NotificationReason,
  privateUser: PrivateUser,
  userName: string,
  investment: number,
  payout: number,
  creator: User,
  creatorPayout: number,
  contract: Contract,
  resolution: string,
  resolutionProbability?: number,
  resolutions?: { [outcome: string]: number },
  answerId?: string
) => {
  const { sendToEmail, unsubscribeUrl } = getEmailNotificationDestinations(privateUser, reason)
  if (!privateUser.email || !sendToEmail) return

  const outcome = toDisplayResolution(
    contract,
    resolution,
    resolutionProbability,
    resolutions,
    answerId
  )

  const creatorPayoutText =
    creatorPayout >= 1 && privateUser.id === creator.id
      ? ` (plus ${formatMoneyEmail(creatorPayout)} in commissions)`
      : ''

  const correctedInvestment = Number.isNaN(investment) || investment < 0 ? 0 : investment

  const displayedInvestment = formatMoneyEmail(correctedInvestment)
  const displayedPayout = formatMoneyEmail(payout)

  const templateData: market_resolved_template = {
    userId: privateUser.id,
    name: userName,
    creatorName: creator.name,
    question: contract.question,
    outcome,
    ...(resolution === 'CANCEL' && {
      cancellation: answerId ? 'answer' : 'market',
      answerText: cancelledAnswer(contract, answerId)?.text ?? '',
      cancellationSettlement: cancellationSettlementText(payout, (amount) =>
        amount < 1
          ? formatMoneyWithDecimals(amount).replace(ENV_CONFIG.moneyMoniker, 'M')
          : formatMoneyEmail(amount)
      ),
    }),
    investment: displayedInvestment,
    payout: displayedPayout + creatorPayoutText,
    url: instanceUrl(`/${creator.username}/${contract.slug}`),
    unsubscribeUrl,
  }

  return {
    entry: [privateUser.email, templateData] as EmailAndTemplateEntry,
    correctedInvestment,
  }
}

type market_resolved_template = {
  userId: string
  name: string
  creatorName: string
  question: string
  outcome: string
  cancellation?: 'answer' | 'market'
  answerText?: string
  cancellationSettlement?: string
  investment: string
  payout: string
  url: string
  unsubscribeUrl: string
}

export const toDisplayResolution = (
  contract: Contract,
  resolution: string,
  resolutionProbability?: number,
  resolutions?: { [outcome: string]: number },
  answerId?: string
) => {
  const isMultiChoice =
    contract.outcomeType === 'MULTIPLE_CHOICE' ||
    contract.outcomeType === 'MULTI_NUMERIC' ||
    contract.outcomeType === 'DATE'
  if (resolution === 'CANCEL') return 'Cancelled'

  if (contract.outcomeType === 'BINARY') {
    const prob = resolutionProbability ?? getProbability(contract)
    return renderResolution(resolution, prob)
  }

  if (contract.outcomeType === 'PSEUDO_NUMERIC') {
    return contract.resolutionValue
      ? formatLargeNumber(contract.resolutionValue)
      : formatNumericProbability(resolutionProbability ?? getProbability(contract), contract)
  }
  if (contract.outcomeType === 'STONK') {
    return formatNumericProbability(getProbability(contract), contract)
  }

  if (contract.outcomeType === 'NUMBER') {
    if (!resolutions) return 'Invalid resolution data'

    const resolvedAnswerIds = Object.keys(resolutions)
    const resolvedAnswers = contract.answers.filter((a) => resolvedAnswerIds.includes(a.id))
    if (resolvedAnswers.length > 0) {
      return resolvedAnswers.map((a) => a.text).join(', ')
    }
    return 'MULTI'
  }

  const isIndependentMulti = isMultiChoice && !contract.shouldAnswersSumToOne
  if (isIndependentMulti && answerId) {
    const answer = contract.answers.find((a) => a.id === answerId)
    if (answer) {
      // A partial resolution reads as the market shows it: 12.5%, not 13%.
      const outcome =
        resolution === 'MKT'
          ? formatResolutionPercent(
              answer.resolutionProbability ?? resolutionProbability ?? answer.prob
            )
          : renderResolution(resolution)
      return `${answer.text} ${outcome}`
    }
  }
  if ((resolution === 'MKT' && resolutions) || resolution === 'CHOOSE_MULTIPLE') return 'MULTI'

  const answer = (contract as MultiContract).answers.find((a) => a.id === resolution)
  if (answer) return answer.text
  return resolution
}

/**
 * A resolution email's subject. One answer of several cancelled is named, so
 * the market doesn't read as cancelled while its other answers stay open.
 */
export const resolutionSubject = (
  contract: Contract,
  resolution: string,
  displayResolution: string,
  answerId?: string
) => {
  if (resolution !== 'CANCEL') return `Resolved ${displayResolution}: ${contract.question}`
  if (!answerId) return `Cancelled: ${contract.question}`
  const answer = cancelledAnswer(contract, answerId)
  return `Cancelled ${answer ? `“${answer.text}”` : 'an answer'}: ${contract.question}`
}

export type EmailAndTemplateData = { name: string; [key: string]: string }
export type EmailAndTemplateEntry = [string, EmailAndTemplateData]

/** Queues one email per recipient, each with its own data. */
export const sendBulkEmails = async (
  subject: string,
  template: EmailTemplate,
  recipients: EmailAndTemplateEntry[],
  fromName?: string
) => {
  await queueEmails(
    recipients.map(([email, data]) => toEmailJob(email, subject, template, data, { fromName }))
  )
}

export const sendMarketCloseEmail = async (
  user: User,
  privateUser: PrivateUser,
  contract: Contract
) => {
  if (!privateUser.email) return

  const { username, name, id: userId } = user
  const firstName = name.split(' ')[0]

  const { question, slug, volume } = contract

  const url = instanceUrl(`/${username}/${slug}`)

  // We ignore if they were able to unsubscribe from market close emails, this is a necessary email
  return await sendTemplateEmail(privateUser.email, 'Your market has closed', 'market-close', {
    question,
    url,
    unsubscribeUrl: '',
    userId,
    name: firstName,
    volume: formatMoneyEmail(volume),
  })
}

export const getNewCommentEmail = (
  reason: NotificationReason,
  privateUser: PrivateUser,
  userName: string,
  commentCreator: User,
  contract: Contract,
  commentText: string,
  commentId: string,
  bet?: Bet
) => {
  const { sendToEmail, unsubscribeUrl } = getEmailNotificationDestinations(privateUser, reason)
  if (!privateUser || !privateUser.email || !sendToEmail) return

  const marketUrl = instanceUrl(`/${contract.creatorUsername}/${contract.slug}#${commentId}`)

  const { name: commentorName } = commentCreator

  let betDescription = ''
  if (bet) {
    const { amount } = bet
    betDescription = `${amount < 0 ? 'sold' : 'bought'} ${formatMoneyEmail(Math.abs(amount))}`
  }

  if (bet) {
    betDescription = `${betDescription} of ${toDisplayResolution(contract, bet.outcome)}`
  }
  return [
    privateUser.email,
    {
      name: userName,
      commentorName,
      comment: commentText,
      marketUrl,
      unsubscribeUrl,
      betDescription,
    },
  ] as EmailAndTemplateEntry
}

export const sendNewAnswerEmail = async (
  reason: NotificationReason,
  privateUser: PrivateUser,
  name: string,
  text: string,
  contract: Contract
) => {
  const { creatorId } = contract
  // Don't send the creator's own answers.
  if (privateUser.id === creatorId) return

  const { sendToEmail, unsubscribeUrl } = getEmailNotificationDestinations(privateUser, reason)
  if (!privateUser.email || !sendToEmail) return

  const { question, creatorUsername, slug } = contract

  const marketUrl = instanceUrl(`/${creatorUsername}/${slug}`)

  const subject = `New answer on ${question}`

  return await sendTemplateEmail(
    privateUser.email,
    subject,
    'market-answer',
    { name, answer: text, marketUrl, unsubscribeUrl },
    { fromName: name }
  )
}

export const getNewFollowedMarketEmail = (
  reason: notification_reason_types,
  userName: string,
  privateUser: PrivateUser,
  contract: Contract
) => {
  const { sendToEmail, unsubscribeUrl } = getEmailNotificationDestinations(privateUser, reason)
  if (!privateUser.email || !sendToEmail) return
  const firstName = userName.split(' ')[0]
  const creatorName = contract.creatorName

  return [
    privateUser.email,
    {
      name: firstName,
      creatorName,
      unsubscribeUrl,
      questionTitle: contract.question,
      questionUrl: contractUrl(contract),
    },
  ] as EmailAndTemplateEntry
}

export const sendNewUniqueBettorsEmail = async (
  reason: NotificationReason,
  privateUser: PrivateUser,
  contract: Contract,
  totalPredictors: number,
  newPredictors: User[],
  userBets: Dictionary<[Bet, ...Bet[]]>
) => {
  const { sendToEmail, unsubscribeUrl } = getEmailNotificationDestinations(privateUser, reason)
  if (!privateUser.email || !sendToEmail) return
  const user = await getUser(privateUser.id)
  if (!user) return

  const { name } = user
  const firstName = name.split(' ')[0]
  const question =
    contract.question.length > 50 ? contract.question.slice(0, 50) + '...' : contract.question
  const subject = `${question} has ${newPredictors.length} new traders`
  const templateData: Record<string, string> = {
    name: firstName,
    totalPredictors: totalPredictors.toString(),
    marketTitle: contract.question,
    marketUrl: contractUrl(contract),
    unsubscribeUrl,
    newPredictors: newPredictors.length.toString(),
  }

  newPredictors.forEach((p, i) => {
    templateData[`bettor${i + 1}Name`] = p.name
    const bet = userBets[p.id][0]
    if (bet) {
      const { amount } = bet
      templateData[`bet${i + 1}Description`] = `${
        amount < 0 ? 'sold' : 'bought'
      } ${formatMoneyEmail(Math.abs(amount))}`
    }
  })

  // The template lists up to 5 traders.
  return await sendTemplateEmail(privateUser.email, subject, 'new-unique-traders', templateData)
}

export type MarketMovementEmailData = {
  questionTitle: string
  questionUrl: string
  prob: string
  startProb: number
  endProb: number
  answerText?: string
}

export const getMarketMovementEmail = (
  userName: string,
  privateUser: PrivateUser,
  marketMovements: MarketMovementEmailData[],
  movementsToSend: number
) => {
  if (!privateUser || !privateUser.email) return

  const { unsubscribeUrl, sendToEmail } = getEmailNotificationDestinations(
    privateUser,
    'market_movements'
  )

  if (!sendToEmail) return

  const firstName = userName.split(' ')[0]
  const templateData: Record<string, string> = {
    name: firstName,
    unsubscribeUrl,
  }

  // The template lists questions 1 to 6 while they have a title.
  for (let i = 0; i < movementsToSend; i++) {
    const movement = marketMovements[i]
    const n = i + 1
    templateData[`question${n}Title`] = movement?.questionTitle ?? ''
    if (!movement) continue
    templateData[`question${n}Url`] = movement.questionUrl
    templateData[`question${n}Prob`] = movement.prob
    templateData[`question${n}InitialProb`] = `${Math.round(movement.startProb * 100)}%`
    templateData[`question${n}Up`] = movement.endProb > movement.startProb ? '1' : ''
    templateData[`question${n}AnswerText`] = movement.answerText ?? ''
  }

  return [privateUser.email, templateData] as EmailAndTemplateEntry
}
