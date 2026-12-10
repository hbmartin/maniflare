import {
  CashIcon,
  ChatIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CurrencyDollarIcon,
  ExclamationIcon,
  InformationCircleIcon,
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
import {
  createContext,
  ReactNode,
  useContext,
  useEffect,
  useState,
} from 'react'
import toast from 'react-hot-toast'
import { FollowMarketModal } from 'web/components/contract/follow-market-modal'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import { UserWatchedContractsButton } from 'web/components/notifications/watched-markets'
import { SwitchSetting } from 'web/components/switch-setting'
import { usePrivateUser, useUser } from 'web/hooks/use-user'
import { api } from 'web/lib/api/api'
import TrophyIcon from 'web/lib/icons/trophy-icon.svg'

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
export type NotificationSectionData = {
  label: string
  subscriptionTypes: Partial<notification_preference>[]
}

const answers: NotificationSectionData = {
  label: 'New Answers',
  subscriptionTypes: ['all_answers_on_watched_markets'],
}

const comments: NotificationSectionData = {
  label: 'New Comments',
  subscriptionTypes: [
    // TODO: combine these two
    'all_replies_to_my_comments_on_watched_markets',
    'all_replies_to_my_answers_on_watched_markets',
    'all_comments_on_contracts_with_shares_in_on_watched_markets',
    'all_comments_on_watched_markets',
  ],
}

const updates: NotificationSectionData = {
  label: 'Updates & Resolutions',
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
  label: 'Questions You Created',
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
  label: 'Users',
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
  subscriptionTypes: isAdmin
    ? ['invitee_joined', 'invitation_nominated']
    : ['invitee_joined'],
})
const leagues: NotificationSectionData = {
  label: 'Leagues',
  subscriptionTypes: ['league_changed'],
}
export const optOutAll: NotificationSectionData = {
  label: 'Opt Out',
  subscriptionTypes: ['opt_out_all'],
}

export const SectionRoutingContext = createContext<string | undefined>(
  undefined
)

