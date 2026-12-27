// Web engine: a LiveKit track processor. Camera frames -> WebGL shader (+ MediaPipe person mask & face landmarks)
// -> canvas track that LiveKit publishes in place of the raw camera (swapped with replaceTrack: no reconnect).
import { VISION_FRAG, VISION_VERT } from "@/src/vision/shader";
import { gradeById, isActive, type Vision } from "@/src/vision/types";

const MP = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0";
const WASM = `${MP}/wasm`;
// loaded straight from the CDN at runtime (only when an AI effect is chosen), so it never weighs down the app bundle
const importUrl = new Function("u", "return import(u)") as (u: string) => Promise<any>;
const SEG_MODEL = "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite";
const FACE_MODEL = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

export type VisionStats = { engine: string; fps: number; ms: number; level: number; luma: number; warmth: number; running: boolean; error?: string; models?: boolean };
export type VisionSupport = { available: boolean; face: boolean; person: boolean; reason?: string };

let settings: Vision | null = null;
let stats: VisionStats = { engine: "web-webgl", fps: 0, ms: 0, level: 2, luma: 0.5, warmth: 0, running: false };
let current: { track: any; proc: VisionProcessor | null } | null = null;

const hex = (h: string): [number, number, number] => {
  const n = parseInt((h || "#000000").replace("#", "").padEnd(6, "0").slice(0, 6), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
const needsPerson = (v: Vision) => v.bg !== "none" || v.fx !== "none" || v.depth > 0 || v.light !== "none" || v.smooth > 0 || v.blemish > 0;
const needsFace = (v: Vision) => v.eyes > 0 || v.teeth > 0 || v.lips > 0 || v.blush > 0 || v.light !== "none";

let vision: any = null; // shared MediaPipe module + models (loaded once, only when an effect needs them)
let segmenter: any = null, faces: any = null, loading: Promise<void> | null = null;
function loadModels() {
  if (!loading) {
    loading = (async () => {
      vision = await importUrl(`${MP}/vision_bundle.mjs`);
      const files = await vision.FilesetResolver.forVisionTasks(WASM);
      segmenter = await vision.ImageSegmenter.createFromOptions(files, { baseOptions: { modelAssetPath: SEG_MODEL, delegate: "GPU" }, runningMode: "VIDEO", outputConfidenceMasks: true, outputCategoryMask: false });
      faces = await vision.FaceLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: FACE_MODEL, delegate: "GPU" }, runningMode: "VIDEO", numFaces: 1 });
      stats = { ...stats, models: true };
    })().catch((e) => { stats = { ...stats, error: `AI models unavailable: ${e?.message ?? e}` }; });
  }
  return loading;
}

class VisionProcessor {
  name = "vlbe-vision";
  processedTrack?: MediaStreamTrack;
  private video!: HTMLVideoElement; private canvas!: HTMLCanvasElement; private gl!: WebGLRenderingContext;
  private prog!: WebGLProgram; private texCam!: WebGLTexture; private texMask!: WebGLTexture; private texBg!: WebGLTexture;
  private loc: Record<string, WebGLUniformLocation | null> = {};
  private raf = 0; private alive = false; private n = 0; private t0 = performance.now(); private frames = 0; private lastFps = performance.now();
  private hasMask = false; private face: { c: [number, number]; r: number; eyes: number[]; mouth: number[]; cheeks: number[]; open: number } | null = null;
  private bgUrl: string | null = null; private hasBg = false; private bgXf = [1, 1, 0, 0]; private bgAvg: [number, number, number] = [0.3, 0.3, 0.3];
  private autoEV = 0; private avgMs = 8; private small = new Uint8Array(16 * 9 * 4); private smallFbo: WebGLFramebuffer | null = null;

