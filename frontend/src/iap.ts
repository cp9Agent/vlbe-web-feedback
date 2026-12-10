import { Platform } from "react-native";

// App Store / Google Play coin packs via RevenueCat (Emergent-connected project). Phones only — the web keeps card checkout.
// Product IDs in the stores must match VlBΞ's pack ids (coins_100, coins_550, coins_1200, coins_6500).
// Dev builds / Expo Go use RevenueCat's Test Store key; release builds use the real store keys.
const KEY = (__DEV__ ? process.env.EXPO_PUBLIC_REVENUECAT_TEST_API_KEY
  : Platform.select({ ios: process.env.EXPO_PUBLIC_REVENUECAT_IOS_API_KEY, android: process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY })) ?? "";
let Purchases: any = null;
let configured = false;

function sdk() {
  if (Platform.OS === "web" || !KEY) return null;
  if (!Purchases) {
    try { Purchases = require("react-native-purchases").default; } catch { return null; }
  }
  return Purchases;
}

export const iapAvailable = () => !!sdk();

// Configure once at app start (module scope), then bind identity on sign-in.
(() => {
  const P = sdk();
  if (!P) return;
  try {
    P.setLogLevel?.(__DEV__ ? P.LOG_LEVEL?.DEBUG ?? "DEBUG" : P.LOG_LEVEL?.WARN ?? "WARN");
    P.configure({ apiKey: KEY });
    configured = true;
  } catch (e) { console.warn("RevenueCat unavailable:", e); }
})();

let identityError: string | null = null;
export const iapIdentityError = () => identityError;

export async function iapLogin(userId: string) {
  const P = sdk();
  if (!P || !configured) return;
  try {
    await P.logIn(userId);
    identityError = null;
  } catch (e: any) {
    identityError = String(e?.message ?? e);  // purchases stay blocked until identity is bound
  }
}

export async function iapLogout() {
  const P = sdk();
  if (P && configured) { try { await P.logOut(); } catch {} }
}

// Prices from the store, keyed by pack id.
export async function iapPrices(ids: string[]): Promise<Record<string, string>> {
  const P = sdk();
  if (!P || !configured) return {};
  try {
    const prods = await P.getProducts(ids, P.PRODUCT_CATEGORY?.NON_SUBSCRIPTION ?? "NON_SUBSCRIPTION");
    return Object.fromEntries(prods.map((p: any) => [p.identifier, p.priceString]));
  } catch { return {}; }
}

// Missing coins? Ask the store for this account's recent one-time purchases so the server can recheck them.
export async function iapRecentPurchases(): Promise<{ transaction_id: string; product_id: string; purchase_date: string }[]> {
  const P = sdk();
  if (!P || !configured) throw new Error("Store purchases aren't available on this device");
  const info = await P.restorePurchases();
  return (info?.nonSubscriptionTransactions ?? []).map((t: any) => ({
    transaction_id: t.transactionIdentifier, product_id: t.productIdentifier, purchase_date: t.purchaseDate,
  }));
}

// Returns true if the store charged the user; coins are added by the server webhook.
export async function iapBuy(id: string): Promise<boolean> {
  const P = sdk();
  if (!P || !configured) throw new Error("In-app purchases aren't set up yet");
  const who = (await P.getCustomerInfo()).originalAppUserId as string;
  if (who.startsWith("$RCAnonymousID:")) throw new Error(identityError ? `Store sign-in failed: ${identityError}` : "Still signing you in to the store — try again in a moment");
  const [prod] = await P.getProducts([id], P.PRODUCT_CATEGORY?.NON_SUBSCRIPTION ?? "NON_SUBSCRIPTION");
  if (!prod) throw new Error("That coin pack isn't in the store yet");
  try {
    await P.purchaseStoreProduct(prod);
    return true;
  } catch (e: any) {
    if (e?.userCancelled) return false;
    throw new Error("Purchase couldn't be completed");
  }
}
