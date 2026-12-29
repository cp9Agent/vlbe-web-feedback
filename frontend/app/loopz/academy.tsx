import AsyncStorage from "@react-native-async-storage/async-storage";
import { useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { LoopzBottomNav } from "@/src/components/LoopzBottomNav";
import { Icon, toast } from "@/src/components/ui";
import { floatingTabBarSpace } from "@/src/navigation";
import { contrastInk, font, makeStyles, radius, readableAccent, spacing, useTheme } from "@/src/theme";

const STORAGE_KEY = "loopz_academy_v1";
const VERSION = "Creative Studio 2.0";

type Lesson = {
  id: string; title: string; icon: string; minutes: number; summary: string; tips: string[];
  practice: string[]; quiz: { q: string; options: string[]; answer: number };
  links?: { label: string; to: string }[];
};

const LESSONS: Lesson[] = [
  {
    id: "studio-camera", title: "Creative Studio Camera", icon: "diamond-outline", minutes: 5,
    summary: "Creative Studio is one camera and editor for Posts, Glimpses and Loopz. The preview is edge-to-edge with translucent glass controls and gold accents. Swipe the bottom formats or tap Post, Glimpse or Loopz. Expand the right vertical toolbar for camera switch, flash, lighting presets, zoom, focus marker, exposure, countdown timer, slow or fast motion, hands-free, mirror, photo or video mode and HD or 4K quality. Use the live filter carousel, tap for photos, hold to record video and release to stop (or turn on Hands-free to tap start and tap stop), record several clips in one session and import multiple photos or videos.",
    tips: ["Tap the preview to place a focus marker; exposure is saved as an edit adjustment.", "4K and DualView fall back gracefully on devices or browsers that cannot support them. DualView records front and rear clips one after another and saves a picture-in-picture layout tag; simultaneous recording and PiP composition are not available.", "The studio closes the camera while editing to save battery."],
    practice: ["Swipe between Post, Glimpse and Loopz", "Expand the camera toolbar", "Try a live filter", "Record or import a clip", "Switch camera or flash"],
    quiz: { q: "How do you record a video in Creative Studio?", options: ["Only tap-to-record works", "Hold the shutter and release to stop, or turn on Hands-free and tap", "You cannot record video", "Open another app"], answer: 1 },
    links: [{ label: "Open Creative Studio", to: "/studio" }],
  },
  {
    id: "studio-edit", title: "Preview & Edit", icon: "options-outline", minutes: 6,
    summary: "After recording or importing, the full-screen editor plays and loops your preview with play, pause, scrub and mute. Expand the right toolbar for text and animated typography, stickers, GIFs and emojis, music, voiceover, SFX preview, mixer, captions, drawing, filters and Glow, Vibe FX, trim and speed, layout and VlBΞ tools. Drag overlays on the video, pinch to resize and twist to rotate. Use undo and redo, open the multitrack timeline, save a draft or download the original active clip. Publishing uses destination-specific output: Posts use the original first clip with caption, hashtags and music; Glimpses use the first clip with filters, effects, overlays, captions, playback speed and music; LOOPZ uses the first clip with filters, effects, overlays, captions, playback speed and music, plus cover and destination fields.",
    tips: ["Advanced tools stay inside expandable panels.", "Tap an overlay to select it, then drag, pinch or use the panel controls.", "The timeline shows video, overlay and audio layers; current playback shows the first clip, and extra clips, trims, bounce, voiceover playback, Teleport, noise reduction and layouts are saved as metadata."],
    practice: ["Play and pause the preview", "Add text and drag it", "Draw a stroke", "Trim or split a clip", "Undo and redo"],
    quiz: { q: "How do you resize and rotate a sticker on the video?", options: ["Pinch with two fingers and twist", "You cannot", "Only from Settings", "Double tap the caption"], answer: 0 },
    links: [{ label: "Open Creative Studio", to: "/studio" }],
  },
  {
    id: "music-vibe", title: "Music, Audio & VlBΞ Tools", icon: "musical-notes-outline", minutes: 6,
    summary: "Open Music to browse VlBΞ libraries, pick any permitted 30-second segment on the interactive waveform and preview live. Set volumes for music, original video audio, voiceover (saved for later) and preview SFX; add fades, the saved noise-reduction flag and Pulse beat sync (which aligns the music clip to the beat grid). Record voiceovers for automatic captions (saved with LOOPZ metadata; feed playback is not available yet), preview SFX (preview-only, not uploaded) and create automatic captions. VlBΞ tools include VibeShift looks, VibeCut trim-based edge and middle cuts, VibeLayers, VibeMotion animated layer presets (no face or object tracking), VibeSound mixing, VibePresets, VibeCollab shared drafts, Remix, Sync layout tag, DualView layout tag and Live to Loopz clip import.",
    tips: ["Music licensing limits clips to 30 seconds where required.", "Save a VibePreset to reuse a look and layout.", "Remix only works when the creator allows it."],
    practice: ["Pick a song segment", "Adjust two volumes", "Turn on beat sync", "Save a preset", "Record a voiceover"],
    quiz: { q: "What does VibeShift change?", options: ["Your account name", "Lighting, atmosphere and cinematic mood", "Follower count", "The publish time"], answer: 1 },
    links: [{ label: "Open Creative Studio", to: "/studio" }],
  },
  {
    id: "studio-publish", title: "Publish from Preview", icon: "cloud-upload-outline", minutes: 4,
    summary: "Open Publish from the editor preview. Pick Posts, Glimpses and LOOPZ; one upload feeds every selected destination, and each destination uses only the fields labelled for it. Audience is Public for Posts, Public or Close friends for Glimpses, and any choice for LOOPZ; location, mentions, cover and disclosures are LOOPZ only; hashtags go to Post/Glimpse text and LOOPZ tags. Posts and Glimpses use the first clip; LOOPZ receives every clip but current playback shows the first clip. Uploads show progress, drafts recover with voiceover and cover, and Retry skips destinations that already succeeded and reuses uploaded clips.",
    tips: ["Posts and Glimpses have their own audience limits shown inline.", "Disclosures are saved on LOOPZ only; Posts and Glimpses do not use them.", "Text cards publish to Glimpses.", "Current playback does not apply extra clips, trims, bounce, voiceover playback, Teleport, noise reduction or layouts."],
    practice: ["Pick two destinations", "Add caption and hashtags", "Choose an audience", "Select a LOOPZ cover or disclosure", "Publish or save a draft"],
    quiz: { q: "What does retrying a failed cross-publish do?", options: ["You must rebuild the video", "It skips destinations that already succeeded and reuses uploaded clips", "The draft is deleted", "You lose your edits"], answer: 1 },
    links: [{ label: "Open Creative Studio", to: "/studio" }],
  },
  {
    id: "record", title: "Record & Upload", icon: "videocam-outline", minutes: 3,
    summary: "Create a LOOPZ with the VlBΞ camera or from your gallery. Pick a suggested length — 6s Quick Loop, 15s, 30s, 60s, 90s, 3 min, 5 min or 10 min — then record hands-free with countdown, speed, pause/resume, flash, zoom and camera flip. You can record several clips and combine photos and videos.",
    tips: ["Quick Loop is 6 seconds and loops seamlessly.", "Recording in a quiet, well-lit spot makes editing easier.", "Photos and videos can be mixed in one LOOP."],
    practice: ["Choose a recording length", "Press record or pick media from the gallery", "Add a second clip", "Preview your raw clip"],
    quiz: { q: "Which duration is the signature Quick Loop?", options: ["6 seconds", "15 seconds", "60 seconds", "3 minutes"], answer: 0 },
    links: [{ label: "Open LOOPZ Camera", to: "/loopz/create" }],
  },
  {
    id: "studio", title: "Edit in LOOPZ Studio", icon: "cut-outline", minutes: 6,
    summary: "Studio edits are nondestructive: your original media stays untouched. Work on the multi-track timeline to trim, split, crop, rearrange, add transitions, slow motion, speed ramps, reverse, freeze frames, seamless loops, color grading, beauty, virtual lighting, green screen, background removal, AR effects, animated text, GIFs, stickers, PiP, split screen, beat sync, stabilization, captions, voiceovers and audio fades.",
    tips: ["Advanced tools live in expandable sections so the first screen stays simple.", "Tap Undo/Redo freely — edits only save as metadata.", "Use beat sync to snap cuts to the music."],
    practice: ["Trim your clip", "Split the timeline", "Apply a color grade or filter", "Add animated text", "Record a voiceover", "Save as a draft"],
    quiz: { q: "What does nondestructive editing mean?", options: ["The app deletes your original file", "Edits are stored separately and the original stays intact", "You can only edit once", "Edits are baked into the file immediately"], answer: 1 },
  },
  {
    id: "publish", title: "Publish & Permissions", icon: "cloud-upload-outline", minutes: 4,
    summary: "Add a caption, hashtags, tagged friends, cover image, optional location and category. Choose audience visibility and control comments, remix, continue, downloads, original-sound reuse, gifts, disclosures and scheduled publishing. You can save drafts, edit a published caption, archive, delete or pin a LOOPZ to your profile.",
    tips: ["Respect others: only tag or mention people appropriately.", "Disclose paid partnerships and AI-generated content.", "Scheduled LOOPZ stay hidden until publish time."],
    practice: ["Write a caption with a hashtag", "Choose who can see it", "Set remix and continue permissions", "Enable gift eligibility", "Schedule or publish"],
    quiz: { q: "Who can remix your LOOPZ?", options: ["Always everyone", "Only you", "Only if you allow remixing in permissions", "Only admins"], answer: 2 },
  },
  {
    id: "discover", title: "Discover & Safety", icon: "compass-outline", minutes: 4,
    summary: "The LOOPZ feed has For You, Following, Friends, Trending, New Creators, Music, Comedy, Gaming, Fashion, Sports, Education and Lifestyle. Recommendations use your chosen interests, follows, views, likes, saves and explicit feedback — never watch time alone. New creators get fair opportunities. Use Not Interested, Hide Creator and Reset Recommendations anytime.",
    tips: ["Tap Not Interested to teach the feed.", "Report content that breaks the rules; RΞFs and admins review it.", "Use Data Saver on mobile networks."],
    practice: ["Open the For You feed", "Follow a creator", "Tap Not Interested on a video", "Hide a creator", "Reset recommendations"],
    quiz: { q: "Which signal does fair ranking avoid relying on exclusively?", options: ["Likes", "Watch time", "Saves", "Selected interests"], answer: 1 },
    links: [{ label: "Open LOOPZ Feed", to: "/loopz" }],
  },
  {
    id: "remix", title: "Remix, Continue & Vibe Back", icon: "git-merge-outline", minutes: 4,
    summary: "Remix records alongside another LOOPZ using side-by-side, top-and-bottom, green-screen or picture-in-picture layouts. Continue lets you pick an authorized portion of a video and carry the story forward. Vibe Back is a video reply to a comment or video. Always credit the original creator and respect their permissions.",
    tips: ["Only videos that allow remix or continue show those buttons.", "Loop Chain is for many creators adding clips in a chain — the owner manages participation.", "Loop Together invites friends to record remotely and combines clips synchronously."],
    practice: ["Open a video's Remix options", "Pick a remix layout", "Select a Continue portion", "Send a Vibe Back reply"],
    quiz: { q: "What is Vibe Back?", options: ["A private message", "A video reply to a comment or video", "A paid gift", "A sound effect"], answer: 1 },
  },
  {
    id: "collab", title: "Collaborate: Chain & Together", icon: "people-outline", minutes: 4,
    summary: "Loop Chain builds a collaborative video chain with contributor credits; the original creator controls who can join and remove contributors. Loop Together invites friends to record remotely, then combines their recordings into one synchronized video. Collaborators are credited when published.",
    tips: ["Only invite people you trust to publish with you.", "The chain owner can open or close participation.", "Everyone in a Loop Together clip is credited."],
    practice: ["Start a Loop Chain", "Invite a collaborator", "Record a Loop Together clip", "Publish the collaboration with credits"],
    quiz: { q: "Who manages participation in a Loop Chain?", options: ["Anyone watching", "The original creator / chain owner", "Only admins", "The newest contributor"], answer: 1 },
  },
  {
    id: "monetize", title: "Monetize with Gifts", icon: "gift-outline", minutes: 3,
    summary: "Eligible adult creators can receive virtual gifts directly on their LOOPZ. Gifts use the same coin → diamond economy as live gifts, with transparent history, applicable platform fees and cash-out checks. Ambassador benefits and eligibility rules stay unchanged. Artificial engagement, fraudulent gifting, self-gifting and duplicate payouts are blocked. Minors cannot send or receive gifts.",
    tips: ["Check Analytics for eligible gift earnings and transaction history.", "Never buy or trade fake engagement.", "Cash-out needs identity, tax and payment compliance."],
    practice: ["Open your gift earnings", "Review the platform fee", "Check your eligibility requirements", "Read the fraud rules"],
    quiz: { q: "Can a creator gift themselves to inflate earnings?", options: ["Yes, it is fine", "No — self-gifting and duplicate payouts are blocked", "Only on weekends", "Only with admin permission"], answer: 1 },
    links: [{ label: "Open Analytics", to: "/loopz/analytics" }],
  },
  {
    id: "manage", title: "Manage & Understand Analytics", icon: "analytics-outline", minutes: 4,
    summary: "Analytics shows total views, unique viewers, average watch duration, completion rate, replays, likes and reactions, comments, shares, saves, followers gained, profile visits, audience retention, traffic sources and eligible gift earnings. Compare up to two videos to learn what resonates, then edit captions, archive, delete or pin videos from your profile.",
    tips: ["Compare two videos to see which hook retains viewers.", "Edit a published caption without losing engagement.", "Archive hides a LOOPZ from your profile; delete is permanent."],
    practice: ["Open your analytics", "Compare two videos", "Read audience retention", "Edit a published caption", "Pin a LOOPZ to your profile"],
    quiz: { q: "Which metric tells you the share of viewers who reached the end?", options: ["Traffic source", "Completion rate", "Profile visits", "Replays"], answer: 1 },
    links: [{ label: "Open Analytics", to: "/loopz/analytics" }, { label: "Browse Sounds", to: "/loopz/sounds" }],
  },
  {
    id: "screencast", title: "Host with VlBΞ ScreenCast", icon: "tv-outline", minutes: 4,
    summary: "Hosts and approved guests can broadcast device screens into a live in real time using LiveKit. On iOS, use the ReplayKit Screen Broadcast destination; on Android, grant MediaProjection; on the web, share an entire screen, window or tab. Layouts include Full Screen, Picture-in-Picture, Split Screen, Guest Grid, Spotlight and Smart Layout. Viewers can expand a shared screen locally.",
    tips: ["Consent is required before every ScreenCast.", "Enable Do Not Disturb — notifications and personal info may appear to viewers.", "Stop from VlBΞ or your device's native controls at any time."],
    practice: ["Open the live More menu", "Tap ScreenCast", "Read and accept the privacy warning", "Pick a layout", "Stop ScreenCast and confirm the camera layout returns"],
    quiz: { q: "Who must approve a guest's ScreenCast request?", options: ["Any viewer", "The host", "The guest themselves", "No one"], answer: 1 },
  },
];

export default function LoopzAcademy() {
  const s = useStyles();
  const { colors, scheme } = useTheme();
  const BRAND = { gold: colors.accent4, goldInk: readableAccent(colors.accent4, scheme), pearl: colors.onSurface, obsidian: contrastInk(colors.accent4) };
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const compact = width < 430;
  const [idx, setIdx] = useState(0);
  const [done, setDone] = useState<string[]>([]);
  const [practice, setPractice] = useState<Record<string, string[]>>({});
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY).then((raw) => {
      if (raw) {
        try {
          const j = JSON.parse(raw);
          setDone(Array.isArray(j.done) ? j.done : []);
          setPractice(j.practice || {});
          setAnswers(j.answers || {});
        } catch {}
      }
      setLoaded(true);
    }).catch(() => setLoaded(true));
  }, []);
  useEffect(() => {
    if (!loaded) return;
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify({ version: VERSION, done, practice, answers, updated_at: Date.now() })).catch(() => {});
  }, [loaded, done, practice, answers]);

  const lesson = LESSONS[idx];
  const mine = practice[lesson.id] ?? [];
  const answer = answers[lesson.id];
  const allPractice = lesson.practice.every((p) => mine.includes(p));
  const correct = answer === lesson.quiz.answer;
  const isDone = done.includes(lesson.id);
  const progress = useMemo(() => done.length / LESSONS.length, [done]);

  const togglePractice = (p: string) => {
    setPractice((cur) => {
      const list = cur[lesson.id] ?? [];
      const next = list.includes(p) ? list.filter((x) => x !== p) : [...list, p];
      return { ...cur, [lesson.id]: next };
    });
  };
  const choose = (i: number) => {
    setAnswers((cur) => ({ ...cur, [lesson.id]: i }));
    if (i === lesson.quiz.answer && lesson.practice.every((p) => (practice[lesson.id] ?? []).includes(p))) {
      setDone((cur) => cur.includes(lesson.id) ? cur : [...cur, lesson.id]);
    }
  };
  const finish = () => {
    if (!allPractice) return toast("Complete the practice steps first");
    if (answer === undefined) return toast("Answer the quick quiz to finish the lesson");
    if (!correct) return toast("Not quite — try the quiz again");
    setDone((cur) => cur.includes(lesson.id) ? cur : [...cur, lesson.id]);
    toast("Lesson complete!");
    if (idx < LESSONS.length - 1) setIdx(idx + 1);
  };

  return (
    <View style={[s.root, { paddingTop: insets.top }]}>
      <View style={s.header}>
        <Pressable testID="academy-back" accessibilityLabel="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/create" as any))} style={s.iconBtn}><Icon name="chevron-back" size={24} color={BRAND.pearl} /></Pressable>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={[s.title, compact && { fontSize: 20 }]}>VlBΞ Academy</Text>
          <Text numberOfLines={compact ? 2 : 1} style={s.subtitle}>Interactive LOOPZ + Creative Studio course</Text>
          {compact && <View style={[s.version, { alignSelf: "flex-start", marginTop: 5 }]}><Text style={s.versionText}>Updated · {VERSION}</Text></View>}
        </View>
        {!compact && <View style={s.version}><Text style={s.versionText}>Updated · {VERSION}</Text></View>}
      </View>

      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: floatingTabBarSpace(insets.bottom) + spacing.xl }} showsVerticalScrollIndicator={false}>
        <View style={s.progressCard}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={s.progressTitle}>Your progress</Text>
            <Text style={s.progressPct}>{done.length}/{LESSONS.length} lessons</Text>
          </View>
          <View style={s.progressTrack}><View style={[s.progressFill, { width: `${Math.round(progress * 100)}%` }]} /></View>
          <Text style={s.muted}>Interactive practice saves on this device. Tutorials update whenever new LOOPZ features ship.</Text>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm, paddingVertical: 2 }}>
          {LESSONS.map((l, i) => {
            const on = i === idx, fin = done.includes(l.id);
            return (
              <Pressable key={l.id} testID={`academy-lesson-${l.id}`} onPress={() => setIdx(i)} style={[s.lessonChip, on && { backgroundColor: "rgba(212,175,55,0.2)", borderColor: BRAND.gold }]}>
                <Icon name={fin ? "checkmark-circle" : l.icon as any} size={15} color={fin || on ? BRAND.goldInk : colors.muted} />
                <Text style={[s.lessonChipText, on && { color: BRAND.pearl }]}>{i + 1}. {l.title}</Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <View style={s.card}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
            <View style={s.lessonIcon}><Icon name={lesson.icon as any} size={24} color={BRAND.goldInk} /></View>
            <View style={{ flex: 1 }}>
              <Text style={s.cardTitle}>{lesson.title}</Text>
              <Text style={s.mutedSmall}>Lesson {idx + 1} of {LESSONS.length} · {lesson.minutes} min · {isDone ? "Completed" : "Not completed"}</Text>
            </View>
            {isDone && <Icon name="checkmark-circle" size={24} color={BRAND.goldInk} />}
          </View>
          <Text style={s.summary}>{lesson.summary}</Text>
          {lesson.tips.map((t) => (
            <View key={t} style={s.tipRow}><Icon name="sparkles-outline" size={14} color={BRAND.goldInk} /><Text style={s.tipText}>{t}</Text></View>
          ))}
        </View>

        <View style={s.card}>
          <Text style={s.cardTitle}>Simulated practice</Text>
          <Text style={s.muted}>Tap every step to practice the workflow. Nothing is published from the Academy.</Text>
          {lesson.practice.map((p) => {
            const on = mine.includes(p);
            return (
              <Pressable key={p} testID={`academy-practice-${lesson.id}-${p}`} onPress={() => togglePractice(p)} style={[s.practiceRow, on && { borderColor: BRAND.gold, backgroundColor: "rgba(212,175,55,0.1)" }]}>
                <View style={[s.check, on && { backgroundColor: BRAND.gold, borderColor: BRAND.gold }]}>{on && <Icon name="checkmark" size={14} color={BRAND.obsidian} />}</View>
                <Text style={[s.practiceText, on && { color: BRAND.pearl }]}>{p}</Text>
              </Pressable>
            );
          })}
        </View>

        <View style={s.card}>
          <Text style={s.cardTitle}>Quick quiz</Text>
          <Text style={s.question}>{lesson.quiz.q}</Text>
          {lesson.quiz.options.map((o, i) => {
            const picked = answer === i;
            const showRight = answer !== undefined && i === lesson.quiz.answer;
            return (
              <Pressable key={o} testID={`academy-quiz-${lesson.id}-${i}`} onPress={() => choose(i)} style={[s.option, picked && { borderColor: showRight ? colors.success : colors.error, backgroundColor: showRight ? colors.success + "1F" : colors.error + "1F" }]}>
                <Icon name={picked ? (showRight ? "checkmark-circle" : "close-circle") : "ellipse-outline"} size={18} color={picked ? (showRight ? colors.success : colors.error) : colors.muted} />
                <Text style={s.optionText}>{o}</Text>
              </Pressable>
            );
          })}
          {answer !== undefined && !correct && <Text style={[s.mutedSmall, { color: colors.error }]}>Not quite — try again. Review the lesson summary above.</Text>}
        </View>

        {lesson.links?.map((l) => (
          <Pressable key={l.to} testID={`academy-link-${l.to}`} onPress={() => router.push(l.to as any)} style={s.linkBtn}>
            <Icon name="open-outline" size={16} color={BRAND.goldInk} /><Text style={s.linkText}>{l.label}</Text>
          </Pressable>
        ))}

        <View style={s.navRow}>
          <Pressable testID="academy-prev" disabled={idx === 0} onPress={() => setIdx(Math.max(0, idx - 1))} style={[s.navBtn, idx === 0 && { opacity: 0.4 }]}><Icon name="chevron-back" size={18} color={BRAND.pearl} /><Text style={s.navText}>Back</Text></Pressable>
          <Pressable testID="academy-complete" onPress={finish} style={[s.finishBtn, isDone && { backgroundColor: "rgba(212,175,55,0.22)" }]}>
            <Icon name={isDone ? "checkmark-circle" : "school-outline"} size={17} color={isDone ? BRAND.goldInk : BRAND.obsidian} />
            <Text style={[s.finishText, isDone && { color: BRAND.pearl }]}>{isDone ? "Completed · Next lesson" : "Complete lesson"}</Text>
          </Pressable>
          <Pressable testID="academy-next" disabled={idx === LESSONS.length - 1} onPress={() => setIdx(Math.min(LESSONS.length - 1, idx + 1))} style={[s.navBtn, idx === LESSONS.length - 1 && { opacity: 0.4 }]}><Text style={s.navText}>Next</Text><Icon name="chevron-forward" size={18} color={BRAND.pearl} /></Pressable>
        </View>
        {done.length === LESSONS.length && (
          <View style={[s.card, { alignItems: "center", borderColor: BRAND.gold }]}>
            <Icon name="trophy" size={36} color={BRAND.goldInk} />
            <Text style={s.cardTitle}>Academy complete!</Text>
            <Text style={[s.muted, { textAlign: "center" }]}>You know how to record, edit, publish, discover, remix, collaborate, monetize, manage and ScreenCast on VlBΞ. New lessons appear automatically when features change.</Text>
          </View>
        )}
      </ScrollView>
      <LoopzBottomNav />
    </View>
  );
}

const useStyles = makeStyles((c) => {
  const BRAND = { gold: c.accent4, pearl: c.onSurface, obsidian: contrastInk(c.accent4) };
  return {
  root: { flex: 1, backgroundColor: c.surface },
  header: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.md, paddingTop: spacing.xs, paddingBottom: spacing.sm },
  iconBtn: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: c.surfaceSecondary },
  title: { fontFamily: font, fontWeight: "900", fontSize: 24, color: BRAND.pearl },
  subtitle: { fontFamily: font, fontSize: 12, color: c.muted },
  version: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill, backgroundColor: "rgba(212,175,55,0.16)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(212,175,55,0.5)" },
  versionText: { fontFamily: font, fontWeight: "700", fontSize: 9, color: BRAND.pearl },
  progressCard: { borderRadius: radius.lg, backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(212,175,55,0.28)", padding: spacing.lg, gap: spacing.sm },
  progressTitle: { fontFamily: font, fontWeight: "800", fontSize: 14, color: BRAND.pearl },
  progressPct: { fontFamily: font, fontWeight: "800", fontSize: 13, color: BRAND.pearl },
  progressTrack: { height: 8, borderRadius: 4, backgroundColor: c.border, overflow: "hidden" },
  progressFill: { height: 8, borderRadius: 4, backgroundColor: BRAND.gold },
  muted: { fontFamily: font, fontSize: 12, color: c.muted, lineHeight: 18 },
  mutedSmall: { fontFamily: font, fontSize: 11, color: c.muted, lineHeight: 16 },
  lessonChip: { flexDirection: "row", alignItems: "center", gap: 6, height: 36, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border },
  lessonChipText: { fontFamily: font, fontWeight: "700", fontSize: 12, color: c.onSurface },
  card: { borderRadius: radius.lg, backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(212,175,55,0.26)", padding: spacing.lg, gap: spacing.sm },
  lessonIcon: { width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(212,175,55,0.15)" },
  cardTitle: { fontFamily: font, fontWeight: "900", fontSize: 18, color: BRAND.pearl },
  summary: { fontFamily: font, fontSize: 13.5, lineHeight: 20, color: c.onSurface, marginTop: 2 },
  tipRow: { flexDirection: "row", gap: spacing.sm, alignItems: "flex-start", marginTop: 2 },
  tipText: { flex: 1, fontFamily: font, fontSize: 12, color: c.muted, lineHeight: 17 },
  practiceRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 46, paddingHorizontal: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: c.border, backgroundColor: c.surfaceTertiary, marginTop: spacing.xs },
  check: { width: 24, height: 24, borderRadius: 12, borderWidth: 1.5, borderColor: c.borderStrong, alignItems: "center", justifyContent: "center" },
  practiceText: { flex: 1, fontFamily: font, fontWeight: "600", fontSize: 13, color: c.muted },
  question: { fontFamily: font, fontWeight: "700", fontSize: 14, color: BRAND.pearl, marginTop: 2 },
  option: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 46, paddingHorizontal: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: c.border, backgroundColor: c.surfaceTertiary, marginTop: spacing.xs },
  optionText: { flex: 1, fontFamily: font, fontWeight: "600", fontSize: 13, color: BRAND.pearl },
  linkBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm, minHeight: 46, borderRadius: radius.pill, backgroundColor: "rgba(212,175,55,0.12)", borderWidth: 1, borderColor: "rgba(212,175,55,0.4)" },
  linkText: { fontFamily: font, fontWeight: "800", fontSize: 13, color: BRAND.pearl },
  navRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  navBtn: { flexDirection: "row", alignItems: "center", gap: 2, height: 48, paddingHorizontal: spacing.md, borderRadius: radius.pill, backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border },
  navText: { fontFamily: font, fontWeight: "700", fontSize: 13, color: BRAND.pearl },
  finishBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, height: 48, borderRadius: radius.pill, backgroundColor: BRAND.gold, paddingHorizontal: spacing.sm },
  finishText: { fontFamily: font, fontWeight: "800", fontSize: 13, color: BRAND.obsidian },
  };
});