  async init(opts: { track: MediaStreamTrack }) {
    const st = opts.track.getSettings();
    const w = st.width || 1280, h = st.height || 720;
    this.video = document.createElement("video");
    this.video.muted = true; this.video.playsInline = true; this.video.srcObject = new MediaStream([opts.track]);
    await this.video.play().catch(() => {});
    this.canvas = document.createElement("canvas");
    this.canvas.width = w; this.canvas.height = h;
    const gl = this.canvas.getContext("webgl", { premultipliedAlpha: false, preserveDrawingBuffer: false, antialias: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("WebGL not available");
    this.gl = gl;
    this.prog = this.compile();
    this.texCam = this.tex(); this.texMask = this.tex(); this.texBg = this.tex();
    // tiny read-back target for low light & Auto Director scene stats
    const t = this.tex(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 16, 9, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    this.smallFbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.smallFbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const fps = (st.frameRate ?? 30) >= 50 ? 60 : 30;
    this.processedTrack = (this.canvas as any).captureStream(fps).getVideoTracks()[0];
    this.alive = true;
    stats = { ...stats, running: true, error: undefined };
    this.loop();
  }
  async restart(opts: { track: MediaStreamTrack }) { await this.destroy(); await this.init(opts); }
  async destroy() {
    this.alive = false; cancelAnimationFrame(this.raf);
    this.processedTrack?.stop();
    this.video?.pause(); if (this.video) this.video.srcObject = null;
    stats = { ...stats, running: false };
  }

  private tex() {
    const gl = this.gl; const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  private compile() {
    const gl = this.gl;
    const sh = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader"); return s; };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VISION_VERT)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, VISION_FRAG));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "link");
    gl.useProgram(p);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(p, "aPos"); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const u = gl.getActiveUniform(p, i)!; this.loc[u.name] = gl.getUniformLocation(p, u.name); }
    return p;
  }
  private u(name: string, ...v: number[]) {
    const l = this.loc[name]; if (!l) return;
    const gl = this.gl;
    if (v.length === 1) gl.uniform1f(l, v[0]); else if (v.length === 2) gl.uniform2f(l, v[0], v[1]); else if (v.length === 3) gl.uniform3f(l, v[0], v[1], v[2]); else gl.uniform4f(l, v[0], v[1], v[2], v[3]);
  }

  private loop = () => {
    if (!this.alive) return;
    const v: any = this.video;
    const next = () => { if (this.alive) this.raf = document.hidden ? (setTimeout(this.loop, 33) as any) : requestAnimationFrame(this.loop); };
    if (v.readyState < 2) return next();
    const t = performance.now();
    try { this.frame(); } catch (e: any) {
      stats = { ...stats, error: String(e?.message ?? e) };
      failSafe(); // GPU problem: go back to the original camera feed
      return;
    }
    const ms = performance.now() - t;
    this.avgMs = this.avgMs * 0.92 + ms * 0.08;
    // adaptive quality: heavy frames lower the level (fewer AI passes); headroom brings it back
    if (this.avgMs > 26 && stats.level > 0 && this.n % 30 === 0) stats = { ...stats, level: stats.level - 1 };
    else if (this.avgMs < 10 && stats.level < 2 && this.n % 150 === 0) stats = { ...stats, level: stats.level + 1 };
    this.frames++;
    if (t - this.lastFps > 1000) { stats = { ...stats, fps: Math.round((this.frames * 1000) / (t - this.lastFps)), ms: Math.round(this.avgMs * 10) / 10 }; this.frames = 0; this.lastFps = t; }
    next();
  };

  private frame() {
    const s = settings; const gl = this.gl; const v = this.video;
    const w = v.videoWidth, h = v.videoHeight;
    if (!w) return;
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    this.n++;
    const ts = performance.now();
    const lvl = Math.min(stats.level, (s as any)?.maxLevel ?? 2);
    if (s && s.on && needsPerson(s) && segmenter && lvl > 0 && this.n % (lvl === 2 ? 1 : 2) === 0) {
      segmenter.segmentForVideo(v, ts, (r: any) => {
        const mk = r.confidenceMasks?.[0];
        if (!mk) return;
        const data: Float32Array = mk.getAsFloat32Array();
        const bytes = new Uint8Array(data.length);
        for (let i = 0; i < data.length; i++) bytes[i] = data[i] * 255;
        gl.bindTexture(gl.TEXTURE_2D, this.texMask);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, mk.width, mk.height, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, bytes);
        this.hasMask = true;
      });
    } else if (!s || !needsPerson(s) || lvl === 0) this.hasMask = false;
    if (s && s.on && needsFace(s) && faces && lvl > 0 && this.n % (lvl === 2 ? 3 : 6) === 0) {
      const r = faces.detectForVideo(v, ts + 0.5);
      const L = r.faceLandmarks?.[0];
      if (L) { // MediaPipe y is top-down; the shader works y-up
        const p = (i: number) => [L[i].x, 1 - L[i].y];
        const mid = (a: number, b: number) => [(L[a].x + L[b].x) / 2, 1 - (L[a].y + L[b].y) / 2];
        const fw = Math.hypot(L[454].x - L[234].x, L[454].y - L[234].y) * (w / h);
        const mw = Math.abs(L[308].x - L[78].x) * (w / h), mh = Math.abs(L[14].y - L[13].y);
        this.face = { c: mid(10, 152) as any, r: fw * 0.6, eyes: [...mid(33, 133), ...mid(362, 263)], mouth: [...mid(13, 14), mw, Math.max(mh, mw * 0.18)], cheeks: [...p(50), ...p(280)], open: Math.min(1, mh / Math.max(mw * 0.12, 0.0001) - 0.4) };
      } else this.face = null;
    } else if (!s || !needsFace(s)) this.face = null;
    if (s?.bg === "image" && s.bgUrl !== this.bgUrl) this.loadBg(s.bgUrl);

    gl.bindTexture(gl.TEXTURE_2D, this.texCam);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, v);
    gl.useProgram(this.prog);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.texCam); gl.uniform1i(this.loc.uTex, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.texMask); gl.uniform1i(this.loc.uMask, 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.texBg); gl.uniform1i(this.loc.uBg, 2);
    // video rows are top-first: flip so the shader can work y-up
    gl.uniformMatrix4fv(this.loc.uTexMat, false, new Float32Array([1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 1]));
    this.setUniforms(s, w, h);
    // scene stats every 15 frames (low light + Auto Director)
    if (this.n % 15 === 0) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.smallFbo); gl.viewport(0, 0, 16, 9);
      this.u("uHasMask", 0); this.u("uGradeAmt", 0); this.u("uAutoEV", 0); this.u("uExposure", 0); this.u("uLight", 0); this.u("uFx", 0); this.u("uBgMode", 0); this.u("uDepth", 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.readPixels(0, 0, 16, 9, gl.RGBA, gl.UNSIGNED_BYTE, this.small);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      let r = 0, g = 0, b = 0;
      for (let i = 0; i < this.small.length; i += 4) { r += this.small[i]; g += this.small[i + 1]; b += this.small[i + 2]; }
      const k = 255 * (this.small.length / 4); r /= k; g /= k; b /= k;
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      stats = { ...stats, luma, warmth: r - b };
      this.setUniforms(s, w, h);
    }
    const target = s?.autoLow ? Math.max(0, Math.min(1.2, (0.42 - stats.luma) * 2.6)) : 0;
    this.autoEV += (target - this.autoEV) * 0.08;
    this.u("uAutoEV", this.autoEV);
    gl.viewport(0, 0, w, h);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private setUniforms(s: Vision | null, w: number, h: number) {
    const on = !!s && s.on;
    const z = (x: number) => (on ? x : 0);
    const g = gradeById(s?.grade ?? "none");
    this.u("uTexel", 1 / w, 1 / h); this.u("uAspect", w / h); this.u("uRot", 0); this.u("uTime", (performance.now() - this.t0) / 1000); this.u("uLevel", stats.level);
    this.u("uHasMask", on && this.hasMask ? 1 : 0); this.u("uHasBg", this.hasBg ? 1 : 0);
    if (!s) return;
    this.u("uExposure", z(s.exposure / 100)); this.u("uContrast", z(s.contrast / 100)); this.u("uSat", z(s.saturation / 100)); this.u("uWarm", z(s.warmth / 100));
    this.u("uSharpen", z(s.sharpen / 100)); this.u("uDenoise", z(s.denoise / 100)); this.u("uVig", z(s.vignette / 100)); this.u("uHdr", z(s.hdr / 100));
    this.u("uSh", ...g.sh); this.u("uHi", ...g.hi); this.u("uGrade", g.con, g.sat, g.warm, g.fade); this.u("uGradeAmt", z(g.id === "none" ? 0 : s.gradeAmt / 100));
    this.u("uSmooth", z(s.smooth / 100)); this.u("uBlemish", z(s.blemish / 100));
    const f = this.face;
    this.u("uHasFace", on && f ? 1 : 0);
    this.u("uFaceC", ...(f?.c ?? [0.5, 0.6])); this.u("uFaceR", f?.r ?? 0.35);
    if (f) { this.u("uEyes", ...(f.eyes as [number, number, number, number])); this.u("uMouth", ...(f.mouth as [number, number, number, number])); this.u("uCheeks", ...(f.cheeks as [number, number, number, number])); this.u("uMouthOpen", Math.max(0, f.open)); }
    this.u("uEyeAmt", z(s.eyes / 100)); this.u("uTeeth", z(s.teeth / 100)); this.u("uLips", z(s.lips / 100)); this.u("uBlush", z(s.blush / 100)); this.u("uLipColor", ...hex(s.lipColor));
    const a = (s.lightAngle * Math.PI) / 180;
    this.u("uLight", z(["none", "ring", "studio", "rgb", "cinematic"].indexOf(s.light))); this.u("uLightAmt", s.lightAmt / 100); this.u("uShadows", s.shadows / 100);
    this.u("uLightDir", Math.cos(a), Math.sin(a)); this.u("uLightC1", ...hex(s.lightColor)); this.u("uLightC2", ...hex(s.lightColor2));
    const anim = s.bgUrl?.startsWith("anim:") ? ["", "aurora", "galaxy", "gold", "club"].indexOf(s.bgUrl.slice(5)) : 0;
    this.u("uBgMode", z(["none", "blur", "color", "image"].indexOf(s.bg))); this.u("uBgAnim", Math.max(0, anim)); this.u("uBgAmt", s.bgAmt / 100); this.u("uDepth", z(s.depth / 100));
    this.u("uBgColor", ...hex(s.bgColor)); this.u("uBgAvg", ...(s.bg === "color" ? hex(s.bgColor) : this.bgAvg)); this.u("uBgMatch", s.bgMatch / 100); this.u("uBgXf", ...(this.bgXf as [number, number, number, number]));
    this.u("uFx", z(["none", "aura", "fire", "lightning", "smoke", "sparkle"].indexOf(s.fx))); this.u("uFxAmt", s.fxAmt / 100); this.u("uFxColor", ...hex(s.fxColor));
  }

