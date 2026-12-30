import { storage } from "@/src/utils/storage";
import { uploadForm } from "@/src/utils/upload";
import { fetch as expoFetch } from "expo/fetch";

export const BASE = process.env.EXPO_PUBLIC_BACKEND_URL;
const TOKEN_KEY = "auth_token";
let token: string | null = null;
// Media links (photos, videos, sounds, live frames) use a short-lived media-only token,
// so the login session never appears in a URL that could be copied or logged.
let mediaToken = "";
let mediaTimer: ReturnType<typeof setTimeout> | null = null;
let sessionGeneration = 0;
let mediaRefreshFailures = 0;
let mediaRefresh: { generation: number; promise: Promise<void> } | null = null;

function replaceSession(next: string | null) {
  token = next;
  sessionGeneration++;
  mediaToken = "";
  mediaRefreshFailures = 0;
  if (mediaTimer != null) clearTimeout(mediaTimer);
  mediaTimer = null;
  mediaRefresh = null;
}

export async function refreshMediaToken() {
  if (!token) return;
  const currentToken = token;
  const generation = sessionGeneration;
  if (mediaRefresh?.generation === generation) return mediaRefresh.promise;
  const promise = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    let refreshed = false;
    try {
      const r = await fetch(`${BASE}/api/auth/media-token`, { headers: { Authorization: `Bearer ${currentToken}` }, signal: controller.signal });
      if (r.ok) {
        const data = await r.json();
        // A response from a logged-out account must never overwrite the new session.
        if (sessionGeneration === generation && typeof data.token === "string" && data.token) {
          mediaToken = data.token;
          refreshed = true;
        }
      }
    } catch {} finally {
      clearTimeout(timeout);
    }
    if (sessionGeneration !== generation) return;
    mediaRefreshFailures = refreshed ? 0 : Math.min(mediaRefreshFailures + 1, 6);
    if (mediaTimer != null) clearTimeout(mediaTimer);
    // Periodic maintenance while signed in: transient failures recover promptly,
    // with exponential backoff capped at five minutes and no overlapping refresh.
    const delay = refreshed ? 60 * 60 * 1000 : Math.min(5 * 60 * 1000, 15000 * 2 ** (mediaRefreshFailures - 1));
    mediaTimer = setTimeout(() => { void refreshMediaToken(); }, delay);
  })();
  mediaRefresh = { generation, promise };
  try { await promise; } finally {
    if (mediaRefresh?.promise === promise) mediaRefresh = null;
  }
}
let onUnauthorized: () => void = () => {};

export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn);
export const getSessionGeneration = () => sessionGeneration;

export async function loadToken() {
  const generation = sessionGeneration;
  const stored = (await storage.secureGet(TOKEN_KEY, null)) as string | null;
  if (generation !== sessionGeneration) return token;
  replaceSession(stored);
  if (token) await refreshMediaToken();
  return token;
}
export async function saveToken(t: string) {
  replaceSession(t);
  const generation = sessionGeneration;
  await storage.secureSet(TOKEN_KEY, t);
  if (generation === sessionGeneration) await refreshMediaToken();
}
export async function clearToken() {
  replaceSession(null);
  await storage.secureRemove(TOKEN_KEY);
}

