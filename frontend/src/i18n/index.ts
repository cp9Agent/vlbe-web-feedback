import { useSyncExternalStore } from "react";
import { getLocales } from "expo-localization";

import STRINGS from "@/src/i18n/strings.json";
import { storage } from "@/src/utils/storage";

// App language. American English is the default; any other language is AI-translated by the
// backend the first time anyone picks it, then cached for everyone (and on this phone).
export const DEFAULT_LANG = "English (US)";

export const LANGUAGES: { code: string; name: string; native: string }[] = [
  { code: "en-US", name: "English (US)", native: "English (US)" }, { code: "en-GB", name: "English (UK)", native: "English (UK)" },
  { code: "es", name: "Spanish", native: "Español" }, { code: "es-MX", name: "Spanish (Mexico)", native: "Español (México)" },
  { code: "fr", name: "French", native: "Français" }, { code: "pt-BR", name: "Portuguese (Brazil)", native: "Português (Brasil)" },
  { code: "pt", name: "Portuguese", native: "Português" }, { code: "de", name: "German", native: "Deutsch" },
  { code: "it", name: "Italian", native: "Italiano" }, { code: "nl", name: "Dutch", native: "Nederlands" },
  { code: "ar", name: "Arabic", native: "العربية" }, { code: "hi", name: "Hindi", native: "हिन्दी" },
  { code: "bn", name: "Bengali", native: "বাংলা" }, { code: "ur", name: "Urdu", native: "اردو" },
  { code: "zh-Hans", name: "Chinese (Simplified)", native: "简体中文" }, { code: "zh-Hant", name: "Chinese (Traditional)", native: "繁體中文" },
  { code: "ja", name: "Japanese", native: "日本語" }, { code: "ko", name: "Korean", native: "한국어" },
  { code: "ru", name: "Russian", native: "Русский" }, { code: "uk", name: "Ukrainian", native: "Українська" },
  { code: "pl", name: "Polish", native: "Polski" }, { code: "tr", name: "Turkish", native: "Türkçe" },
  { code: "fa", name: "Persian", native: "فارسی" }, { code: "he", name: "Hebrew", native: "עברית" },
  { code: "id", name: "Indonesian", native: "Bahasa Indonesia" }, { code: "ms", name: "Malay", native: "Bahasa Melayu" },
  { code: "vi", name: "Vietnamese", native: "Tiếng Việt" }, { code: "th", name: "Thai", native: "ไทย" },
  { code: "fil", name: "Filipino", native: "Filipino" }, { code: "sw", name: "Swahili", native: "Kiswahili" },
  { code: "yo", name: "Yoruba", native: "Yorùbá" }, { code: "ig", name: "Igbo", native: "Igbo" }, { code: "ha", name: "Hausa", native: "Hausa" },
  { code: "am", name: "Amharic", native: "አማርኛ" }, { code: "zu", name: "Zulu", native: "isiZulu" }, { code: "af", name: "Afrikaans", native: "Afrikaans" },
  { code: "ta", name: "Tamil", native: "தமிழ்" }, { code: "te", name: "Telugu", native: "తెలుగు" }, { code: "mr", name: "Marathi", native: "मराठी" },
  { code: "gu", name: "Gujarati", native: "ગુજરાતી" }, { code: "pa", name: "Punjabi", native: "ਪੰਜਾਬੀ" }, { code: "kn", name: "Kannada", native: "ಕನ್ನಡ" },
  { code: "ml", name: "Malayalam", native: "മലയാളം" }, { code: "ne", name: "Nepali", native: "नेपाली" }, { code: "si", name: "Sinhala", native: "සිංහල" },
  { code: "el", name: "Greek", native: "Ελληνικά" }, { code: "sv", name: "Swedish", native: "Svenska" }, { code: "no", name: "Norwegian", native: "Norsk" },
  { code: "da", name: "Danish", native: "Dansk" }, { code: "fi", name: "Finnish", native: "Suomi" }, { code: "cs", name: "Czech", native: "Čeština" },
  { code: "sk", name: "Slovak", native: "Slovenčina" }, { code: "hu", name: "Hungarian", native: "Magyar" }, { code: "ro", name: "Romanian", native: "Română" },
  { code: "bg", name: "Bulgarian", native: "Български" }, { code: "sr", name: "Serbian", native: "Српски" }, { code: "hr", name: "Croatian", native: "Hrvatski" },
  { code: "sl", name: "Slovenian", native: "Slovenščina" }, { code: "lt", name: "Lithuanian", native: "Lietuvių" }, { code: "lv", name: "Latvian", native: "Latviešu" },
  { code: "et", name: "Estonian", native: "Eesti" }, { code: "ca", name: "Catalan", native: "Català" }, { code: "eu", name: "Basque", native: "Euskara" },
  { code: "gl", name: "Galician", native: "Galego" }, { code: "ga", name: "Irish", native: "Gaeilge" }, { code: "cy", name: "Welsh", native: "Cymraeg" },
  { code: "is", name: "Icelandic", native: "Íslenska" }, { code: "sq", name: "Albanian", native: "Shqip" }, { code: "mk", name: "Macedonian", native: "Македонски" },
  { code: "hy", name: "Armenian", native: "Հայերեն" }, { code: "ka", name: "Georgian", native: "ქართული" }, { code: "az", name: "Azerbaijani", native: "Azərbaycan" },
  { code: "kk", name: "Kazakh", native: "Қазақ" }, { code: "uz", name: "Uzbek", native: "Oʻzbek" }, { code: "mn", name: "Mongolian", native: "Монгол" },
  { code: "km", name: "Khmer", native: "ខ្មែរ" }, { code: "lo", name: "Lao", native: "ລາວ" }, { code: "my", name: "Burmese", native: "မြန်မာ" },
  { code: "ht", name: "Haitian Creole", native: "Kreyòl ayisyen" }, { code: "so", name: "Somali", native: "Soomaali" }, { code: "ps", name: "Pashto", native: "پښتو" },
  { code: "ku", name: "Kurdish", native: "Kurdî" }, { code: "haw", name: "Hawaiian", native: "ʻŌlelo Hawaiʻi" }, { code: "mi", name: "Maori", native: "Te Reo Māori" },
];

