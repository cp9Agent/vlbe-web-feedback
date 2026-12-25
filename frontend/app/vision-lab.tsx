import { useEffect, useState } from "react";
import { Platform, Pressable, ScrollView, Text, View } from "react-native";

import { useAuth } from "@/src/auth";
import { attachVision, detachVision, visionStats } from "@/src/vision/engine";
import { replaceVision } from "@/src/vision/store";
import { DEFAULT_VISION, type Vision } from "@/src/vision/types";

// VlBΞ Vision lab (web): runs the real engine on a synthetic camera track and measures the processed output.
// Used to verify the GPU pipeline end to end without a physical camera.
const CASES: [string, Partial<Vision>][] = [
  ["noir grade", { grade: "noir", gradeAmt: 100 }],
  ["warm + exposure", { warmth: 80, exposure: 40 }],
  ["ring light", { light: "ring", lightAmt: 100 }],
  ["vignette", { vignette: 100 }],
  ["background blur (AI)", { bg: "blur", bgAmt: 100 }],
  ["animated galaxy (AI)", { bg: "image", bgUrl: "anim:galaxy" }],
  ["all off", { on: false }],
];

export default function VisionLab() {
  const { user } = useAuth();
  const [log, setLog] = useState<string[]>([]);
  const [run, setRun] = useState(0);
  useEffect(() => {
    if (Platform.OS !== "web" || !run) return;
    let alive = true;
    const src = document.createElement("canvas"); src.width = 320; src.height = 180;
    const x = src.getContext("2d")!;
    let t = 0;
    const draw = () => { if (!alive) return; t++; x.fillStyle = "rgb(200,120,60)"; x.fillRect(0, 0, 320, 180); x.fillStyle = "rgb(60,140,220)"; x.fillRect(0, 0, 160, 180); x.fillStyle = "white"; x.fillRect((t * 2) % 300, 80, 20, 20); requestAnimationFrame(draw); };
    draw();
    const raw = (src as any).captureStream(30).getVideoTracks()[0] as MediaStreamTrack;
    let out: MediaStreamTrack = raw;
    const fake = { setProcessor: async (p: any) => { await p.init({ track: raw, kind: "video" }); out = p.processedTrack; }, stopProcessor: async () => { out = raw; } };
    const vid = document.createElement("video"); vid.muted = true; vid.playsInline = true; vid.width = 320; vid.height = 180;
    vid.setAttribute("data-testid", "vision-lab-video"); document.body.appendChild(vid);
    const probe = document.createElement("canvas"); probe.width = 320; probe.height = 180; const px = probe.getContext("2d", { willReadFrequently: true })!;
    const sample = async () => {
      vid.srcObject = new MediaStream([out]); await vid.play().catch(() => {});
      await new Promise((r) => setTimeout(r, 700));
      px.drawImage(vid, 0, 0, 320, 180);
      const a = px.getImageData(240, 20, 1, 1).data, b = px.getImageData(40, 20, 1, 1).data;
      return `R(${a[0]},${a[1]},${a[2]}) L(${b[0]},${b[1]},${b[2]}) processed=${out !== raw}`;
    };
    (async () => {
      replaceVision({ ...DEFAULT_VISION });
      attachVision(fake);
      const lines = [`original: ${await sample()}`];
      for (const [name, patch] of CASES) {
        replaceVision({ ...DEFAULT_VISION, ...patch });
        await new Promise((r) => setTimeout(r, patch.bg ? 6000 : 400));
        lines.push(`${name}: ${await sample()} · ${JSON.stringify(visionStats())}`);
        if (alive) setLog([...lines]);
      }
      lines.push("done");
      if (alive) setLog([...lines]);
    })().catch((e) => setLog((l) => [...l, `error: ${e?.message ?? e}`]));
    return () => { alive = false; detachVision(); vid.remove(); raw.stop(); replaceVision({ ...DEFAULT_VISION }); };
  }, [run]);
  if (user?.role !== "admin") return <Text style={{ padding: 24 }}>Admins only.</Text>;
  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 8 }}>
      <Text style={{ fontWeight: "900", fontSize: 18 }}>VlBΞ Vision lab</Text>
      <Pressable testID="vision-lab-run" onPress={() => setRun((r) => r + 1)} style={{ padding: 12, backgroundColor: "#D4AF37", borderRadius: 10, alignSelf: "flex-start" }}><Text>Run engine test</Text></Pressable>
      <View testID="vision-lab-log">{log.map((l, i) => <Text key={i} style={{ fontSize: 11 }}>{l}</Text>)}</View>
    </ScrollView>
  );
}
