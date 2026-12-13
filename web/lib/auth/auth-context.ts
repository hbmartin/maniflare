'use client'
import { createContext } from 'react'
import { type PrivateUser, type User } from 'common/user'

// Either we haven't looked up the logged in user yet (undefined), or we know
// the user is not logged in (null), or we know the user is logged in.
export type AuthUser =
  | undefined
  | null
  | {
      user: User | undefined
      privateUser: PrivateUser | undefined
      authLoaded: boolean
      profileLoadFailed?: boolean
    }

export const AuthContext = createContext<AuthUser>(undefined)
