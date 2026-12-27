import { BASE, loadToken, type Post, type User } from "@/src/api";
import type { GlimpseEdit } from "@/src/components/GlimpseRender";

export const LOOPZ_DURATIONS = [
  { sec: 6, label: "Quick Loop", hint: "Seamless 6-second loop" },
  { sec: 15, label: "15s", hint: "Short story" },
  { sec: 30, label: "30s", hint: "Classic loop" },
  { sec: 60, label: "60s", hint: "One minute" },
  { sec: 90, label: "90s", hint: "Extended" },
  { sec: 180, label: "3 min", hint: "Long form" },
  { sec: 300, label: "5 min", hint: "Deep dive" },
  { sec: 600, label: "10 min", hint: "Full episode" },
] as const;

export const LOOPZ_TABS = [
  { id: "foryou", label: "For You" }, { id: "following", label: "Following" }, { id: "friends", label: "Friends" },
  { id: "trending", label: "Trending" }, { id: "new", label: "New Creators" }, { id: "music", label: "Music" },
  { id: "comedy", label: "Comedy" }, { id: "gaming", label: "Gaming" }, { id: "fashion", label: "Fashion" },
  { id: "sports", label: "Sports" }, { id: "education", label: "Education" }, { id: "lifestyle", label: "Lifestyle" },
] as const;

export const LOOPZ_CATEGORIES = ["comedy", "gaming", "fashion", "sports", "education", "lifestyle", "music"] as const;

export const SCREENCAST_LAYOUTS = [
  { id: "full", label: "Full Screen", icon: "scan-outline" },
  { id: "pip", label: "Picture-in-Picture", icon: "browsers-outline" },
  { id: "split", label: "Split Screen", icon: "pause-outline" },
  { id: "guest_grid", label: "Guest Grid", icon: "grid-outline" },
  { id: "spotlight", label: "Spotlight", icon: "expand-outline" },
  { id: "smart", label: "Smart Layout", icon: "sparkles-outline" },
] as const;

export type LoopzMode = "standard" | "quick" | "remix" | "continue" | "chain" | "together" | "vibe_back";

export type LoopzPermissions = {
  comments: boolean; remix: boolean; continue: boolean; download: boolean; sound_reuse: boolean; gifts: boolean;
};

export type LoopzSound = {
  sound_key: string; title: string; artist?: string; cover?: string | null; url?: string | null; path?: string | null;
  duration?: number; source?: string; license?: string; reuse_allowed?: boolean; original?: boolean; owner_id?: string | null;
  genre?: string; mood?: string; region?: string | null; blocked_regions?: string[]; stream_id?: string | null; usage_count?: number;
  favorited?: boolean;
};

export type LoopzClipMeta = { id?: string; media_path?: string; media_type?: "video" | "image"; duration_ms?: number; start?: number; end?: number; speed?: number; reverse?: boolean; freeze?: boolean; uri?: string };

export type LoopzStudio = {
  clips?: LoopzClipMeta[]; speed?: number; speed_ramp?: boolean; reverse?: boolean; freeze?: boolean; loop?: boolean; seamless_loop?: boolean;
  transition?: string; layout?: string; aspect?: "9:16" | "16:9" | "1:1" | "4:5"; stabilize?: boolean;
  color_grade?: { preset?: string; intensity?: number }; beauty?: string | null; lighting?: string | null; green_screen?: boolean;
  remove_bg?: boolean; ar_effect?: string | null; animated_text?: string | null; pip?: boolean; split_screen?: boolean; beat_sync?: boolean;
  voiceover_path?: string | null; voiceover_volume?: number; music_volume?: number; original_volume?: number;
  noise_reduction?: boolean; voice_effect?: string | null; fade_in?: number; fade_out?: number;
  captions_enabled?: boolean; captions?: { t: number; text: string }[]; vision?: { preset?: string; intensity?: number } | null;
  edit?: GlimpseEdit | null; device_clips?: LoopzClipMeta[];
};

export type LoopzData = {
  mode: LoopzMode; quick_loop: boolean; category: string; hashtags: string[]; tagged_users: string[]; location?: string | null;
  cover?: string | null; captions?: { t: number; text: string }[]; captions_enabled?: boolean; studio?: LoopzStudio;
  permissions: LoopzPermissions; audience: "all" | "followers" | "close" | "private"; disclosures: string[];
  scheduled_at?: string | null; archived?: boolean; pinned?: boolean; sound?: LoopzSound | null; sound_key?: string | null;
  remix_of?: { post_id: string; author_id: string; username?: string; layout?: string } | null;
  continue_of?: { post_id: string; author_id: string; username?: string; from_sec?: number; to_sec?: number } | null;
  reply_to?: { post_id?: string | null; comment_id?: string | null; author_id?: string; username?: string } | null;
  chain?: { chain_id: string; owner_id: string; title?: string; contributors?: User[]; open?: boolean } | null;
  together?: { id: string; title?: string; clips?: { user_id: string; username?: string; media_path: string; at?: string }[]; invited?: string[] } | null;
  live_connect?: { stream_id: string; title?: string; is_live?: boolean; host_id?: string } | null;
  contributors?: User[]; reactions?: Record<string, number>; my_reaction?: string | null;
};

export type LoopzPost = Post & {
  kind?: "post" | "video" | "live" | "loopz";
  loopz?: LoopzData | null;
  saved?: boolean;
  view_count?: number;
  save_count?: number;
  share_count?: number;
  loopz_gift_coins?: number;
};

export const emptyLoopzData = (): LoopzData => ({
  mode: "standard", quick_loop: false, category: "lifestyle", hashtags: [], tagged_users: [], audience: "all",
  permissions: { comments: true, remix: true, continue: true, download: true, sound_reuse: true, gifts: true },
  disclosures: [], studio: { aspect: "9:16", loop: true, loopz: true } as LoopzStudio,
});

export const fmtTime = (sec?: number | null) => {
  const s = Math.max(0, Math.floor(sec || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Upload any local photo/video/audio asset to /api/upload with progress. Works on web and native. */
export async function uploadLoopzAsset(
  asset: { uri: string; fileName?: string | null; mimeType?: string | null },
  onProgress?: (pct: number) => void,
): Promise<string> {
  const token = await loadToken();
  const form = new FormData();
  const name = asset.fileName || `loopz-${Date.now()}.${asset.mimeType?.startsWith("video") ? "mp4" : asset.mimeType?.startsWith("audio") ? "m4a" : "jpg"}`;
  const type = asset.mimeType || "application/octet-stream";
  if (asset.uri.startsWith("blob:") || asset.uri.startsWith("data:")) {
    const blob = await (await fetch(asset.uri)).blob();
    form.append("file", new File([blob], name, { type }));
  } else {
    form.append("file", { uri: asset.uri, name, type } as any);
  }
  return new Promise<string>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${BASE}/api/upload`);
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(Math.round((e.loaded / e.total) * 100)); };
    xhr.onerror = () => reject(new Error("Upload failed — check your connection"));
    xhr.onload = () => {
      try {
        const j = JSON.parse(xhr.responseText || "{}");
        if (xhr.status >= 200 && xhr.status < 300 && j.path) resolve(j.path);
        else reject(new Error(typeof j.detail === "string" ? j.detail : "Upload failed"));
      } catch { reject(new Error("Upload failed")); }
    };
    xhr.send(form);
  });
}

export const LOOPZ_DRAFT_KEY = "loopz_drafts_v1";
export type LoopzDraft = { id: string; updated_at: number; caption: string; category: string; data: LoopzData; clips?: LoopzClipMeta[] };
