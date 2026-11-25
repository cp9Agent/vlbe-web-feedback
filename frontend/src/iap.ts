import { Platform } from "react-native";

// App Store / Google Play coin packs via RevenueCat. Native builds only (not Expo Go or web).
// Product IDs in the stores must match TapIn's pack ids (coins_100, coins_550, coins_1200, coins_6500).
const KEY = Platform.select({ ios: process.env.EXPO_PUBLIC_RC_IOS_KEY, android: process.env.EXPO_PUBLIC_RC_ANDROID_KEY }) ?? "";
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

export async function iapLogin(userId: string) {
  const P = sdk();
  if (!P) return;
  try {
    if (!configured) { P.configure({ apiKey: KEY, appUserID: userId }); configured = true; }
    else await P.logIn(userId);
  } catch {}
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

// Returns true if the store charged the user; coins are added by the server webhook.
export async function iapBuy(id: string): Promise<boolean> {
  const P = sdk();
  if (!P || !configured) throw new Error("In-app purchases aren't set up yet");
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