export function NotificationSettings(props: {
  navigateToSection: string | undefined
  privateUser: PrivateUser
}) {
  const { navigateToSection } = props
  const user = useUser()
  const [showWatchModal, setShowWatchModal] = useState(false)

  return (
    <SectionRoutingContext.Provider value={navigateToSection}>
      <Col className={'gap-6 p-2'}>
        <Row className={'text-ink-700 gap-2 text-xl'}>
          {user ? (
            <UserWatchedContractsButton user={user} />
          ) : (
            <span>Watched Markets</span>
          )}
          <InformationCircleIcon
            className="text-ink-500 -mb-1 h-5 w-5 cursor-pointer"
            onClick={() => setShowWatchModal(true)}
          />
        </Row>
        <NotificationSection
          icon={<ChatIcon className={'h-6 w-6'} />}
          data={comments}
        />
        <NotificationSection
          icon={<LightBulbIcon className={'h-6 w-6'} />}
          data={answers}
        />
        <NotificationSection
          icon={<TrendingUpIcon className={'h-6 w-6'} />}
          data={updates}
        />
        <NotificationSection
          icon={<UserIcon className={'h-6 w-6'} />}
          data={yourMarkets}
        />
        <Row className={'text-ink-700 gap-2 text-xl'}>
          <span>Balance Changes</span>
        </Row>
        <NotificationSection
          icon={<CurrencyDollarIcon className={'h-6 w-6'} />}
          data={bonuses}
        />
        <NotificationSection
          icon={<CashIcon className={'h-6 w-6'} />}
          data={otherBalances}
        />
        <Row className={'text-ink-700 gap-2 text-xl'}>
          <span>General</span>
        </Row>
        <NotificationSection
          icon={<TrophyIcon className={'h-6 w-6'} />}
          data={leagues}
        />
        <NotificationSection
          icon={<UserIcon className={'h-6 w-6'} />}
          data={userInteractions}
        />
        <NotificationSection
          icon={<UserAddIcon className={'h-6 w-6'} />}
          data={invitations(user?.role === 'admin')}
        />
        <NotificationSection
          icon={<ExclamationIcon className={'h-6 w-6'} />}
          data={optOutAll}
        />
        <FollowMarketModal open={showWatchModal} setOpen={setShowWatchModal} />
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
      className={clsx(
        'text-ink-300 my-1 gap-1',
        highlight ? 'bg-primary-100 rounded-md p-1' : ''
      )}
    >
      <Col className="ml-3 gap-2 text-sm">
        <Row className="text-ink-700 gap-2 font-medium">
          <span>{description}</span>
        </Row>
        <Row className={'gap-4'}>
          <SwitchSetting
            checked={inAppEnabled}
            onChange={(newVal) =>
              attemptToChangeSetting({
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
              checked={emailEnabled}
              onChange={(newVal) =>
                attemptToChangeSetting({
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
        {error && <span className={'text-error'}>{error}</span>}
      </Col>
    </Row>
  )
}

export const NotificationSection = (props: {
  icon: ReactNode
  data: NotificationSectionData
}) => {
  const { icon, data } = props
  const { label, subscriptionTypes } = data
  const privateUser = usePrivateUser()!
  const navigateToSection = useContext(SectionRoutingContext)

  const expand =
    navigateToSection &&
    subscriptionTypes.includes(navigateToSection as notification_preference)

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
    <Col className={clsx('ml-2 gap-2')}>
      <Row
        className={'text-ink-600 mt-1 cursor-pointer items-center gap-2'}
        onClick={() => setExpanded(!expanded)}
      >
        {icon}
        <span>{label}</span>

        {expanded ? (
          <ChevronUpIcon className="text-ink-500 h-5 w-5 text-xs">
            Hide
          </ChevronUpIcon>
        ) : (
          <ChevronDownIcon className="text-ink-500 h-5 w-5 text-xs">
            Show
          </ChevronDownIcon>
        )}
      </Row>
      <Col className={clsx(expanded ? 'block' : 'hidden', 'gap-2 p-2')}>
        {subscriptionTypes.map((subType) => (
          <NotificationSettingLine
            key={subType}
            subscriptionTypeKey={subType as notification_preference}
            destinations={getUsersSavedPreference(
              subType as notification_preference,
              privateUser
            )}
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
  const {
    setting,
    subscriptionTypeKey,
    emailEnabled,
    newValue,
    inAppEnabled,
    setError,
  } = props
  const necessaryError =
    'This notification type is necessary. At least one destination must be enabled.'
  // Fall back to false for old deprecated reason types. They won't be able to change the setting though :(
  const necessarySetting =
    NOTIFICATION_DESCRIPTIONS[subscriptionTypeKey]?.necessary ?? false
  if (necessarySetting && setting === 'browser' && !emailEnabled && !newValue) {
    if (setError) {
      setError(necessaryError)
    }
    return true
  } else if (
    necessarySetting &&
    setting === 'email' &&
    !inAppEnabled &&
    !newValue
  ) {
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

  changeSetting({
    setting: setting,
    newValue: newValue,
    subscriptionTypeKey: subscriptionTypeKey,
    setEnabled: setEnabled,
  })
}

export const changeSetting = (props: {
  setting: 'browser' | 'email'
  newValue: boolean
  subscriptionTypeKey: notification_preference
  setEnabled?: (setting: boolean) => void
}) => {
  const { setting, newValue, subscriptionTypeKey, setEnabled } = props
  const loading = 'Changing Notifications Settings'
  const success = 'Changed Notification Settings!'
  toast
    .promise(
      api('update-notif-settings', {
        type: subscriptionTypeKey,
        medium: setting,
        enabled: newValue,
      }),
      {
        success,
        loading,
        error: 'Error changing notification settings. Try again?',
      }
    )
    .then(() => {
      if (setEnabled) {
        setEnabled(newValue)
      }
    })
}

export const getUsersSavedPreference = (
  key: notification_preference,
  privateUser: PrivateUser
) => {
  return getSavedNotificationDestinations(
    privateUser.notificationPreferences,
    key
  )
}
