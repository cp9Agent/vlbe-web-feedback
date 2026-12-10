# Auth testing — Sign in with Apple
- Endpoint: POST /api/auth/apple {identity_token, name?, email?} → {token, user} (VlBΞ JWT, same as email login).
- Verifies RS256 against https://appleid.apple.com/auth/keys, issuer https://appleid.apple.com, audience from backend env APPLE_AUDIENCES ("com.emergent.socialglow.wfyyco,host.exp.Exponent").
- Users keyed by apple_sub (unique partial index). Verified Apple email matching an existing account links to it.
- Button only renders on iOS when AppleAuthentication.isAvailableAsync() is true (hidden on Android/web).
- Real button flow needs an Apple ID on a real iPhone (dev/production build or Expo Go on iOS). Invalid/forged token must return 401.