export async function api<T = any>(path: string, opts: { method?: string; body?: any; signal?: AbortSignal } = {}): Promise<T> {
  const requestToken = token;
  const generation = sessionGeneration;
  const res = await fetch(`${BASE}/api${path}`, {
    method: opts.method ?? "GET",
    headers: { "Content-Type": "application/json", ...(requestToken ? { Authorization: `Bearer ${requestToken}` } : {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    signal: opts.signal,
  });
  const sameSession = () => !!requestToken && sessionGeneration === generation;
  const invalidateSession = async () => {
    if (!sameSession()) return;
    await clearToken();
    if (sessionGeneration === generation + 1) onUnauthorized();
  };
  if (res.status === 401 && sameSession()) {
    await invalidateSession();
  }
  if (res.status === 403 && sameSession()) {
    const j = await res.clone().json().catch(() => ({}));
    // Banned accounts stay signed in (view-only); only sign out for the old hard blocks.
    if (typeof j.detail === "string" && !j.detail.includes("Contact admin") && j.detail.startsWith("Your account") && (j.detail.includes("blocked") || j.detail.includes("banned"))) {
      await invalidateSession();
    }
  }
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const j = await res.json();
      msg = typeof j.detail === "string" ? j.detail : Array.isArray(j.detail) ? j.detail[0]?.msg ?? msg : msg;
    } catch {}
    const err: any = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

export async function uploadImage(asset: { uri: string; fileName?: string | null; mimeType?: string | null }) {
  const res = await uploadForm(`${BASE}/api/upload`, {
    headers: { Authorization: `Bearer ${token}` },
    files: { file: { uri: asset.uri, name: asset.fileName ?? "photo.jpg", mimeType: asset.mimeType ?? "image/jpeg" } },
  });
  if (!res.ok) throw new Error(res.status === 402 ? "Storage is full right now. Try later." : "Upload failed");
  return ((await res.json()) as { path: string }).path;
}

export function imgSrc(img?: string | null) {
  if (!img) return undefined;
  if (img.startsWith("http")) return { uri: img };
  return { uri: `${BASE}/api/files/${img}?token=${mediaToken}` };
}

export type NameStyle = { name_color?: string; handle_color?: string; name_font?: string; name_glow?: boolean; glow_color?: string; handle_glow?: boolean };
export type PageStyle = NameStyle & {
  bg_type?: "theme" | "solid" | "gradient" | "photo"; bg_color?: string; bg_color2?: string; bg_image?: string;
  card_color?: string; border_color?: string; button_color?: string; text_color?: string;
  sections_order?: string[]; hidden_sections?: string[]; everywhere?: boolean;
};

// Streams Server-Sent Events from the backend (works on phones and web via expo/fetch).
export async function streamSSE(path: string, body: any, onEvent: (kind: string, data: any) => void) {
  const res = await expoFetch(`${BASE}/api${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  if (!res.ok || !res.body) {
    let msg = `Request failed (${res.status})`;
    try { const j = await res.json(); if (typeof j.detail === "string") msg = j.detail; } catch {}
    throw new Error(msg);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const blocks = buf.split("\n\n");
    buf = blocks.pop() || "";
    for (const b of blocks) {
      const kind = b.match(/^event: (.+)$/m)?.[1];
      const data = b.match(/^data: (.+)$/m)?.[1];
      if (kind && data) onEvent(kind, JSON.parse(data));
    }
  }
}

export async function transcribe(rec: { uri: string; fileName: string; mimeType: string }) {
  const res = await uploadForm(`${BASE}/api/stt`, { headers: { Authorization: `Bearer ${token}` }, files: { file: { uri: rec.uri, name: rec.fileName, mimeType: rec.mimeType } } });
  if (!res.ok) throw new Error("Couldn't hear that, try again");
  return ((await res.json()) as { text: string }).text;
}

export const ttsUrl = (text: string, voice?: string) => `${BASE}/api/tts?text=${encodeURIComponent(text.slice(0, 400))}&token=${mediaToken}${voice ? `&voice=${voice}` : ""}`;

export type User = {
  language?: string;
  language_set?: boolean;
  user_id: string; name: string; username: string; avatar?: string | null; bio: string; style?: NameStyle | null;
  away_message: string; away_until?: string | null; online: boolean; status?: string; status_choice?: string; presence_privacy?: string; last_seen?: string; is_following?: boolean; email?: string; notice?: string | null; role?: string;
  needs_birthday?: boolean; is_minor?: boolean; needs_phone?: boolean;
  can_access_admin_wallet?: boolean;
  privacy?: { share_off: boolean; ai: boolean; voice: boolean; alerts: boolean };
  live_tutorial_done?: boolean;
  discord_connected?: boolean;
  banned?: string | null;
  comments_enabled?: boolean; photo_comments?: boolean; gif_comments?: boolean; voice_comments?: boolean;
  hide_gif_comments?: boolean; hide_photo_comments?: boolean; hide_voice_comments?: boolean;
};
export type Post = {
  post_id: string; image: string; thumbnail?: string | null; saved?: boolean; save_count?: number; share_count?: number; view_count?: number; pinned?: boolean;
  caption: string; created_at: string; like_count: number;
  liked: boolean; comment_count: number; author: User; media_type?: "image" | "video"; source?: "instagram" | "facebook" | null;
  topic?: string | null; repost_count?: number; repost_of?: { post_id: string; author?: User | null } | null; reposted?: boolean; kind?: "post" | "video" | "live" | "loopz";
  live?: { stream_id: string; title: string; category?: string; peak_viewers: number; gift_total: number; likes: number; minutes: number; clip?: boolean; frames?: string[]; clipped_by?: { user_id: string; username: string; auto?: boolean; reason?: string | null } } | null;
  comment_opts?: { comments: boolean; photo: boolean; gif: boolean; voice: boolean };
  interactive?: Interactive | null;
  vibe?: { counts: Record<string, number>; total: number; mine?: string | null };
  music?: PostMusic | null;
};
export type PostMusic = {
  source: string; ext_id?: string | null; sound_id?: string | null; path?: string | null; url?: string | null; builtin?: string | null;
  title: string; artist?: string; album?: string; cover?: string | null;
  start_sec: number; end_sec: number; duration: number; max_clip_sec?: number;
  volume: number; original_volume: number; fade_in: number; fade_out: number; loop: boolean; beat_sync: boolean;
  bpm?: number | null; label?: string | null; lyrics?: { t: number; text: string }[]; lyrics_available?: boolean;
  license?: string; contexts?: string[]; frame_rate?: number; playable?: boolean;
};
export type Interactive = {
  kind: "poll" | "this_or_that" | "hot_take" | "quiz" | "countdown" | "versus" | "caption_this" | "wrong_answers" | "guess_song"; question: string; options: string[];
  my_vote?: number | null; total: number; counts?: number[] | null; answer?: number | null; ends_at?: string | null;
  status?: "pending" | "open" | "declined" | "ended"; opponent?: string; opponent_user?: User | null; i_am_opponent?: boolean; winner?: number | null;
  entries_voted?: number; my_pick?: string | null; solved?: number; i_solved?: boolean; secret?: string | null;
};
export type Comment = {
  comment_id: string; text: string; image?: string | null; gif?: string | null; audio?: string | null; audio_ms?: number | null; transcript?: string | null; best?: boolean;
  created_at: string; author: User; parent_id?: string | null; reactions?: Record<string, number>; my_reactions?: string[];
  game_votes?: number; my_pick?: boolean; correct?: boolean;
  edited?: boolean; edited_at?: string | null; pinned?: boolean; hidden?: boolean; deleted?: boolean;
};
export const shareUrl = (pid: string) => `${BASE}/api/p/${pid}`;
export type ScreenCastShare = {
  user_id: string; username?: string; name?: string; avatar?: string | null; active: boolean;
  audio?: boolean; keep_camera?: boolean; microphone?: boolean; resolution?: string; fps?: number; at?: string;
};
export type ScreenCastState = {
  active: boolean; layout: "full" | "pip" | "split" | "guest_grid" | "spotlight" | "smart"; spotlight?: string | null;
  shares: ScreenCastShare[]; requests: { user_id: string; username?: string; name?: string; avatar?: string | null }[];
  approved: string[]; settings: { layout: string; audio: boolean; keep_camera: boolean; microphone: boolean }; consent_required?: boolean;
};
export type Stream = {
  stream_id: string; title: string; category: string; cover?: string | null; is_live: boolean;
  viewers: number; started_at: string; host: User; screencast_active?: boolean;
};
export type Message = { message_id: string; sender_id: string; text: string; created_at: string; kind?: "clip_react" | "clip_reply";
  rateable?: boolean; rating?: "up" | "down" | null;
  clip?: { post_id: string; media_type: string; image: string; thumb?: string | null; caption: string; title?: string | null } | null };
export type Rarity = "common" | "rare" | "epic" | "legendary" | "mythical" | "celestial" | "primordial";
export type Gift = { id: string; name: string; icon: string; coins: number; tier: number; color: string; color2?: string; anim?: string;
  rarity?: Rarity; studio?: boolean; video_path?: string | null; sound_path?: string | null; duration?: number; volume?: number; min_quality?: string; published?: boolean; season?: string | null;
  video_audio?: boolean; cues?: GiftCue[]; asset_version?: number };
export type GiftCue = { id: string; t: number; sound_path: string; label?: string; volume?: number; pitch?: number };
export type GiftEvent = {
  id: string; sender_id: string; sender_name: string; sender_avatar?: string | null; gift_id: string;
  coins: number; combo: number; note?: string | null; created_at: string;
};
export type Goal = { title: string; target: number; progress: number };
export type TopGifter = { user_id: string; name: string; avatar?: string | null; coins: number };
export type BattleChatThemeConfig = { theme: string; settings?: Record<string, string | number | boolean> };
export type BattleChatSideSettings = { slow_sec: number; followers_only: boolean; sounds: boolean };
export type BattleChatSide = { index: number; stream_id: string; mode: "merged" | "split"; host: User | null; team: User[]; rifs?: User[]; settings?: BattleChatSideSettings; chat: LiveState["chat"]; theme: BattleChatThemeConfig | null };
export type BattleChatState = { you_side: number; can_manage: boolean; can_moderate?: boolean; my_role?: "host" | "rif" | "viewer" | "admin"; modes: ("merged" | "split")[]; visible_sides: number[]; sides: BattleChatSide[] };
export type LiveState = {
  is_live: boolean; gift_sound?: boolean; gift_anim?: boolean; subs_only_chat?: boolean; likes?: number; paused: boolean; paused_reason?: string | null; viewers: number; frame_seq: number; gift_total: number; filter: string; goal: Goal | null;
  chat: { id: string; user_id?: string; name: string; text: string; sub?: boolean; ns?: NameStyle | null; fam?: string | null; sec?: boolean; kind?: string | null; created_at: string; tier?: string | null; fav?: string | null; av?: string | null; is_host?: boolean; rif_side?: number | null; rif_host?: string | null }[];
  host_muted?: boolean; ingress?: boolean;
  sounds?: { id: string; pad: number; stop?: boolean; sound: import("@/src/giftSound").SoundRef | null; created_at: string }[];
  gift_sounds?: Record<string, import("@/src/giftSound").SoundRef>;
  guests?: { user_id: string; name: string; username: string; avatar?: string | null; muted: boolean; muted_by?: string | null; audio_only?: boolean; frame_seq: number }[];
  guest_requests?: { user_id: string; name: string; username: string; avatar?: string | null }[];
  my_role?: "host" | "security" | "guest" | "viewer"; invited?: boolean; requested?: boolean; wallpaper?: string | null; gifts: GiftEvent[]; top_gifters: TopGifter[]; offstream_call?: boolean; host_call_id?: string | null;
  battle?: import("@/src/components/LiveBattle").Battle | null;
  battle_chat?: BattleChatState | null;
  tile_gifts?: Record<string, { coins: number; count: number }>; // split screen: gifts each person on screen received this live
  vision_sync?: { settings: import("@/src/vision/types").Vision; at: string } | null; // VlBΞ Sync: the streamer's shared camera look
  grid?: { layout: GridLayout; order: string[]; spotlight?: string | null };
  screencast?: ScreenCastState | null;
};
export type GridLayout = "auto" | "split_v" | "split_h" | "spotlight" | "classic";
export type Badge = { id: string; name: string; icon: string; level: number; color: string; earned: boolean };
export type StreamerInfo = { streamer_level: number; diamonds_earned: number; next_level_at: number; badges: Badge[] };

export const authHeader = () => ({ Authorization: `Bearer ${token}` });
export const frameUrl = (sid: string, seq: number) => `${BASE}/api/streams/${sid}/frame?token=${mediaToken}&seq=${seq}`;
export const guestFrameUrl = (sid: string, uid: string, seq: number) => `${BASE}/api/streams/${sid}/guest-frame/${uid}?token=${mediaToken}&seq=${seq}`;
