import clsx from 'clsx'

import { Contract } from 'common/contract'
import { formatMoney } from 'common/util/format'
import { getShareUrl } from 'common/util/share'
import { trackCallback } from 'web/lib/service/analytics'
import { buttonClass } from './button'
import { XLogoIcon } from 'web/components/icons/x-logo-icon'

export function TweetButton(props: { tweetText: string; className?: string }) {
  const { tweetText, className } = props

  return (
    <a
      className={clsx(buttonClass('sm', 'gray-outline'), 'gap-1.5', className)}
      href={getTweetHref(tweetText)}
      onClick={trackCallback('share tweet')}
      target="_blank"
      rel="noreferrer"
    >
      <XLogoIcon className="h-4 w-4" />
      <span>Share</span>
    </a>
  )
}

function getTweetHref(tweetText: string) {
  return `https://twitter.com/intent/tweet?text=${encodeURIComponent(tweetText ?? '')}`
}

export const getWinningTweet = (profit: number, contract: Contract, username: string) => {
  return `I ${profit >= 0 ? 'won' : 'lost'} ${formatMoney(Math.abs(profit))} betting on\n'${contract.question}' ${getShareUrl(contract, username)}`
}
