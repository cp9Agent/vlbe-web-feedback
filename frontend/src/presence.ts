// Online status + away message helpers (colors stay the same in light and dark: they're status signals).
export type Presence = "online" | "away" | "dnd" | "busy" | "chat" | "invisible" | "offline";

export const PRESENCE: { id: Exclude<Presence, "offline">; label: string; emoji: string; color: string; hint: string }[] = [
  { id: "online", label: "Online", emoji: "🟢", color: "#22C55E", hint: "Shown as online while you're connected" },
  { id: "away", label: "Away", emoji: "🟡", color: "#EAB308", hint: "You're around but not at your phone" },
  { id: "dnd", label: "Do Not Disturb", emoji: "🔴", color: "#E5484D", hint: "Let people know not to expect a reply" },
  { id: "busy", label: "Busy", emoji: "🟣", color: "#A855F7", hint: "Heads down for now" },
  { id: "chat", label: "Available to Chat", emoji: "🔵", color: "#3B82F6", hint: "Invite people to message you" },
  { id: "invisible", label: "Invisible", emoji: "⚫", color: "#52525B", hint: "Appear offline to everyone else" },
];
export const OFFLINE = { id: "offline", label: "Offline", emoji: "⚪", color: "#A1A1AA", hint: "" };

export const presenceOf = (s?: string | null) => PRESENCE.find((p) => p.id === s) ?? OFFLINE;

export const PRIVACY: { id: string; label: string }[] = [
  { id: "everyone", label: "Everyone" }, { id: "followers", label: "Followers" }, { id: "friends", label: "Friends only" }, { id: "nobody", label: "Nobody" },
];

export const AWAY_EXPIRY: { hours: number; label: string }[] = [
  { hours: 1, label: "1 hour" }, { hours: 8, label: "8 hours" }, { hours: 24, label: "24 hours" }, { hours: 0, label: "Until I remove it" },
];
