import { storage } from "@/src/utils/storage";
import { uploadForm } from "@/src/utils/upload";

export const BASE = process.env.EXPO_PUBLIC_BACKEND_URL;
const TOKEN_KEY = "auth_token";
let token: string | null = null;
let onUnauthorized: () => void = () => {};

export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn);

export async function loadToken() {
  token = (await storage.secureGet(TOKEN_KEY, null)) as string | null;
  return token;
}
export async function saveToken(t: string) {
  token = t;
  await storage.secureSet(TOKEN_KEY, t);
}
export async function clearToken() {
  token = null;
  await storage.secureRemove(TOKEN_KEY);
}

export async function api<T = any>(path: string, opts: { method?: string; body?: any } = {}): Promise<T> {
  const res = await fetch(`${BASE}/api${path}`, {
    method: opts.method ?? "GET",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 401 && token) {
    await clearToken();
    onUnauthorized();
  }
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const j = await res.json();
      msg = typeof j.detail === "string" ? j.detail : Array.isArray(j.detail) ? j.detail[0]?.msg ?? msg : msg;
    } catch {}
    throw new Error(msg);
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
  return { uri: `${BASE}/api/files/${img}?token=${token}` };
}

export type User = {
  user_id: string; name: string; username: string; avatar?: string | null; bio: string;
  away_message: string; online: boolean; last_seen?: string; is_following?: boolean; email?: string;
};
export type Post = {
  post_id: string; image: string; caption: string; created_at: string; like_count: number;
  liked: boolean; comment_count: number; author: User;
};
export type Stream = {
  stream_id: string; title: string; category: string; cover?: string | null; is_live: boolean;
  viewers: number; started_at: string; host: User;
};
export type Message = { message_id: string; sender_id: string; text: string; created_at: string };
