// The id of the User this page is signed in as, once known. Signing in or
// out reloads the page, so it never changes to another User; the auth
// context sets it when the User loads.

export const CACHED_USER_KEY = 'CACHED_USER_KEY_V2'

let signedInUserId: string | undefined

export const getSignedInUserId = () => signedInUserId

export const setSignedInUserId = (id: string | undefined) => {
  signedInUserId = id
}
