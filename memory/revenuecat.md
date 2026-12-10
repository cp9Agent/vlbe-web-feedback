# RevenueCat — integrated (2026-12-10)
This file is a memory for interacting with the user's RevenueCat account via the integration proxy.

## Identifiers (from /setup response)
- rc_project_id: proj6759dd69
- apple_app_id: appaace491f1d
- play_app_id: appc6c0dc9080
- entitlement_lookup_key: pro
- offering_lookup_key: default
- Packages provisioned by default (subscriptions, NOT used by VlBΞ yet):
  - $rc_monthly -> prod91353a87f8 ($9.99 / P1M)
  - $rc_annual  -> prodbf1a1a9e84 ($79.99 / P1Y)
- Dashboard: https://app.revenuecat.com/projects/proj6759dd69
- Bundle id / package: com.emergent.socialglow.wfyyco
- Frontend .env: EXPO_PUBLIC_REVENUECAT_TEST_API_KEY / _IOS_API_KEY / _ANDROID_API_KEY (values in .env only)

## How VlBΞ uses it
- Coins are CONSUMABLE packs coins_100, coins_550, coins_1200, coins_6500 (src/iap.ts, getProducts NON_SUBSCRIPTION + purchaseStoreProduct).
- Consumables are outside the proxy's scope: the user must create these one-time products in Google Play Console / App Store Connect and import them into the RevenueCat project.
- Backend credits coins from the RevenueCat webhook (/api/webhooks/revenuecat, RC_WEBHOOK_AUTH + RC_WEBHOOK_HMAC_SECRET secrets).
- Android wallet shows only Google Play; web keeps Stripe/PayPal/Razorpay.

## Status check
curl -sS -H "$AUTH" "$INTEGRATION_PROXY_URL/internal/revenuecat/projects/4b956c30-c4e1-4932-a285-2ce52a1fc90b/status"
If project_state is earlier than project_created, re-fetch the playbook via integration expert.

## Later updates (integration proxy only — never the RevenueCat REST API)
- Upsert package: POST $INTEGRATION_PROXY_URL/internal/revenuecat/projects/4b956c30-c4e1-4932-a285-2ce52a1fc90b/products
- Remove package: DELETE .../products/%24rc_monthly
- Recover identifiers / keys: re-run idempotent /setup.

## Going live (user's steps)
1. Upload Google Play service-account JSON (and App Store .p8 key) in the RevenueCat dashboard.
2. Set up payments profiles in Play Console / App Store Connect.
3. Create one-time products coins_100, coins_550, coins_1200, coins_6500 in the stores and add them in RevenueCat.
4. Release build → test via Play internal testing / TestFlight → submit.
All steps are also in the FAQ section of the payments panel.
