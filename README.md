# mwstack-react-auth

## Signing in

Always leave for the auth service through `authPageUrl`, for the login page and for signup, forgot and reset password:

```tsx
import { authPageUrl } from "@mwstack/auth";

window.location.href = authPageUrl(config.loginURL); // comes back to the current page signed in
```

It adds a random login state to `redirect_url`, and `AuthHandler` only accepts a returned `#token=` when that state
matches the one stored in this browser. Without that, a crafted link carrying someone else's token would sign the
visitor into that account. The state is kept in `localStorage`, so a reset link opened in another tab of the same
browser still works; a reset link opened on another device just leaves you on the app's sign-in page.

Links built by hand (`?redirect_url=...` without the state) no longer sign anyone in.

## Staying signed in

Pass the auth service's refresh endpoint and the provider keeps the login token fresh: it swaps it for a new one
shortly before it expires, every minute while the app is open, when the page becomes visible again and when the
device comes back online.

```tsx
<AuthProvider refreshUrl="https://auth.example/user/token/refresh">...</AuthProvider>
```

`refreshToken()` from `useAuthContext()` does the same on demand, e.g. after a 401: it resolves to the new token, or
null when the session has ended (send the user to sign in) or the service could not be reached. Without
`refreshUrl` the login ends when the token expires, as before.
