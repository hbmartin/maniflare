Client-common is the common code for the client. It can import from common/ and is imported by the web app in web/.

The API is called with the session cookie (`credentials: 'same-origin'`) at
the relative `/api`, so nothing has to be passed in for authentication; see
`client-common/src/lib/api.ts`. Live updates come over the same-origin `/ws`
socket (`common/src/api/websocket-client.ts`).
