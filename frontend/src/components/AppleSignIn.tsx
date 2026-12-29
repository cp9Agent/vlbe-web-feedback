import * as AppleAuthentication from "expo-apple-authentication";
import { useEffect, useState } from "react";
import { Platform } from "react-native";

import { useAuth } from "@/src/auth";
import { toast } from "@/src/components/ui";
import { radius, useTheme } from "@/src/theme";

// Native "Sign in with Apple" button — iPhone/iPad only (hidden on Android and web).
export function AppleSignInButton() {
  const { appleLogin } = useAuth();
  const { scheme } = useTheme();
  const [ok, setOk] = useState(false);
  useEffect(() => {
    if (Platform.OS === "ios") AppleAuthentication.isAvailableAsync().then(setOk).catch(() => setOk(false));
  }, []);
  if (!ok) return null;
  const press = async () => {
    try {
      const c = await AppleAuthentication.signInAsync({
        requestedScopes: [AppleAuthentication.AppleAuthenticationScope.FULL_NAME, AppleAuthentication.AppleAuthenticationScope.EMAIL],
      });
      if (!c.identityToken) throw new Error("Apple didn't return a sign-in token");
      const name = [c.fullName?.givenName, c.fullName?.familyName].filter(Boolean).join(" ") || null;  // only sent the first time
      await appleLogin(c.identityToken, name, c.email, c.authorizationCode);
    } catch (e: any) {
      if (e?.code === "ERR_REQUEST_CANCELED") return;
      toast(e?.message ?? "Apple sign-in failed");
    }
  };
  return (
    <AppleAuthentication.AppleAuthenticationButton
      testID="apple-login-button"
      buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
      buttonStyle={scheme === "dark" ? AppleAuthentication.AppleAuthenticationButtonStyle.BLACK : AppleAuthentication.AppleAuthenticationButtonStyle.WHITE_OUTLINE}
      cornerRadius={radius.pill}
      style={{ height: 52, width: "100%" }}
      onPress={press}
    />
  );
}
