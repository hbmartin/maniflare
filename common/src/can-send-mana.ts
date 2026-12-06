import { isUserBanned } from './ban-utils'
import { User, UserBan } from './user'

export function canSendMana(user: User, bans: UserBan[]) {
  if (user.userDeleted) {
    return {
      canSend: false,
      message: 'Your account is deleted.',
    }
  }

  if (isUserBanned(bans, 'trading')) {
    return {
      canSend: false,
      message: 'You are banned from trading, which includes sending managrams.',
    }
  }

  // Check granular posting ban (or legacy isBannedFromPosting)
  if (isUserBanned(bans, 'posting') || user.isBannedFromPosting) {
    return {
      canSend: false,
      message: 'You are banned from posting, which includes sending managrams.',
    }
  }

  return {
    canSend: true,
    message: '',
  }
}
