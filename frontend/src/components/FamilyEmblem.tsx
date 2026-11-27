import { Image } from "expo-image";
import { Text, View } from "react-native";

import { imgSrc } from "@/src/api";
import { Avatar } from "@/src/components/ui";

export type Emblem = { type: "image"; path: string } | { type: "custom"; text: string; bg: string; fg: string; shape: "shield" | "circle" | "diamond" | "hex" };
export type FamilyBadgeData = { name?: string; emoji?: string; emblem?: Emblem | null; tier?: "bronze" | "silver" | "gold"; sub_days?: number; next_tier_days?: number | null };

// Subscriber tiers (fixed metal colours in both themes): bronze from day one, silver after 3 months, gold after 6.
export const TIER_COLORS = { bronze: "#CD7F32", silver: "#C0C7D1", gold: "#F5B301" } as const;

// Emblem colours are the streamer's own art: identical in light and dark themes.
export function EmblemArt({ emblem, size = 18 }: { emblem: Emblem; size?: number }) {
  if (emblem.type === "image") {
    return <Image testID="family-emblem-image" source={imgSrc(emblem.path)} style={{ width: size, height: size, borderRadius: size * 0.25 }} contentFit="cover" />;
  }
  const shape = emblem.shape === "circle" ? { borderRadius: size / 2 }
    : emblem.shape === "diamond" ? { borderRadius: size * 0.15, transform: [{ rotate: "45deg" }] }
    : emblem.shape === "hex" ? { borderRadius: size * 0.3 }
    : { borderTopLeftRadius: size * 0.15, borderTopRightRadius: size * 0.15, borderBottomLeftRadius: size / 2, borderBottomRightRadius: size / 2 };
  const inner = emblem.shape === "diamond" ? size * 0.78 : size;
  return (
    <View testID="family-emblem-custom" style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <View style={[{ position: "absolute", width: inner, height: inner, backgroundColor: emblem.bg, borderWidth: Math.max(1, size / 14), borderColor: "#00000055" }, shape]} />
      <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: emblem.fg, fontWeight: "900", fontSize: size * (emblem.text.length > 2 ? 0.32 : 0.42), maxWidth: size * 0.86, textAlign: "center" }}>{emblem.text}</Text>
    </View>
  );
}

// Family perk on the streamer's lives: a subscriber's photo framed in the family colour with the emblem on the corner.
export function FamilyFramedAvatar({ uri, name, fb, size = 26, testID }: { uri?: string | null; name: string; fb: FamilyBadgeData & { chat_color?: string | null }; size?: number; testID?: string }) {
  const ring = fb.tier ? TIER_COLORS[fb.tier] : (fb.emblem?.type === "custom" ? fb.emblem.bg : null) || fb.chat_color || TIER_COLORS.gold;
  return (
    <View testID={testID} style={{ width: size + 8, height: size + 8 }}>
      <View testID={fb.tier ? `family-tier-${fb.tier}` : undefined} style={{ width: size + 6, height: size + 6, borderRadius: (size + 6) / 2, borderWidth: fb.tier === "gold" ? 4 : 3, borderColor: ring, alignItems: "center", justifyContent: "center" }}>
        <Avatar uri={uri} name={name} size={size} />
      </View>
      {(fb.emblem || fb.emoji) && (
        <View style={{ position: "absolute", right: -2, bottom: -2 }}>
          {fb.emblem ? <EmblemArt emblem={fb.emblem} size={14} /> : <Text style={{ fontSize: 11 }}>{fb.emoji}</Text>}
        </View>
      )}
    </View>
  );
}

// Shown next to the streamer's name and their subscribers' names.
export function FamilyBadge({ fb, size = 16, testID }: { fb?: FamilyBadgeData | null; size?: number; testID?: string }) {
  if (!fb || (!fb.emblem && !fb.emoji)) return null;
  return (
    <View testID={testID ?? "family-badge"} style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
      {!!fb.emblem && (fb.tier
        ? <View testID={`family-badge-tier-${fb.tier}`} style={{ padding: 1, borderRadius: size * 0.35, borderWidth: 2, borderColor: TIER_COLORS[fb.tier] }}><EmblemArt emblem={fb.emblem} size={size - 2} /></View>
        : <EmblemArt emblem={fb.emblem} size={size} />)}
      {!!fb.emoji && (fb.tier && !fb.emblem
        ? <View testID={`family-badge-tier-${fb.tier}`} style={{ paddingHorizontal: 2, borderRadius: size, borderWidth: 2, borderColor: TIER_COLORS[fb.tier] }}><Text style={{ fontSize: size * 0.75 }}>{fb.emoji}</Text></View>
        : <Text style={{ fontSize: size * 0.85 }}>{fb.emoji}</Text>)}
    </View>
  );
}
