import assert from "node:assert/strict";
import { test } from "node:test";
import { registerHooks } from "node:module";
import { AudioSessionCoordinator } from "../src/media/AudioSessionCoordinator.ts";
import { measureVisibleRect } from "../src/media/FeedGeometry.ts";

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

test("playback config is deduplicated and restored only after the last live lease", async () => {
  const log = [];
  const coordinator = new AudioSessionCoordinator({ configurePlayback: async (recording) => { log.push(`playback:${recording}`); } });
  await Promise.all([coordinator.ensurePlayback(), coordinator.ensurePlayback()]);
  const driver = { start: async () => { log.push("start"); }, stop: async () => { log.push("stop"); } };
  const a = coordinator.acquireLive(driver);
  const b = coordinator.acquireLive(driver);
  await Promise.all([a.ready, b.ready]);
  await coordinator.ensurePlayback(true);
  await a.release();
  assert.deepEqual(log, ["playback:false", "start"]);
  await b.release();
  await b.release();
  assert.deepEqual(log, ["playback:false", "start", "stop", "playback:false"]);
});

test("leaving while native audio startup is pending stops it before restoring playback", async () => {
  const log = [];
  const started = deferred();
  const unblock = deferred();
  const coordinator = new AudioSessionCoordinator({ configurePlayback: async () => { log.push("playback"); } });
  const a = coordinator.acquireLive({ start: async () => { log.push("starting"); started.resolve(); await unblock.promise; log.push("started"); }, stop: async () => { log.push("stopped"); } });
  await started.promise;
  const release = a.release();
  unblock.resolve();
  await Promise.all([release, a.ready]);
  assert.deepEqual(log, ["starting", "started", "stopped", "playback"]);
});

test("transient native failures are retryable and recording mode isn't reset by effects", async () => {
  let attempts = 0;
  const log = [];
  const coordinator = new AudioSessionCoordinator({ configurePlayback: async (r) => {
    if (++attempts === 1) throw Error("transient");
    log.push(r);
  } });
  await assert.rejects(coordinator.ensurePlayback());
  await coordinator.ensurePlayback();
  await coordinator.setRecording(true);
  await coordinator.ensurePlayback(true);
  await coordinator.setRecording(false);
  assert.deepEqual(log, [false, true, false]);
});

test("feed geometry clips negative native coordinates and keeps offscreen items inactive", () => {
  assert.equal(measureVisibleRect(0, -70, 100, 100, 100, 200).fraction, 0.3);
  assert.equal(measureVisibleRect(-50, -50, 100, 100, 100, 200).fraction, 0.25);
  assert.equal(measureVisibleRect(0, 200, 100, 100, 100, 200).fraction, 0);
  assert.equal(measureVisibleRect(0, 50, 100, 100, 100, 200).centerGap, 0);
  assert.equal(measureVisibleRect(NaN, 0, 100, 100, 100, 200).fraction, 0);
});

// Inject platform and native player boundaries. No real audio, network, or credentials.
const fakeModules = {
  "react-native": 'export const Platform = { OS: "web" };',
  "expo-audio": 'export class AudioPlayer {} export function createAudioPlayer(src) { return globalThis.__fakePlayer(src); }',
  "@/src/media/AudioSession": 'export const withPlaybackAudio = cb => globalThis.__dispatchPlayback(cb);',
  "@/src/liveMixer": 'export const getMixer = () => ({ effects: 1 });',
  "@/src/liveTiles": 'export const someoneSpeaking = () => false;',
  "@/src/api": 'export const Gift = null; export const imgSrc = path => ({uri:path});',
  "@/src/utils/storage": 'export const storage = { secureGet: async () => null, secureSet: async () => {}, secureRemove: async () => {} };',
  "@/src/utils/upload": 'export const uploadForm = () => { throw Error("not used"); };',
  "expo/fetch": 'export const fetch = () => { throw Error("not used"); };',
};
registerHooks({ resolve(specifier, context, nextResolve) {
  if (Object.hasOwn(fakeModules, specifier)) return { url: "data:text/javascript," + encodeURIComponent(fakeModules[specifier]), shortCircuit: true };
  return nextResolve(specifier, context);
} });
globalThis.require = source => source;

const { playPlayerSafely, pausePlayerSafely } = await import("../src/media/VideoPlayback.ts");
const { playSound, stopSound, stopSounds, playBattleCue, playGiftSound } = await import("../src/giftSound.ts");
const { api, saveToken, clearToken, refreshMediaToken, imgSrc, setUnauthorizedHandler } = await import("../src/api.ts");

