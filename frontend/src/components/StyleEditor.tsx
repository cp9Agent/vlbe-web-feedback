import { Pressable, Switch, Text, View } from "react-native";

import { PageStyle, uploadImage } from "@/src/api";
import { AIImageButton } from "@/src/components/AI";
import { ColorField } from "@/src/components/ColorWheel";
import { DEFAULT_SECTIONS, SECTION_LABELS } from "@/src/components/MySpace";
import { NAME_FONTS, StyledHandle, StyledName } from "@/src/components/NameText";
import { Button, Icon, pickImage, toast } from "@/src/components/ui";
import { font, makeStyles, mono, spacing, useTheme } from "@/src/theme";

const BG_TYPES = [
  { id: "theme", label: "Theme" },
  { id: "solid", label: "Solid" },
  { id: "gradient", label: "Gradient" },
  { id: "photo", label: "Photo" },
] as const;

// Name, @, fonts, glow, page background, card colours and section layout.
export function StyleEditor({ st, set, name, username }: { st: PageStyle; set: (fn: (o: PageStyle) => PageStyle) => void; name: string; username: string }) {
  const s = useStyles();
  const { colors } = useTheme();
  const put = (k: keyof PageStyle) => (v: any) => set((o) => ({ ...o, [k]: v }));
  const order = st.sections_order?.length ? st.sections_order : DEFAULT_SECTIONS;
  const hidden = new Set(st.hidden_sections ?? []);
  const move = (i: number, d: number) => set((o) => {
    const a = [...order];
    const j = i + d;
    if (j < 0 || j >= a.length) return o;
    [a[i], a[j]] = [a[j], a[i]];
    return { ...o, sections_order: a };
  });
  const toggleHide = (k: string) => set((o) => {
    const h = new Set(o.hidden_sections ?? []);
    if (h.has(k)) h.delete(k); else h.add(k);
    return { ...o, hidden_sections: [...h] };
  });
  const pickBg = async () => {
    const r = await pickImage([9, 16]);
    if (r.blocked) return toast("Photo access is off. Enable it in Settings.");
    if (!r.asset) return;
    try { put("bg_image")(await uploadImage(r.asset)); } catch (e: any) { toast(e.message); }
  };

  return (
    <View style={{ gap: spacing.md }}>
      <Text style={s.label}>NAME & @ LOOK</Text>
      <View testID="style-name-preview" style={s.preview}>
        <StyledName st={st} style={s.pName}>{name || "Your name"}</StyledName>
        <StyledHandle st={st} style={s.pHandle}>@{username || "you"}</StyledHandle>
      </View>
      <ColorField testID="style-name-color" label="Name colour" value={st.name_color} onChange={put("name_color")} />
      <ColorField testID="style-handle-color" label="@username colour" value={st.handle_color} onChange={put("handle_color")} />
      <Text style={s.sub}>Name font</Text>
      <View style={s.wrap}>
        {NAME_FONTS.map((f) => {
          const on = (st.name_font ?? "default") === f.id;
          return (
            <Pressable key={f.id} testID={`style-font-${f.id}`} onPress={() => put("name_font")(f.id)} style={[s.fontChip, on && { backgroundColor: colors.accent5 }]}>
              <Text numberOfLines={1} style={[s.fontText, f.family ? { fontFamily: f.family, fontWeight: "400" } : null, on && { color: colors.onAccent }]}>{f.label}</Text>
            </Pressable>
          );
        })}
      </View>
      <View style={s.switchRow}>
        <Text style={s.switchText}>Glow around my name</Text>
        <Switch testID="style-glow-switch" value={!!st.name_glow} onValueChange={put("name_glow")} />
      </View>
      {!!st.name_glow && <ColorField testID="style-glow-color" label="Glow colour" value={st.glow_color} onChange={put("glow_color")} />}
      <View style={s.switchRow}>
        <Text style={s.switchText}>Neon glow on my @username</Text>
        <Switch testID="style-handle-glow-switch" value={!!st.handle_glow} onValueChange={put("handle_glow")} />
      </View>
      <View style={s.switchRow}>
        <View style={{ flex: 1 }}>
          <Text style={s.switchText}>Show my name style everywhere</Text>
          <Text style={s.hint}>{st.everywhere === false ? "Only on your page" : "Posts, comments, live chat and buddy lists"}</Text>
        </View>
        <Switch testID="style-everywhere-switch" value={st.everywhere !== false} onValueChange={put("everywhere")} />
      </View>

      <Text style={[s.label, { marginTop: spacing.md }]}>PAGE BACKGROUND</Text>
      <View style={s.wrap}>
        {BG_TYPES.map((b) => {
          const on = (st.bg_type ?? "theme") === b.id;
          return (
            <Pressable key={b.id} testID={`style-bg-${b.id}`} onPress={() => put("bg_type")(b.id)} style={[s.fontChip, on && { backgroundColor: colors.accent1 }]}>
              <Text style={[s.fontText, on && { color: colors.onAccent }]}>{b.label}</Text>
            </Pressable>
          );
        })}
      </View>
      {st.bg_type === "theme" || !st.bg_type ? <Text style={s.hint}>Pick a page theme below.</Text> : null}
      {(st.bg_type === "solid" || st.bg_type === "gradient") && <ColorField testID="style-bg-color" label={st.bg_type === "gradient" ? "Gradient start" : "Background colour"} value={st.bg_color} onChange={put("bg_color")} />}
      {st.bg_type === "gradient" && <ColorField testID="style-bg-color2" label="Gradient end" value={st.bg_color2} onChange={put("bg_color2")} />}
      {st.bg_type === "photo" && (
        <View style={{ gap: spacing.sm }}>
          <Button testID="style-bg-photo-pick" title={st.bg_image ? "Change background photo" : "Choose a background photo"} variant="secondary" icon="image-outline" onPress={pickBg} />
          <AIImageButton purpose="cover" label="Make a background with AI" onImage={put("bg_image")} />
          {!!st.bg_image && <Text testID="style-bg-photo-ready" style={s.hint}>✓ Background photo ready</Text>}
        </View>
      )}
      <ColorField testID="style-text-color" label="Text colour on my page" value={st.text_color} onChange={put("text_color")} />

      <Text style={[s.label, { marginTop: spacing.md }]}>CARDS, BORDERS & BUTTONS</Text>
      <ColorField testID="style-card-color" label="Card colour" value={st.card_color} onChange={put("card_color")} />
      <ColorField testID="style-border-color" label="Border colour" value={st.border_color} onChange={put("border_color")} />
      <ColorField testID="style-button-color" label="Button & header colour" value={st.button_color} onChange={put("button_color")} />

      <Text style={[s.label, { marginTop: spacing.md }]}>SECTIONS — ORDER & SHOW/HIDE</Text>
      {order.map((k, i) => (
        <View key={k} testID={`style-section-${k}`} style={[s.secRow, hidden.has(k) && { opacity: 0.5 }]}>
          <Text style={s.secName}>{i + 1}. {SECTION_LABELS[k]}</Text>
          <Pressable testID={`style-section-up-${k}`} hitSlop={6} style={s.secBtn} onPress={() => move(i, -1)} disabled={i === 0}><Icon name="arrow-up" size={18} /></Pressable>
          <Pressable testID={`style-section-down-${k}`} hitSlop={6} style={s.secBtn} onPress={() => move(i, 1)} disabled={i === order.length - 1}><Icon name="arrow-down" size={18} /></Pressable>
          <Pressable testID={`style-section-hide-${k}`} hitSlop={6} style={s.secBtn} onPress={() => toggleHide(k)}><Icon name={hidden.has(k) ? "eye-off-outline" : "eye-outline"} size={18} /></Pressable>
        </View>
      ))}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  label: { fontFamily: mono, fontWeight: "900", fontSize: 12, color: c.onSurface, letterSpacing: 1 },
  sub: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.onSurface },
  hint: { fontFamily: font, fontSize: 12, color: c.muted },
  preview: { borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.surfaceInverse, padding: spacing.lg, gap: 4, alignItems: "flex-start" },
  pName: { fontFamily: font, fontWeight: "800", fontSize: 22, color: c.onSurfaceInverse },
  pHandle: { fontFamily: font, fontSize: 14, color: c.onSurfaceInverse },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  fontChip: { minHeight: 40, paddingHorizontal: spacing.md, justifyContent: "center", borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.surface },
  fontText: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.onSurface },
  switchRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 48 },
  switchText: { flex: 1, fontFamily: font, fontWeight: "700", fontSize: 14, color: c.onSurface },
  secRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs, borderWidth: 2, borderColor: c.onSurface, paddingLeft: spacing.md, minHeight: 48 },
  secName: { flex: 1, fontFamily: font, fontWeight: "700", fontSize: 14, color: c.onSurface },
  secBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
}));
