import { DOMAIN, ENV_CONFIG } from 'common/envs/constants'
import { Bet } from 'common/bet'
import { getProbability } from 'common/calculate'
import { Contract, MultiContract, renderResolution } from 'common/contract'
import { PrivateUser, User } from 'common/user'
import { formatLargeNumber, formatMoney } from 'common/util/format'
import { formatNumericProbability } from 'common/pseudo-numeric'
import { sendTemplateEmail } from './send-email'
import { contractUrl, getUser, log } from 'shared/utils'
import {
  notification_reason_types,
  NotificationReason,
} from 'common/notification'
import { chunk, Dictionary } from 'lodash'
import { getEmailNotificationDestinations } from 'shared/unsubscribe-links'

export const formatMoneyEmail = (amount: number) =>
  formatMoney(amount).replace(ENV_CONFIG.moneyMoniker, 'M')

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
  const { sendToEmail, unsubscribeUrl } = getEmailNotificationDestinations(
    privateUser,
    reason
  )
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

  const correctedInvestment =
    Number.isNaN(investment) || investment < 0 ? 0 : investment

  const displayedInvestment = formatMoneyEmail(correctedInvestment)
  const displayedPayout = formatMoneyEmail(payout)

  const templateData: market_resolved_template = {
    userId: privateUser.id,
    name: userName,
    creatorName: creator.name,
    question: contract.question,
    outcome,
    investment: displayedInvestment,
    payout: displayedPayout + creatorPayoutText,
    url: `https://${DOMAIN}/${creator.username}/${contract.slug}`,
    unsubscribeUrl,
  }

  // Modify template here:
  // https://app.mailgun.com/app/sending/domains/mg.manifold.markets/templates/edit/market-resolved-bulk/initial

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
  if (resolution === 'CANCEL') return 'N/A'

  if (contract.outcomeType === 'BINARY') {
    const prob = resolutionProbability ?? getProbability(contract)
    return renderResolution(resolution, prob)
  }

  if (contract.outcomeType === 'PSEUDO_NUMERIC') {
    return contract.resolutionValue
      ? formatLargeNumber(contract.resolutionValue)
      : formatNumericProbability(
          resolutionProbability ?? getProbability(contract),
          contract
        )
  }
  if (contract.outcomeType === 'STONK') {
    return formatNumericProbability(getProbability(contract), contract)
  }

  if (contract.outcomeType === 'NUMBER') {
    if (!resolutions) return 'Invalid resolution data'

    const resolvedAnswerIds = Object.keys(resolutions)
    const resolvedAnswers = contract.answers.filter((a) =>
      resolvedAnswerIds.includes(a.id)
    )
    if (resolvedAnswers.length > 0) {
      return resolvedAnswers.map((a) => a.text).join(', ')
    }
    return 'MULTI'
  }

  const isIndependentMulti = isMultiChoice && !contract.shouldAnswersSumToOne
  if (isIndependentMulti && answerId) {
    const answer = contract.answers.find((a) => a.id === answerId)
    if (answer) {
      return `${answer.text} ${renderResolution(
        resolution,
        resolutionProbability ?? answer.prob
      )}`
    }
  }
  if ((resolution === 'MKT' && resolutions) || resolution === 'CHOOSE_MULTIPLE')
    return 'MULTI'

  const answer = (contract as MultiContract).answers.find(
    (a) => a.id === resolution
  )
  if (answer) return answer.text
  return resolution
}

export type EmailAndTemplateData = { name: string; [key: string]: string }
export type EmailAndTemplateEntry = [string, EmailAndTemplateData]

export const sendBulkEmails = async (
  subject: string,
  template: string,
  recipients: EmailAndTemplateEntry[],
  from = `Manifold <no-reply@manifold.markets>`
) => {
  // Mailgun has a limit of 1000 recipients per batch
  const emailChunks = chunk(recipients, 1000)
  for (const chunk of emailChunks) {
    const mailgunDomain = 'mg.manifold.markets'
    const mailgunApiKey = process.env.MAILGUN_KEY as string
    const url = `https://api.mailgun.net/v3/${mailgunDomain}/messages`
    const data = new URLSearchParams()
    data.append('from', from)
    data.append('subject', subject)
    data.append('template', template)
    chunk.forEach(([recipientEmail, details]) => {
      data.append('to', `${details.name} <${recipientEmail}>`)
    })
    data.append(
      'recipient-variables',
      JSON.stringify(Object.fromEntries(chunk))
    )

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${btoa(`api:${mailgunApiKey}`)}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: data,
      })
      const json = await response.json()
      log('Sent bulk emails for subject: ' + subject, json)
    } catch (error) {
      log.error('Error sending emails for subject: ' + subject, {
        error,
      })
    }
  }
}