  private loadBg(url: string | null) {
    this.bgUrl = url; this.hasBg = false;
    if (!url || url.startsWith("anim:")) return;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (this.bgUrl !== url || !this.alive) return;
      const gl = this.gl;
      gl.bindTexture(gl.TEXTURE_2D, this.texBg);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
      // aspect-fill the photo behind you
      const ca = this.canvas.width / this.canvas.height, ia = img.width / img.height;
      this.bgXf = ia > ca ? [ca / ia, 1, (1 - ca / ia) / 2, 0] : [1, ia / ca, 0, (1 - ia / ca) / 2];
      const c2 = document.createElement("canvas"); c2.width = 8; c2.height = 8;
      const x = c2.getContext("2d"); x?.drawImage(img, 0, 0, 8, 8);
      const d = x?.getImageData(0, 0, 8, 8).data;
      if (d) { let r = 0, g = 0, b = 0; for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; } const k = 255 * 64; this.bgAvg = [r / k, g / k, b / k]; }
      this.hasBg = true;
    };
    img.src = url;
  }
}

function failSafe() {
  const c = current;
  if (c?.track?.stopProcessor) c.track.stopProcessor().catch(() => {});
  if (c) c.proc = null;
}

async function sync() {
  const c = current;
  if (!c?.track) return;
  const want = !!settings && isActive(settings);
  if (want && !c.proc) {
    if (needsPerson(settings!) || needsFace(settings!)) loadModels();
    const p = new VisionProcessor();
    c.proc = p;
    try { await c.track.setProcessor(p as any); } catch (e: any) { c.proc = null; stats = { ...stats, error: String(e?.message ?? e) }; }
  } else if (!want && c.proc) { // everything off: hand LiveKit the original camera again
    c.proc = null; stats = { ...stats, running: false };
    await c.track.stopProcessor?.().catch(() => {});
  } else if (want && (needsPerson(settings!) || needsFace(settings!))) loadModels();
}

