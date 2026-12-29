import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ActivityIndicator, Pressable, Text } from "react-native";

import { api, User } from "@/src/api";
import { toast } from "@/src/components/ui";
import { font, radius, spacing, useTheme } from "@/src/theme";

// Fixed gold so it pops on both the dark live overlay and the themed cards.
const GOLD = "#F5B301";

// One tap: post a "thank you" shoutout card for a top gifter and let them know.
export function ShoutoutButton({ fan }: { fan: User; dark?: boolean }) {
  const { colors } = useTheme();
  const qc = useQueryClient();
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const go = async () => {
    setState("busy");
    try {
      await api("/me/shoutout", { method: "POST", body: { user_id: fan.user_id } });
      toast(`Shoutout posted for ${fan.name} 🏆`);
      qc.invalidateQueries({ queryKey: ["posts"] });
      setState("done");
    } catch (e: any) {
      toast(e.message);
      setState("idle");
    }
  };
  return (
    <Pressable testID={`shoutout-${fan.user_id}`} disabled={state !== "idle"} onPress={go}
      style={{ minHeight: 44, paddingHorizontal: spacing.md, borderRadius: radius.pill, backgroundColor: GOLD, justifyContent: "center", opacity: state === "done" ? 0.6 : 1 }}>
      {state === "busy" ? <ActivityIndicator color={colors.onGold} /> : (
        <Text style={{ fontFamily: font, fontWeight: "800", fontSize: 13, color: colors.onGold }}>{state === "done" ? "Thanked ✓" : "Thank them"}</Text>
      )}
    </Pressable>
  );
}
