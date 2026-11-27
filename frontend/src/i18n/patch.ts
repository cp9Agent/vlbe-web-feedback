// Routes every <Text> and TextInput placeholder through the app-language translator, so the whole UI
// switches language without wrapping each string by hand. Must be imported before anything renders.
import React from "react";
import { Text, TextInput, TextProps } from "react-native";

import { tr, useI18nVersion } from "@/src/i18n";

const RAW = Symbol.for("vlbe.i18n.raw");
const origCreate = React.createElement;

function translateChildren(children: any): any {
  if (typeof children === "string") return tr(children);
  if (Array.isArray(children)) {
    if (children.length && children.every((c) => typeof c === "string" || typeof c === "number")) {
      const joined = children.join("");
      const out = tr(joined);
      return out === joined ? children : out;
    }
    return children.map((c) => (typeof c === "string" ? tr(c) : c));
  }
  return children;
}

function TrText(props: any) {
  useI18nVersion();
  return origCreate(Text as any, { ...props, [RAW]: true, children: translateChildren(props.children) });
}

function TrInput(props: any) {
  useI18nVersion();
  return origCreate(TextInput as any, { ...props, [RAW]: true, placeholder: typeof props.placeholder === "string" ? tr(props.placeholder) : props.placeholder });
}

function swap(type: any, props: any): [any, any] {
  if (type !== Text && type !== TextInput) return [type, props];
  if (props && (props[RAW] || props.__ut)) {
    const { [RAW]: _r, __ut: _u, ...rest } = props;
    return [type, rest];
  }
  if (type === TextInput) return props?.placeholder ? [TrInput, props] : [type, props];
  return [TrText, props];
}

function wrapJsx(orig: any) {
  return function (type: any, props: any, ...rest: any[]) {
    const [t, p] = swap(type, props);
    return orig(t, p, ...rest);
  };
}

let done = false;
export function installI18n() {
  if (done) return;
  done = true;
  (React as any).createElement = function (type: any, config: any, ...children: any[]) {
    const [t, c] = swap(type, config);
    return origCreate(t, c, ...children);
  };
  // the real CommonJS exports objects (not an interop copy), so every module's JSX calls go through us
  const mods = [require("react/jsx-runtime"), require("react/jsx-dev-runtime")]; // eslint-disable-line @typescript-eslint/no-require-imports
  for (const mod of mods) {
    for (const k of ["jsx", "jsxs", "jsxDEV"]) {
      if (typeof mod[k] === "function") {
        try { mod[k] = wrapJsx(mod[k]); } catch { /* frozen module namespace */ }
      }
    }
  }
}
installI18n();

// People's own words (names, posts, chats): never auto-translated.
export function UT(props: TextProps) {
  return origCreate(Text as any, { ...props, [RAW]: true });
}
