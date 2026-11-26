import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import { Platform } from "react-native";

import { authHeader, BASE } from "@/src/api";
import { toast } from "@/src/components/ui";

// Share a picture made by the backend (e.g. the live recap card) to any app.
// Phone: downloads it and opens the share sheet. Browser: shares the file if supported, otherwise downloads it.
export async function shareImage(path: string, filename: string, text: string) {
  try {
    if (Platform.OS === "web") {
      const r = await fetch(`${BASE}${path}`, { headers: authHeader() });
      if (!r.ok) throw new Error("Couldn't make the picture");
      const blob = await r.blob();
      const file = new File([blob], filename, { type: "image/png" });
      const nav: any = typeof navigator !== "undefined" ? navigator : null;
      if (nav?.canShare?.({ files: [file] })) {
        await nav.share({ files: [file], text });
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast("Picture saved. Post it anywhere!");
      return;
    }
    const dest = `${FileSystem.cacheDirectory}${filename}`;
    const res = await FileSystem.downloadAsync(`${BASE}${path}`, dest, { headers: authHeader() });
    if (res.status !== 200) throw new Error("Couldn't make the picture");
    if (!(await Sharing.isAvailableAsync())) throw new Error("Sharing isn't available on this device");
    await Sharing.shareAsync(res.uri, { mimeType: "image/png", dialogTitle: text, UTI: "public.png" });
  } catch (e: any) {
    if (e?.name !== "AbortError") toast(e?.message ?? "Couldn't share the picture");
  }
}
