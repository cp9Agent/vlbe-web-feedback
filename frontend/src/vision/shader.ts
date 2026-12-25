// VlBΞ Vision GPU shader (GLSL ES 1.00): used as-is by the web engine (WebGL) and the Android engine (OpenGL ES,
// copied to modules/vlbe-vision/android/src/main/assets/vlbe_vision.frag by `node scripts/vision-shader.js`).
// One full-screen pass: beauty, colour grade (analytic 3D LUT), HDR, low light, lighting, background, 3D effects.
export const VISION_FRAG = `
#ifdef OES_INPUT
#extension GL_OES_EGL_image_external : require
#endif
precision highp float;
varying vec2 vUv;          // output position, y up
varying vec2 vTc;          // camera texture coordinate
#ifdef OES_INPUT
uniform samplerExternalOES uTex;
#else
uniform sampler2D uTex;
#endif
uniform mat4 uTexMat;
uniform sampler2D uMask;   // person probability, rows top-first
uniform sampler2D uBg;     // background photo, rows top-first
uniform float uHasMask, uHasBg, uRot, uAspect, uTime, uLevel;
uniform vec2 uTexel;
uniform float uExposure, uContrast, uSat, uWarm, uSharpen, uDenoise, uVig, uHdr, uAutoEV;
uniform vec3 uSh, uHi; uniform vec4 uGrade; uniform float uGradeAmt;
uniform float uSmooth, uBlemish;
uniform vec4 uEyes, uMouth, uCheeks; uniform vec2 uFaceC; uniform float uFaceR, uHasFace, uMouthOpen;
uniform float uEyeAmt, uTeeth, uLips, uBlush; uniform vec3 uLipColor;
uniform float uLight, uLightAmt, uShadows; uniform vec2 uLightDir; uniform vec3 uLightC1, uLightC2;
uniform float uBgMode, uBgAnim, uBgAmt, uDepth, uBgMatch; uniform vec3 uBgColor, uBgAvg; uniform vec4 uBgXf;
uniform float uFx, uFxAmt; uniform vec3 uFxColor;

vec3 cam(vec2 uv) { return texture2D(uTex, (uTexMat * vec4(uv, 0.0, 1.0)).xy).rgb; }
float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
vec2 upright(vec2 p) {
  if (uRot < 45.0) return p;
  if (uRot < 135.0) return vec2(p.y, 1.0 - p.x);
  if (uRot < 225.0) return vec2(1.0 - p.x, 1.0 - p.y);
  return vec2(1.0 - p.y, p.x);
}
float mask(vec2 p) { return uHasMask > 0.5 ? texture2D(uMask, vec2(p.x, 1.0 - p.y)).r : 1.0; }
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * noise(p); p *= 2.03; a *= 0.5; } return s; }
// skin likelihood from chroma only (Cb/Cr), so it works the same on every complexion
float skin(vec3 c) {
  float cb = 0.5 - 0.168736 * c.r - 0.331264 * c.g + 0.5 * c.b;
  float cr = 0.5 + 0.5 * c.r - 0.418688 * c.g - 0.081312 * c.b;
  float d = length((vec2(cb, cr) - vec2(0.42, 0.6)) / vec2(0.09, 0.075));
  return (1.0 - smoothstep(0.7, 1.25, d)) * smoothstep(0.06, 0.16, lum(c));
}
// edge-preserving blur (bilateral, 12 taps): smooths skin, keeps edges, pores are added back afterwards
vec3 bilateral(vec2 uv, vec3 c0, float r) {
  vec3 acc = c0; float w = 1.0;
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 2.39996; float rr = r * (0.35 + 0.65 * fract(float(i) * 0.618));
    vec2 o = vec2(cos(a), sin(a)) * rr * uTexel;
    vec3 c = cam(uv + o);
    float k = exp(-pow(length(c - c0) * 9.0, 2.0));
    acc += c * k; w += k;
  }
  return acc / w;
}
vec3 bokeh(vec2 uv, float r) {
  vec3 acc = vec3(0.0); float w = 0.0;
  for (int i = 0; i < 20; i++) {
    float t = float(i) / 20.0; float a = float(i) * 2.39996;
    vec2 o = vec2(cos(a), sin(a)) * sqrt(t) * r * uTexel;
    float k = 1.0 - mask(uv + o) * 0.85; // do not bleed the person into the background
    acc += cam(uv + o) * k; w += k;
  }
  return acc / max(w, 0.001);
}
vec3 animBg(vec2 p, float id) {
  float t = uTime;
  if (id < 1.5) { // aurora
    float n = fbm(vec2(p.x * 3.0 + t * 0.15, p.y * 1.5 - t * 0.05));
    return mix(vec3(0.02, 0.05, 0.12), mix(vec3(0.1, 0.9, 0.6), vec3(0.55, 0.3, 0.95), p.x), smoothstep(0.35, 0.8, n) * (0.4 + p.y));
  }
  if (id < 2.5) { // galaxy
    vec3 c = mix(vec3(0.03, 0.02, 0.1), vec3(0.35, 0.1, 0.45), fbm(p * 3.0 + t * 0.03));
    float s = step(0.996, hash(floor(p * 220.0))) * (0.6 + 0.4 * sin(t * 3.0 + hash(floor(p * 220.0)) * 40.0));
    return c + vec3(s);
  }
  if (id < 3.5) { // liquid gold
    float n = fbm(p * 2.5 + vec2(t * 0.1, -t * 0.07));
    return mix(vec3(0.18, 0.09, 0.02), vec3(1.0, 0.82, 0.42), pow(smoothstep(0.3, 0.85, n), 1.5));
  }
  vec3 c = vec3(0.03); // club lights
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    vec2 cp = vec2(0.5 + 0.4 * sin(t * (0.6 + fi * 0.3) + fi * 2.0), 0.8);
    float beam = smoothstep(0.12, 0.0, abs((p.x - cp.x) - (p.y - cp.y) * 0.4 * sin(t + fi)));
    c += beam * vec3(fi == 0.0 ? 1.0 : 0.2, fi == 1.0 ? 0.3 : 0.1, fi == 2.0 ? 1.0 : 0.6) * 0.8;
  }
  return c;
}
float ell(vec2 p, vec2 c, vec2 r) { vec2 d = (p - c) / r; return 1.0 - smoothstep(0.55, 1.0, dot(d, d)); }

void main() {
  vec2 uv = vUv;
  vec2 up = upright(uv);
  vec2 asp = vec2(uAspect, 1.0);
  vec3 src = cam(uv);
  vec3 c = src;
  float m = mask(uv);

  // ---- beauty (appearance changing, 0 = off)
  float sk = skin(src) * (uHasMask > 0.5 ? smoothstep(0.3, 0.7, m) : 1.0);
  float sAmt = clamp(uSmooth * 0.85 + uBlemish * 0.6, 0.0, 1.0);
  if (sAmt > 0.001 || uDenoise > 0.001) {
    vec3 b = bilateral(uv, src, 2.0 + 5.0 * sAmt + 2.0 * uDenoise);
    vec3 fine = src - (cam(uv + vec2(uTexel.x, 0.0)) + cam(uv - vec2(uTexel.x, 0.0)) + cam(uv + vec2(0.0, uTexel.y)) + cam(uv - vec2(0.0, uTexel.y))) * 0.25;
    c = mix(c, b, clamp(sAmt * sk, 0.0, 1.0));
    c += fine * 0.45 * sAmt * sk;            // texture preservation
    c = mix(c, b, uDenoise * 0.6 * (1.0 - sk)); // noise reduction elsewhere
  }
  if (uSharpen > 0.001) {
    vec3 bl = (cam(uv + vec2(uTexel.x, 0.0)) + cam(uv - vec2(uTexel.x, 0.0)) + cam(uv + vec2(0.0, uTexel.y)) + cam(uv - vec2(0.0, uTexel.y))) * 0.25;
    c += (src - bl) * uSharpen * 1.6 * (1.0 - 0.6 * sk);
  }
  if (uHasFace > 0.5) {
    float eyes = max(ell(up * asp, uEyes.xy * asp, vec2(uFaceR * 0.18)), ell(up * asp, uEyes.zw * asp, vec2(uFaceR * 0.18)));
    c = mix(c, clamp((c - 0.5) * 1.12 + 0.5 + 0.05, 0.0, 1.0), eyes * uEyeAmt);
    float mouth = ell(up * asp, uMouth.xy * asp, vec2(uMouth.z * 0.5, max(uMouth.w * 0.5, 0.001)));
    float tooth = mouth * uMouthOpen * smoothstep(0.35, 0.6, lum(c)) * (1.0 - smoothstep(0.15, 0.35, length(c - vec3(lum(c)))));
    c = mix(c, vec3(lum(c)) * 1.08 + 0.03, tooth * uTeeth);
    float lips = ell(up * asp, uMouth.xy * asp, vec2(uMouth.z * 0.62, max(uMouth.w * 0.9, uMouth.z * 0.2))) * (1.0 - tooth * 1.5);
    c = mix(c, c * uLipColor * 1.6, clamp(lips, 0.0, 1.0) * uLips * 0.7);
    float cheeks = ell(up * asp, uCheeks.xy * asp, vec2(uFaceR * 0.33)) + ell(up * asp, uCheeks.zw * asp, vec2(uFaceR * 0.33));
    c = mix(c, c * vec3(1.08, 0.9, 0.92), clamp(cheeks, 0.0, 1.0) * uBlush * 0.6);
  }

  // ---- exposure, low light, HDR
  c *= pow(2.0, uExposure * 1.2 + uAutoEV);
  if (uHdr > 0.001) {
    float l = lum(c);
    c *= 1.0 + uHdr * 0.55 * (1.0 - smoothstep(0.0, 0.5, l));      // lift shadows
    c = mix(c, c / (1.0 + c * 0.6), uHdr * smoothstep(0.55, 1.0, l)); // roll off highlights
  }
  c.r += uWarm * 0.07; c.b -= uWarm * 0.07;

  // ---- cinematic grade (same maths each engine bakes into a 3D LUT)
  if (uGradeAmt > 0.001) {
    vec3 g = c; float l = lum(g);
    g += mix(uSh, uHi, smoothstep(0.1, 0.9, l));
    g.r += uGrade.z * 0.06; g.b -= uGrade.z * 0.06;
    g = (g - 0.5) * uGrade.x + 0.5;
    g = mix(vec3(lum(g)), g, uGrade.y);
    g = g * (1.0 - uGrade.w) + uGrade.w * 0.12;
    c = mix(c, g, uGradeAmt);
  }
  c = (c - 0.5) * (1.0 + uContrast * 0.5) + 0.5;
  c = mix(vec3(lum(c)), c, 1.0 + uSat);

  // ---- virtual lighting (follows the face / body)
  if (uLight > 0.5) {
    vec2 d = (up - uFaceC) * asp;
    float dist = length(d) / max(uFaceR, 0.05);
    float side = dot(normalize(d + 0.0001), uLightDir);
    float body = uHasMask > 0.5 ? smoothstep(0.25, 0.75, m) : 1.0;
    vec3 add = vec3(0.0); float shade = 0.0;
    if (uLight < 1.5) { add = uLightC1 * exp(-dist * dist * 0.35) * 0.35; }
    else if (uLight < 2.5) { add = uLightC1 * clamp(side * 0.5 + 0.5, 0.0, 1.0) * exp(-dist * 0.35) * 0.4; shade = clamp(-side, 0.0, 1.0) * uShadows; }
    else if (uLight < 3.5) { add = mix(uLightC2, uLightC1, clamp(side * 0.5 + 0.5, 0.0, 1.0)) * exp(-dist * 0.3) * 0.45; }
    else { add = uLightC1 * clamp(side, 0.0, 1.0) * 0.35 + uLightC2 * smoothstep(0.6, 1.0, -side) * 0.3 * smoothstep(0.4, 1.2, dist); shade = clamp(-side * 0.7, 0.0, 1.0) * uShadows; }
    c = c + add * uLightAmt * body * (1.0 - c * 0.5);
    c *= 1.0 - shade * 0.45 * uLightAmt * body;
  }

  // ---- background studio: blur, colour, photo, animated, depth of field
  if (uHasMask > 0.5 && (uBgMode > 0.5 || uDepth > 0.001)) {
    float fg = smoothstep(0.35, 0.65, m);
    vec3 bg;
    if (uBgMode < 0.5 || uBgMode < 1.5) bg = bokeh(uv, 6.0 + 26.0 * (uBgMode > 0.5 ? uBgAmt : uDepth));
    else if (uBgMode < 2.5) bg = uBgColor;
    else if (uBgAnim > 0.5) bg = animBg(up, uBgAnim);
    else bg = uHasBg > 0.5 ? texture2D(uBg, vec2(up.x * uBgXf.x + uBgXf.z, 1.0 - (up.y * uBgXf.y + uBgXf.w))).rgb : uBgColor;
    if (uBgMode > 1.5) c = mix(c, c * (0.75 + 0.5 * uBgAvg / max(lum(uBgAvg), 0.05)), uBgMatch * 0.35 * fg); // match subject to the scene
    c = mix(bg, c, fg);
  }

  // ---- 3D effects that wrap around your silhouette
  if (uFx > 0.5 && uHasMask > 0.5) {
    float halo = 0.0;
    for (int i = 0; i < 8; i++) { float a = float(i) * 0.785; halo += mask(uv + vec2(cos(a), sin(a)) * uTexel * 22.0); }
    halo = clamp(halo / 8.0 - m * 0.9, 0.0, 1.0);
    float t = uTime;
    vec3 fxc = vec3(0.0);
    if (uFx < 1.5) fxc = uFxColor * halo * (0.75 + 0.25 * sin(t * 3.0)) * 1.6;
    else if (uFx < 2.5) { float n = fbm(vec2(up.x * 9.0, up.y * 5.0 - t * 2.2)); fxc = mix(vec3(1.0, 0.2, 0.0), vec3(1.0, 0.85, 0.3), n) * smoothstep(0.25, 0.75, n * halo * 2.2) * 1.4; }
    else if (uFx < 3.5) { float f = step(0.82, hash(vec2(floor(t * 12.0), 3.0))); float n = fbm(up * 14.0 + t * 6.0); fxc = uFxColor * halo * (0.35 + f * 1.6) * smoothstep(0.45, 0.7, n) * 2.0; }
    else if (uFx < 4.5) { float n = fbm(vec2(up.x * 4.0 + t * 0.2, up.y * 3.0 - t * 0.4)); fxc = uFxColor * n * clamp(halo * 2.5, 0.0, 1.0) * 0.6; }
    else { vec2 g = floor(up * vec2(90.0 * uAspect, 90.0)); float s = step(0.985, hash(g + floor(t * 2.0))); fxc = uFxColor * s * clamp(halo * 3.0 + 0.15 * (1.0 - m), 0.0, 1.0) * 2.0; }
    c += fxc * uFxAmt;
  }

  if (uVig > 0.001) { vec2 d = (up - 0.5) * asp; c *= 1.0 - uVig * smoothstep(0.35, 0.95, length(d)); }
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;

export const VISION_VERT = `
attribute vec2 aPos;
uniform mat4 uTexMat;
varying vec2 vUv;
varying vec2 vTc;
void main() { vUv = aPos * 0.5 + 0.5; vTc = vUv; gl_Position = vec4(aPos, 0.0, 1.0); }
`;