test("a late autoplay denial after pause cannot restart a video or mute the next owner", async () => {
  const request = deferred();
  let calls = 0, blocked = 0;
  const video = { play: () => { ++calls; return request.promise; }, pause() {}, setAttribute() {} };
  const player = { mountedVideos: new Set([video]), pause() {} };
  const play = playPlayerSafely(player, { onBlocked: () => ++blocked });
  pausePlayerSafely(player);
  request.reject(Object.assign(Error("gesture required"), {name:"NotAllowedError"}));
  assert.equal(await play, "cancelled");
  assert.equal(calls, 1);
  assert.equal(blocked, 0);
});

test("browser still retries muted when audible autoplay is blocked", async () => {
  let calls = 0, blocked = 0;
  const video = { play: () => (++calls === 1 ? Promise.reject(Object.assign(Error("gesture"), {name:"NotAllowedError"})) : Promise.resolve()), pause() {}, setAttribute() {} };
  assert.equal(await playPlayerSafely({mountedVideos:new Set([video])}, { onBlocked: () => ++blocked }), "blocked");
  assert.equal(video.muted, true);
  assert.equal(calls, 2);
  assert.equal(blocked, 1);
});

const fakePlayers = [];
globalThis.__fakePlayer = src => {
  const p = { src, currentTime: 0, duration: 60, playing: false, seeks: [], removed: false, volume: 1,
    seekTo(t) { this.currentTime = t; this.seeks.push(t); return Promise.resolve(); },
    play() { this.playing = true; }, pause() { this.playing = false; }, remove() { this.removed = true; } };
  fakePlayers.push(p);
  return p;
};
globalThis.__dispatchPlayback = cb => cb();

test("sound clips seek in seconds, stop correctly, and cancel delayed native playback", () => {
  const sound = { sound_id:"clip",title:"Clip",path:"clip.mp3",selection:{start_sec:12.5,end_sec:15} };
  playSound(sound, 5000);
  const p = fakePlayers.at(-1);
  assert.deepEqual(p.seeks,[12.5]);
  assert.equal(p.playing,true);
  stopSound(sound);
  assert.equal(p.playing,false);
  const delayed = [];
  globalThis.__dispatchPlayback = cb => delayed.push(cb);
  let count = fakePlayers.length;
  playSound(sound);
  stopSound(sound);
  delayed.forEach(cb => cb());
  assert.equal(fakePlayers.length,count);
  globalThis.__dispatchPlayback = cb => cb();
  stopSounds();
});

test("sound cache and premium gift stingers remain bounded during bursts; battle cues resolve", () => {
  for (let i=0;i<70;i++) playSound({sound_id:String(i),title:"clip",path:`x${i}.mp3`}, 10000);
  assert.ok(fakePlayers.filter(p=>!p.removed).length <= 48);
  for (let i=0;i<20;i++) playGiftSound({id:"rose",name:"Rose",tier:1,rarity:"epic"});
  assert.ok(fakePlayers.filter(p=>!p.removed).length <= 60);
  for (const cue of ["score","gift","lead","complete"]) playBattleCue(cue);
  assert.ok(fakePlayers.some(p=>String(p.src).endsWith("g_star.wav")));
  stopSounds();
  assert.equal(fakePlayers.filter(p=>p.playing).length,0);
});

test("token refresh shares in-flight work and ignores stale sessions and stale 401s", async () => {
  const originalFetch = globalThis.fetch;
  const oldMedia = deferred(), oldApi = deferred();
  let bRequests = 0, unauthorized = 0;
  globalThis.fetch = async (url, options) => {
    const auth = options.headers.Authorization;
    if (url.endsWith("/auth/media-token")) {
      if (auth === "Bearer old") return oldMedia.promise;
      bRequests++;
      return Response.json({token:"new-media"});
    }
    if (url.endsWith("/old-request")) return oldApi.promise;
    throw Error("Unexpected request");
  };
  try {
    setUnauthorizedHandler(() => unauthorized++);
    const old = saveToken("old");
    await Promise.resolve();
    const stale = api("/old-request");
    const staleAssertion = assert.rejects(stale, {status:401});
    await saveToken("new");
    await Promise.all([refreshMediaToken(), refreshMediaToken(), refreshMediaToken()]);
    assert.equal(bRequests,2);
    oldMedia.resolve(Response.json({token:"old-media"}));
    oldApi.resolve(Response.json({detail:"expired"}, {status:401}));
    await old;
    await staleAssertion;
    assert.equal(unauthorized,0);
    assert.ok(imgSrc("photo").uri.endsWith("token=new-media"));
  } finally { await clearToken(); globalThis.fetch=originalFetch; }
});
