#!/usr/bin/env node
// iOS build fix: the app name "VlBΞ …" turned into an Xcode target called "VlB3Multistream"
// (this Expo version spells Ξ as "3"), while EAS signing looks for "VlBMultistream" (Ξ dropped).
// Make prebuild drop non-ASCII letters too, so both sides agree on the target name.
const fs = require("fs");
const path = require("path");

let file;
try {
  file = path.join(path.dirname(require.resolve("@expo/config-plugins/package.json")), "build/ios/utils/Xcodeproj.js");
} catch {
  process.exit(0);
}
if (!fs.existsSync(file)) process.exit(0);
const src = fs.readFileSync(file, "utf8");
const marker = "/* vlb-ascii-name */";
if (src.includes(marker)) process.exit(0);
const from = "function sanitizedName(name) {";
if (!src.includes(from)) {
  console.warn("[fix-ios-name] sanitizedName not found, skipped");
  process.exit(0);
}
const out = src.replace(from, `${from}\n    ${marker} name = name.normalize('NFKD').replace(/[^\\x00-\\x7F]/g, '');`);
fs.writeFileSync(file, out);
console.log("[fix-ios-name] patched iOS project name sanitizing");
