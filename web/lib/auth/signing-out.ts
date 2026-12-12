// Set when this page ends its session to leave for sign-in (signing out, or
// a session the API no longer accepts). It never unsets: the page goes on
// to load another. Until then, requests the page started still answer, and
// a 401 among them is the ended session, not a fault (web/lib/api/api.ts).

let signingOut = false

export const isSigningOut = () => signingOut

export const markSigningOut = () => {
  signingOut = true
}
