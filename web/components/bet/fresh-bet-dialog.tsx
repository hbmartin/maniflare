import { LoadingContent } from 'web/components/widgets/loading-content'
import { useLiveContractWithStatus } from 'web/hooks/use-contract'
import { TakeOtherSideDialog, type TakeOtherSideDialogProps } from './take-other-side-provider'

const READ_FAILED = new Error('The market couldn’t be read')

/**
 * Take the other side for a market a feed read, maybe a while ago: the bet
 * is placed at the market's odds now, so the dialog opens once the market
 * is read again, and follows it while open. Until then it says it's
 * loading, and if the read fails, offers to try again.
 */
export function FreshBetDialog(props: TakeOtherSideDialogProps) {
  const { contract, hasLoaded, failed, retry } = useLiveContractWithStatus(props.contract)
  if (!hasLoaded)
    return <LoadingContent pastDelay error={failed ? READ_FAILED : null} retry={retry} floating />
  return <TakeOtherSideDialog {...props} contract={contract} />
}