export const nativeName = (l: string) => LANGUAGES.find((x) => x.name === l)?.native ?? l;

export const isEnglish = (l: string) => !l || l.trim().toLowerCase().startsWith("english");

// Best match for the phone's language, e.g. "es-MX" -> Spanish (Mexico), "fr-CA" -> French.
export function deviceLanguage(): string {
  try {
    const tag = getLocales()[0]?.languageTag ?? "en-US";
    const base = tag.split("-")[0];
    const hit = LANGUAGES.find((l) => l.code.toLowerCase() === tag.toLowerCase())
      ?? (base === "zh" ? LANGUAGES.find((l) => l.code === (/(TW|HK|Hant)/.test(tag) ? "zh-Hant" : "zh-Hans")) : undefined)
      ?? (base === "en" ? undefined : LANGUAGES.find((l) => l.code.split("-")[0] === base));
    return hit?.name ?? DEFAULT_LANG;
  } catch {
    return DEFAULT_LANG;
  }
}

const EXACT = new Set<string>(STRINGS as string[]);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
let templates: { key: string; re: RegExp }[] | null = null;
const getTemplates = () => (templates ??= (STRINGS as string[]).filter((s) => /\{\d+\}/.test(s))
  .sort((a, b) => b.replace(/\{\d+\}/g, "").length - a.replace(/\{\d+\}/g, "").length)
  .map((key) => ({ key, re: new RegExp("^" + key.split(/\{\d+\}/).map(esc).join("([\\s\\S]+?)") + "$") })));