export const sendMarketCloseEmail = async (
  user: User,
  privateUser: PrivateUser,
  contract: Contract
) => {
  if (!privateUser.email) return
  if (contract.token === 'CASH') return

  const { username, name, id: userId } = user
  const firstName = name.split(' ')[0]

  const { question, slug, volume } = contract

  const url = `https://${DOMAIN}/${username}/${slug}`

  // We ignore if they were able to unsubscribe from market close emails, this is a necessary email
  return await sendTemplateEmail(
    privateUser.email,
    'Your market has closed',
    'market-close',
    {
      question,
      url,
      unsubscribeUrl: '',
      userId,
      name: firstName,
      volume: formatMoneyEmail(volume),
    }
  )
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
  const { sendToEmail, unsubscribeUrl } = getEmailNotificationDestinations(
    privateUser,
    reason
  )
  if (!privateUser || !privateUser.email || !sendToEmail) return

  const marketUrl = `https://${DOMAIN}/${contract.creatorUsername}/${contract.slug}#${commentId}`

  const { name: commentorName, avatarUrl: commentorAvatarUrl } = commentCreator

  let betDescription = ''
  if (bet) {
    const { amount } = bet
    betDescription = `${amount < 0 ? 'sold' : 'bought'} ${formatMoneyEmail(
      Math.abs(amount)
    )}`
  }

  if (bet) {
    betDescription = `${betDescription} of ${toDisplayResolution(
      contract,
      bet.outcome
    )}`
  }
  return [
    privateUser.email,
    {
      name: userName,
      commentorName,
      commentorAvatarUrl: commentorAvatarUrl ?? '',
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
  contract: Contract,
  avatarUrl?: string
) => {
  const { creatorId } = contract
  // Don't send the creator's own answers.
  if (privateUser.id === creatorId) return

  const { sendToEmail, unsubscribeUrl } = getEmailNotificationDestinations(
    privateUser,
    reason
  )
  if (!privateUser.email || !sendToEmail) return

  const { question, creatorUsername, slug } = contract

  const marketUrl = `https://${DOMAIN}/${creatorUsername}/${slug}`

  const subject = `New answer on ${question}`
  const from = `${name} <info@manifold.markets>`

  return await sendTemplateEmail(
    privateUser.email,
    subject,
    'market-answer',
    {
      name,
      avatarUrl: avatarUrl ?? '',
      answer: text,
      marketUrl,
      unsubscribeUrl,
    },
    { from }
  )
}

// Social-preview (OG) images are cut, so emails show the cover image or the logo.
function imageSourceUrl(contract: Contract) {
  return contract.coverImageUrl ?? `https://${DOMAIN}/logo-cover.png`
}

export const getNewFollowedMarketEmail = (
  reason: notification_reason_types,
  userName: string,
  privateUser: PrivateUser,
  contract: Contract
) => {
  const { sendToEmail, unsubscribeUrl } = getEmailNotificationDestinations(
    privateUser,
    reason
  )
  if (!privateUser.email || !sendToEmail) return
  const firstName = userName.split(' ')[0]
  const creatorName = contract.creatorName

  const questionImgSrc = imageSourceUrl(contract)
  return [
    privateUser.email,
    {
      name: firstName,
      creatorName,
      unsubscribeUrl,
      questionTitle: contract.question,
      questionUrl: contractUrl(contract),
      questionImgSrc,
    },
  ] as EmailAndTemplateEntry
}

export const sendNewPrivateMarketEmail = async (
  reason: notification_reason_types,
  privateUser: PrivateUser,
  contract: Contract,
  groupName: string
) => {
  const { sendToEmail, unsubscribeUrl } = getEmailNotificationDestinations(
    privateUser,
    reason
  )
  if (!privateUser.email || !sendToEmail) return
  const user = await getUser(privateUser.id)
  if (!user) return

  const { name } = user
  const firstName = name.split(' ')[0]
  const creatorName = contract.creatorName

  const questionImgSrc = imageSourceUrl(contract)
  return await sendTemplateEmail(
    privateUser.email,
    `${creatorName} asked ${contract.question} in private group, ${groupName}`,
    'new-market-from-private-group',
    {
      name: firstName,
      creatorName,
      unsubscribeUrl,
      questionTitle: contract.question,
      questionUrl: contractUrl(contract),
      questionImgSrc,
      groupName,
    },
    {
      from: `${creatorName} on Manifold <no-reply@manifold.markets>`,
    }
  )
}
export const sendNewUniqueBettorsEmail = async (
  reason: NotificationReason,
  privateUser: PrivateUser,
  contract: Contract,
  totalPredictors: number,
  newPredictors: User[],
  userBets: Dictionary<[Bet, ...Bet[]]>,
  bonusAmount: number
) => {
  const { sendToEmail, unsubscribeUrl } = getEmailNotificationDestinations(
    privateUser,
    reason
  )
  if (!privateUser.email || !sendToEmail) return
  const user = await getUser(privateUser.id)
  if (!user) return

  const { name } = user
  const firstName = name.split(' ')[0]
  const creatorName = contract.creatorName
  // make the emails stack for the same contract
  const subject = `You made a popular market! ${
    contract.question.length > 50
      ? contract.question.slice(0, 50) + '...'
      : contract.question
  } just got ${
    newPredictors.length
  } new predictions. Check out who's predicting on it inside.`
  const templateData: Record<string, string> = {
    name: firstName,
    creatorName,
    totalPredictors: totalPredictors.toString(),
    marketTitle: contract.question,
    marketUrl: contractUrl(contract),
    bonusString: bonusAmount.toString(),
    unsubscribeUrl,
    newPredictors: newPredictors.length.toString(),
  }

  newPredictors.forEach((p, i) => {
    templateData[`bettor${i + 1}Name`] = p.name
    if (p.avatarUrl) templateData[`bettor${i + 1}AvatarUrl`] = p.avatarUrl
    const bet = userBets[p.id][0]
    if (bet) {
      const { amount } = bet
      templateData[`bet${i + 1}Description`] = `${
        amount < 0 ? 'sold' : 'bought'
      } ${formatMoneyEmail(Math.abs(amount))}`
    }
  })

  return await sendTemplateEmail(
    privateUser.email,
    subject,
    // This template accepts 5 unique bettors
    'new-unique-traders',
    templateData,
    {
      from: `Manifold <no-reply@manifold.markets>`,
    }
  )
}

export type MarketMovementEmailData = {
  questionTitle: string
  questionUrl: string
  prob: string
  probChangeStyle: string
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

  for (let i = 0; i < movementsToSend; i++) {
    const movement = marketMovements[i]
    if (movement) {
      templateData[`question${i + 1}Title`] = movement.questionTitle
      templateData[`question${i + 1}Url`] = movement.questionUrl
      templateData[`question${i + 1}Prob`] = movement.prob
      const arrowColor =
        movement.endProb > movement.startProb
          ? '#14b8a6' /* green-500 */
          : '#ef4444' /* red-500 */
      templateData[
        `question${i + 1}ArrowStyle`
      ] = `color: ${arrowColor}; font-weight: bold;`
      templateData[`question${i + 1}InitialProb`] = `${Math.round(
        movement.startProb * 100
      )}%`
      templateData[`question${i + 1}ChangeStyle`] = movement.probChangeStyle
      templateData[`question${i + 1}Display`] = 'display: table-row'

      // Add answer text to the template data if available
      if (movement.answerText) {
        // When answer exists
        templateData[`question${i + 1}AnswerText`] = movement.answerText
        templateData[`question${i + 1}AnswerDisplay`] = 'table-row'

        // Show probability on answer row when answer exists
        templateData[`question${i + 1}AnswerProbStyle`] = 'display: inline'

        // Hide probability on question row when answer exists
        templateData[`question${i + 1}ProbStyle`] = 'display: none'
      } else {
        // When no answer exists
        templateData[`question${i + 1}AnswerText`] = ''
        templateData[`question${i + 1}AnswerDisplay`] = 'none'

        // Hide probability on answer row when no answer
        templateData[`question${i + 1}AnswerProbStyle`] = 'display: none'

        // Show probability on question row when no answer
        templateData[`question${i + 1}ProbStyle`] = 'display: inline'
      }
    } else {
      // When question doesn't exist
      templateData[`question${i + 1}Display`] = 'display: none'
      templateData[`question${i + 1}AnswerDisplay`] = 'none'
      templateData[`question${i + 1}Title`] = ''
      templateData[`question${i + 1}AnswerText`] = ''
      templateData[`question${i + 1}ProbStyle`] = 'display: none'
      templateData[`question${i + 1}AnswerProbStyle`] = 'display: none'
    }
  }

  return [privateUser.email, templateData] as EmailAndTemplateEntry
}
