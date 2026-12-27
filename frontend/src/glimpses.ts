import type { User } from "@/src/api";

export type Sticker = (
  | { id?: string; type: "poll"; question: string; options: string[]; my_vote?: number | null; counts?: number[] | null; total?: number | null }
  | { id?: string; type: "question"; prompt: string; answer_count?: number }
  | { id?: string; type: "mention"; username: string; user_id?: string }
  | { id?: string; type: "countdown"; title: string; ends_at: string }
  | { id?: string; type: "gif"; url: string; aspect: number }
  | { id?: string; type: "music"; deezer_id?: string; ext_id?: string | null; source?: string; sound_id?: string | null; path?: string | null; builtin?: string | null;
      title: string; artist: string; album?: string; cover?: string | null; url?: string | null;
      start_sec?: number; end_sec?: number; duration?: number; max_clip_sec?: number; volume?: number; original_volume?: number;
      fade_in?: number; fade_out?: number; loop?: boolean; beat_sync?: boolean; bpm?: number | null; label?: string | null;
      lyrics?: { t: number; text: string }[]; lyrics_available?: boolean; license?: string; contexts?: string[]; frame_rate?: number }
) & { show_start?: number | null; show_end?: number | null };

export type Glimpse = {
  stickers?: Sticker[];
  edit?: import("@/src/components/GlimpseRender").GlimpseEdit | null;
  glimpse_id: string; user_id: string; media_path?: string | null; media_type: "image" | "video" | "text"; text: string; bg: string;
  audience: "all" | "close"; created_at: string; expires_at: string; seen: boolean; liked: boolean; my_reaction?: string | null;
  revibe?: { post_id: string; user_id: string; username: string; kind: "drop" | "rush" } | null;
  view_count?: number; like_count?: number; reactions?: Record<string, number>; reply_count?: number; gift_count?: number; gift_coins?: number; live_stream_id?: string | null;
};
export type GlimpseGroup = { user: User; glimpses: Glimpse[]; has_unseen: boolean; close: boolean; live_stream_id?: string | null; is_me: boolean };

export const GLIMPSE_BGS: Record<string, [string, string]> = {
  obsidian: ["#0A0A0A", "#2A2433"], gold: ["#3A2A05", "#D4AF37"], aurora: ["#0F2027", "#2C9C8F"],
  sunset: ["#5B1A3A", "#F2994A"], ocean: ["#0B1E4A", "#3A8DDE"], rose: ["#3B0A2A", "#E2557A"],
};
export const GLIMPSE_REACTIONS = ["❤️", "🔥", "😂", "😮", "😢", "👏", "💎", "🎉"];

// Ring colors (same in light and dark: they sit on the avatar, not the theme surface).
export const RING = {
  unseen: ["#F7E7A1", "#D4AF37", "#B8860B"] as const,
  close: ["#7CF29A", "#22C55E", "#15803D"] as const,
  live: ["#FF7A7A", "#E5484D", "#B91C1C"] as const,
  seen: ["rgba(160,160,170,0.6)", "rgba(160,160,170,0.6)"] as const,
};
