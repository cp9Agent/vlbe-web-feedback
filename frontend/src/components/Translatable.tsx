import { useState } from "react";
import { Pressable, Text, TextStyle, StyleProp } from "react-native";

import { api } from "@/src/api";
import { isEnglish, nativeName, useLang } from "@/src/i18n";
import { UT } from "@/src/i18n/patch";
import { toast } from "@/src/components/ui";
import { font, makeStyles } from "@/src/theme";

export async function translateText(text: string): Promise<string> {
  return (await api<{ text: string }>("/translate", { method: "POST", body: { text } })).text;
}

// People's posts and chats stay as written; tap "Translate" to read them in your app language.
export function TranslatableText({ text, style, linkStyle, testID }: { text: string; style?: StyleProp<TextStyle>; linkStyle?: StyleProp<TextStyle>; testID: string }) {
  const s = useStyles();
  const lang = useLang();
  const [out, setOut] = useState<string | null>(null);
  const [showing, setShowing] = useState(false);
  const [busy, setBusy] = useState(false);
  const toggle = async () => {
    if (showing) return setShowing(false);
    if (out) return setShowing(true);
    setBusy(true);
    try {
      setOut(await translateText(text));
      setShowing(true);
    } catch (e: any) {
      toast(e.message);
    }
    setBusy(false);
  };
  return (
    <>
      <UT testID={testID} style={style}>{showing && out ? out : text}</UT>
      <Pressable testID={`${testID}-translate`} hitSlop={8} onPress={toggle} style={{ alignSelf: "flex-start", minHeight: 28, justifyContent: "center" }}>
        <Text style={[s.link, linkStyle]}>{busy ? "Translating…" : showing ? "See original" : isEnglish(lang) ? "Translate" : `Translate · ${nativeName(lang)}`}</Text>
      </Pressable>
    </>
  );
}

const useStyles = makeStyles((c) => ({
  link: { fontFamily: font, fontWeight: "700", fontSize: 12, color: c.muted },
}));