export function visionSupport(): VisionSupport {
  const ok = typeof document !== "undefined" && !!document.createElement("canvas").getContext("webgl") && typeof (HTMLCanvasElement.prototype as any).captureStream === "function";
  return { available: ok, face: ok, person: ok, reason: ok ? undefined : "This browser can't process video" };
}
let chain: Promise<void> = Promise.resolve();
const queueSync = () => { chain = chain.then(sync, sync); };
export function pushSettings(v: Vision) { settings = v; queueSync(); }
/** Attach to the local LiveKit camera track (call again when the camera track changes). */
export function attachVision(track: any) {
  if (current?.track === track) return;
  current = { track, proc: null };
  queueSync();
}
export function detachVision() { current = null; stats = { ...stats, running: false }; }
export const visionStats = () => stats;
export const nativeVitals = (): Record<string, any> | null => null;
// Browsers control zoom / focus / torch through the camera track itself (see src/liveCamera.ts).
export type CamInfo = { hw: boolean; minZoom: number; maxZoom: number; torch: boolean; torchLevels?: boolean; evMin: number; evMax: number; ultraWide?: string | null; isUltraWide?: boolean };
export const camInfo = (_id: string, _front: boolean): CamInfo | null => null;
export const camZoom = (_z: number, _id: string, _front: boolean, _gpuOnly = false) => {};
export const camFocus = (_x: number, _y: number, _id: string, _front: boolean): "hardware" | "brightness" | null => null;
export const camExposure = (_ev: number, _id: string, _front: boolean) => false;
export const camTorch = (_on: boolean, _level: number, _id: string, _front: boolean) => false;
export const camDarkness = (_id: string, _front: boolean): number | null => (stats.running ? Math.max(0, Math.min(1, 1 - stats.luma * 2)) : null);
