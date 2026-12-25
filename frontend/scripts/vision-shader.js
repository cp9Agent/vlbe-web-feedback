// Copies the shared VlBΞ Vision GPU shader into the Android module's assets (run after editing src/vision/shader.ts).
const fs = require("fs");
const path = require("path");
const src = fs.readFileSync(path.join(__dirname, "../src/vision/shader.ts"), "utf8");
const frag = src.split("export const VISION_FRAG = `")[1].split("`;")[0];
const out = path.join(__dirname, "../modules/vlbe-vision/android/src/main/assets/vlbe_vision.frag");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, frag.trim() + "\n");
console.log("wrote", out);