let lang = DEFAULT_LANG;
let dict: Record<string, string> = {};
let version = 0;
const listeners = new Set<() => void>();
const memo = new Map<string, { key: string; args: string[] } | null>();
const pending = new Set<string>();
const asked = new Set<string>();
let timer: any = null;

const notify = () => { version++; listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const getLang = () => lang;
export function useI18nVersion() { return useSyncExternalStore(subscribe, () => version, () => version); }
export function useLang() { useI18nVersion(); return lang; }

function match(t: string) {
  if (memo.has(t)) return memo.get(t)!;
  let m: { key: string; args: string[] } | null = EXACT.has(t) ? { key: t, args: [] } : null;
  if (!m && t.length < 300) for (const tp of getTemplates()) { const r = tp.re.exec(t); if (r) { m = { key: tp.key, args: r.slice(1) }; break; } }
  if (memo.size > 8000) memo.clear();
  memo.set(t, m);
  return m;
}

async function fetchBatch(l: string, strings: string[]) {
  const res = await fetch(`${process.env.EXPO_PUBLIC_BACKEND_URL}/api/i18n/translate`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lang: l, strings }),
  });
  if (!res.ok) throw new Error("translate failed");
  return ((await res.json()) as { map: Record<string, string> }).map;
}

let saveTimer: any = null;
function merge(l: string, map: Record<string, string>) {
  if (l !== lang) return;
  dict = { ...dict, ...map };
  notify();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => storage.setItem(`i18n:${l}`, JSON.stringify(dict)), 1000);
}

function flush() {
  timer = null;
  const l = lang;
  const batch = [...pending].slice(0, 80);
  batch.forEach((k) => pending.delete(k));
  if (!batch.length) return;
  fetchBatch(l, batch).then((m) => merge(l, m)).catch(() => batch.forEach((k) => asked.delete(k)));
  if (pending.size) timer = setTimeout(flush, 50);
}

function queue(key: string) {
  if (asked.has(key)) return;
  asked.add(key);
  pending.add(key);
  if (!timer) timer = setTimeout(flush, 120);
}

// Translate one piece of the app's own text. Anything not written in the app's code (names, posts, chats) is left as-is.
export function tr(s: string): string {
  if (isEnglish(lang) || !s) return s;
  const t = s.trim();
  if (!t) return s;
  const m = match(t);
  if (!m) return s;
  const hit = dict[m.key];
  if (hit === undefined) { queue(m.key); return s; }
  const out = hit.replace(/\{(\d+)\}/g, (_, i) => m.args[+i] ?? "");
  return t === s ? out : s.replace(t, out);
}

export const canTranslate = (s: string) => !!match(s.trim());

// Translate the whole app in the background so screens are ready before you open them.
async function prefetchAll(l: string) {
  const todo = (STRINGS as string[]).filter((k) => dict[k] === undefined);
  for (let i = 0; i < todo.length && l === lang; i += 80) {
    const chunk = todo.slice(i, i + 80).filter((k) => dict[k] === undefined);
    chunk.forEach((k) => asked.add(k));
    try { merge(l, await fetchBatch(l, chunk)); } catch { chunk.forEach((k) => asked.delete(k)); }
  }
}

export async function setLanguage(l: string, persist = true) {
  l = (l || DEFAULT_LANG).trim();
  if (persist) storage.setItem("app_lang", l);
  if (l === lang) return;
  lang = l;
  dict = {};
  asked.clear();
  pending.clear();
  if (!isEnglish(l)) {
    const saved = await storage.getItem(`i18n:${l}`, "" as string);
    if (saved && l === lang) { try { dict = JSON.parse(saved); } catch { dict = {}; } }
  }
  notify();
  if (!isEnglish(l)) prefetchAll(l);
}

// On launch: the language picked on this phone, else the phone's own language.
export async function loadLanguage() {
  const saved = await storage.getItem("app_lang", "" as string);
  await setLanguage(saved || deviceLanguage(), false);
  return saved || null;
}
