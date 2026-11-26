import * as Clipboard from "expo-clipboard";
import { Platform, Share } from "react-native";

import { toast } from "@/src/components/ui";

// One-tap share: opens the phone's share sheet (TikTok, Instagram, Facebook, YouTube, messages...).
// On browsers without a share sheet, the link is copied instead.
export async function shareLink(message: string, url: string) {
  try {
    if (Platform.OS === "web") {
      const nav: any = typeof navigator !== "undefined" ? navigator : null;
      if (nav?.share) {
        await nav.share({ title: "VlBΞ", text: message, url });
        return;
      }
      await Clipboard.setStringAsync(`${message}\n${url}`);
      toast("Link copied. Paste it into any app to share.");
      return;
    }
    await Share.share(Platform.OS === "ios" ? { message, url } : { message: `${message}\n${url}` });
  } catch (e: any) {
    if (e?.name !== "AbortError") toast("Couldn't share. Copy this link: " + url);
  }
}
