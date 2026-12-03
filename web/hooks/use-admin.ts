import { useUser } from './use-user'

// Roles are on the User (an Admin sets them); most Users have none.

export const useAdmin = () => useUser()?.role === 'admin'

export const useAdminOrMod = () => {
  const role = useUser()?.role
  return role === 'admin' || role === 'mod'
}

export const useTrusted = () => useUser()?.role === 'mod'

export const useDev = () => {
  return process.env.NODE_ENV === 'development'
}
