import dynamic from 'next/dynamic'
import {
  CashIcon,
  ChatIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CurrencyDollarIcon,
  ExclamationIcon,
  LightBulbIcon,
  TrendingUpIcon,
  UserAddIcon,
  UserIcon,
} from '@heroicons/react/outline'
import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import clsx from 'clsx'
import { NOTIFICATION_DESCRIPTIONS } from 'common/notification'
import { PrivateUser } from 'common/user'
import {
  getSavedNotificationDestinations,
  notification_destination_types,
  notification_preference,
} from 'common/user-notification-preferences'
import { createContext, ReactNode, useContext, useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { InfoTip } from 'web/components/widgets/info-tip'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import { SwitchSetting } from 'web/components/switch-setting'
import { usePrivateUser, useUser } from 'web/hooks/use-user'
import { api } from 'web/lib/api/api'
import TrophyIcon from 'web/lib/icons/trophy-icon.svg'

const UserWatchedContractsButton = dynamic(
  () =>
    import('web/components/notifications/watched-markets').then(
      (m) => m.UserWatchedContractsButton
    ),
  { loading: () => <span role="status">Loading…</span> }
)

const emailsEnabled: Array<notification_preference> = [
  'all_comments_on_watched_markets',
  'all_replies_to_my_comments_on_watched_markets',
  'all_comments_on_contracts_with_shares_in_on_watched_markets',

  'all_answers_on_watched_markets',
  'all_replies_to_my_answers_on_watched_markets',

  'your_contract_closed',
  'all_comments_on_my_markets',
  'all_answers_on_my_markets',

  'resolutions_on_watched_markets_with_shares_in',
  'resolutions_on_watched_markets',

  'tagged_user', // missing tagged on contract description email
  'tagged_all_traders',
  'contract_from_followed_user',
  'unique_bettors_on_your_contract',
  'opt_out_all',
  'market_movements',
  // TODO: add these

  // 'on_new_follow',
  // maybe the following?
  // 'probability_updates_on_watched_markets',
  // 'limit_order_fills',
]
type NotificationSectionData = {
  label: string
  subscriptionTypes: Partial<notification_preference>[]
}

const answers: NotificationSectionData = {
  label: 'New answers',
  subscriptionTypes: ['all_answers_on_watched_markets'],
}

const comments: NotificationSectionData = {
  label: 'New comments',
  subscriptionTypes: [
    // TODO: combine these two
    'all_replies_to_my_comments_on_watched_markets',
    'all_replies_to_my_answers_on_watched_markets',
    'all_comments_on_contracts_with_shares_in_on_watched_markets',
    'all_comments_on_watched_markets',
  ],
}

const updates: NotificationSectionData = {
  label: 'Updates and results',
  subscriptionTypes: [
    'resolutions_on_watched_markets',
    'resolutions_on_watched_markets_with_shares_in',
    'market_movements',
    'all_votes_on_watched_markets',
    'poll_close_on_watched_markets',
    'bounty_canceled',
  ],
}
const yourMarkets: NotificationSectionData = {
  label: 'Markets you created',
  subscriptionTypes: [
    // 'your_contract_closed',
    'all_comments_on_my_markets',
    'all_answers_on_my_markets',
    'subsidized_your_market',
    'bounty_added',
    'vote_on_your_contract',
    'your_poll_closed',
    'review_on_your_market',
    'review_updated_on_your_market',
    'market_follows',
  ],
}
const bonuses: NotificationSectionData = {
  label: 'Bonuses',
  subscriptionTypes: [
    'betting_streaks',
    'unique_bettors_on_your_contract',
    'quest_payout',
    'bounty_awarded',
  ],
}
const otherBalances: NotificationSectionData = {
  label: 'Other',
  subscriptionTypes: ['loan_income', 'limit_order_fills', 'liquidity_returned'],
}
const userInteractions: NotificationSectionData = {
  label: 'Members',
  subscriptionTypes: [
    'tagged_user',
    'tagged_all_traders',
    'on_new_follow',
    'contract_from_followed_user',
    'user_liked_your_content',
  ],
}
// Admins also hear of each Nomination; for anyone else it never comes.
const invitations = (isAdmin: boolean): NotificationSectionData => ({
  label: 'Invitations',
  subscriptionTypes: isAdmin ? ['invitee_joined', 'invitation_nominated'] : ['invitee_joined'],
})
const leagues: NotificationSectionData = {
  label: 'Leagues',
  subscriptionTypes: ['league_changed'],
}
const optOutAll: NotificationSectionData = {
  label: 'Opt Out',
  subscriptionTypes: ['opt_out_all'],
}

const SectionRoutingContext = createContext<string | undefined>(undefined)

export function NotificationSettings(props: {
  navigateToSection: string | undefined
  privateUser: PrivateUser
}) {
  const { navigateToSection } = props
  const user = useUser()

  return (
    <SectionRoutingContext.Provider value={navigateToSection}>
      <Col className="gap-2 py-2">
        <p className="text-ink-700 mb-2">
          Choose what appears in your inbox and what reaches you by email.
        </p>
        <Row className="text-ink-900 mt-3 items-center gap-1 text-lg font-semibold">
          {user ? <UserWatchedContractsButton user={user} /> : <span>Followed markets</span>}
          <InfoTip title="Followed markets">
            Follow a market to hear about activity there. Choose the kinds of updates you want
            below.
          </InfoTip>
        </Row>
        <NotificationSection icon={<ChatIcon className={'h-6 w-6'} />} data={comments} />
        <NotificationSection icon={<LightBulbIcon className={'h-6 w-6'} />} data={answers} />
        <NotificationSection icon={<TrendingUpIcon className={'h-6 w-6'} />} data={updates} />
        <NotificationSection icon={<UserIcon className={'h-6 w-6'} />} data={yourMarkets} />
        <h2 className="text-ink-900 mt-3 text-lg font-semibold">Balance changes</h2>
        <NotificationSection icon={<CurrencyDollarIcon className={'h-6 w-6'} />} data={bonuses} />
        <NotificationSection icon={<CashIcon className={'h-6 w-6'} />} data={otherBalances} />
        <h2 className="text-ink-900 mt-3 text-lg font-semibold">Community</h2>
        <NotificationSection icon={<TrophyIcon className={'h-6 w-6'} />} data={leagues} />
        <NotificationSection icon={<UserIcon className={'h-6 w-6'} />} data={userInteractions} />
        <NotificationSection
          icon={<UserAddIcon className={'h-6 w-6'} />}
          data={invitations(user?.role === 'admin')}
        />
        <NotificationSection icon={<ExclamationIcon className={'h-6 w-6'} />} data={optOutAll} />
      </Col>
    </SectionRoutingContext.Provider>
  )
}

function NotificationSettingLine(props: {
  description: string
  subscriptionTypeKey: notification_preference
  destinations: notification_destination_types[]
  optOutAll: notification_destination_types[]
}) {
  const { description, subscriptionTypeKey, destinations, optOutAll } = props
  const previousInAppValue = destinations.includes('browser')
  const previousEmailValue = destinations.includes('email')
  const [inAppEnabled, setInAppEnabled] = useState(previousInAppValue)
  const [emailEnabled, setEmailEnabled] = useState(previousEmailValue)
  const [error, setError] = useState<string>('')
  const [pending, setPending] = useState(false)

  useEffect(() => {
    setInAppEnabled(previousInAppValue)
  }, [previousInAppValue])
  useEffect(() => {
    setEmailEnabled(previousEmailValue)
  }, [previousEmailValue])

  const navigateToSection = useContext(SectionRoutingContext)
  const highlight = navigateToSection === subscriptionTypeKey
  const isOptOutSection = subscriptionTypeKey === 'opt_out_all'

  return (
    <Row
      className={clsx('text-ink-300 my-1 gap-1', highlight ? 'bg-primary-100 rounded-md p-1' : '')}
    >
      <Col className="ml-3 gap-2 text-sm">
        <Row className="text-ink-700 gap-2 font-medium">
          <span>{description}</span>
        </Row>
        <Row className={'gap-4'}>
          <SwitchSetting
            context={description}
            pending={pending}
            checked={inAppEnabled}
            onChange={(newVal) =>
              attemptToChangeSetting({
                setPending,
                setting: 'browser',
                newValue: newVal,
                subscriptionTypeKey: subscriptionTypeKey,
                emailEnabled: emailEnabled,
                inAppEnabled: inAppEnabled,
                setError: setError,
                setEnabled: setInAppEnabled,
              })
            }
            label={'Web'}
            disabled={optOutAll.includes('browser')}
            colorMode={isOptOutSection ? 'warning' : 'primary'}
          />
          {emailsEnabled.includes(subscriptionTypeKey) && (
            <SwitchSetting
              context={description}
              pending={pending}
              checked={emailEnabled}
              onChange={(newVal) =>
                attemptToChangeSetting({
                  setPending,
                  setting: 'email',
                  newValue: newVal,
                  subscriptionTypeKey: subscriptionTypeKey,
                  emailEnabled: emailEnabled,
                  inAppEnabled: inAppEnabled,
                  setError: setError,
                  setEnabled: setEmailEnabled,
                })
              }
              colorMode={isOptOutSection ? 'warning' : 'primary'}
              label={'Email'}
              disabled={optOutAll.includes('email')}
            />
          )}
        </Row>
        {error && (
          <span role="alert" className="text-scarlet-600">
            {error}
          </span>
        )}
      </Col>
    </Row>
  )
}

const NotificationSection = (props: { icon: ReactNode; data: NotificationSectionData }) => {
  const { icon, data } = props
  const { label, subscriptionTypes } = data
  const privateUser = usePrivateUser()!
  const navigateToSection = useContext(SectionRoutingContext)

  const expand =
    !!navigateToSection && subscriptionTypes.includes(navigateToSection as notification_preference)

  // Not sure how to prevent re-render (and collapse of an open section)
  // due to a private user settings change. Just going to persist expanded state here
  const [expanded, setExpanded] = usePersistentInMemoryState(
    expand ?? false,
    'notifs-section-open-' + subscriptionTypes.join('-')
  )

  // Not working as the default value for expanded, so using a useEffect
  useEffect(() => {
    if (expand) setExpanded(true)
  }, [expand, setExpanded])

  return (
    <Col className="bg-canvas-0 border-ink-200 rounded-xl border">
      <button
        type="button"
        aria-expanded={expanded}
        className="text-ink-900 hover:bg-canvas-50 flex min-h-12 items-center gap-3 rounded-xl px-3 text-left font-semibold"
        onClick={() => setExpanded(!expanded)}
      >
        {icon}
        <span className="flex-1">{label}</span>

        {expanded ? (
          <ChevronUpIcon className="text-ink-500 h-5 w-5 text-xs">Hide</ChevronUpIcon>
        ) : (
          <ChevronDownIcon className="text-ink-500 h-5 w-5 text-xs">Show</ChevronDownIcon>
        )}
      </button>
      <Col className={clsx(!expanded && 'hidden', 'divide-ink-200 divide-y px-2 pb-2')}>
        {subscriptionTypes.map((subType) => (
          <NotificationSettingLine
            key={subType}
            subscriptionTypeKey={subType as notification_preference}
            destinations={getUsersSavedPreference(subType as notification_preference, privateUser)}
            description={NOTIFICATION_DESCRIPTIONS[subType].simple}
            optOutAll={
              subType === 'opt_out_all' || subType === 'your_contract_closed'
                ? []
                : getUsersSavedPreference('opt_out_all', privateUser)
            }
          />
        ))}
      </Col>
    </Col>
  )
}

export const notificationIsNecessary = (props: {
  setting: 'browser' | 'email'
  subscriptionTypeKey: notification_preference
  emailEnabled: boolean
  newValue: boolean
  inAppEnabled: boolean
  setError?: (error: string) => void
}) => {
  const { setting, subscriptionTypeKey, emailEnabled, newValue, inAppEnabled, setError } = props
  const necessaryError =
    'This notification type is necessary. At least one destination must be enabled.'
  // Fall back to false for old deprecated reason types. They won't be able to change the setting though :(
  const necessarySetting = NOTIFICATION_DESCRIPTIONS[subscriptionTypeKey]?.necessary ?? false
  if (necessarySetting && setting === 'browser' && !emailEnabled && !newValue) {
    if (setError) {
      setError(necessaryError)
    }
    return true
  } else if (necessarySetting && setting === 'email' && !inAppEnabled && !newValue) {
    if (setError) {
      setError(necessaryError)
    }
    return true
  }
  return false
}

const attemptToChangeSetting = (props: {
  setting: 'browser' | 'email'
  newValue: boolean
  subscriptionTypeKey: notification_preference
  emailEnabled: boolean
  inAppEnabled: boolean
  setError: (error: string) => void
  setPending: (pending: boolean) => void
  setEnabled?: (setting: boolean) => void
}) => {
  const {
    setting,
    newValue,
    subscriptionTypeKey,
    emailEnabled,
    inAppEnabled,
    setError,
    setEnabled,
  } = props
  if (
    notificationIsNecessary({
      setting: setting,
      subscriptionTypeKey: subscriptionTypeKey,
      emailEnabled: emailEnabled,
      newValue: newValue,
      inAppEnabled: inAppEnabled,
      setError: setError,
    })
  ) {
    return
  }

  setError('')
  props.setPending(true)
  changeSetting({
    setting: setting,
    newValue: newValue,
    subscriptionTypeKey: subscriptionTypeKey,
    setEnabled: setEnabled,
    setError,
  }).finally(() => props.setPending(false))
}

export const changeSetting = async (props: {
  setError?: (error: string) => void
  setting: 'browser' | 'email'
  newValue: boolean
  subscriptionTypeKey: notification_preference
  setEnabled?: (setting: boolean) => void
}) => {
  const { setting, newValue, subscriptionTypeKey, setEnabled } = props
  try {
    await api('update-notif-settings', {
      type: subscriptionTypeKey,
      medium: setting,
      enabled: newValue,
    })
    setEnabled?.(newValue)
    toast.success('Inbox settings saved')
  } catch {
    const message = 'Couldn’t save this change. Try again.'
    if (props.setError) props.setError(message)
    else toast.error(message)
  }
}

export const getUsersSavedPreference = (key: notification_preference, privateUser: PrivateUser) => {
  return getSavedNotificationDestinations(privateUser.notificationPreferences, key)
}
