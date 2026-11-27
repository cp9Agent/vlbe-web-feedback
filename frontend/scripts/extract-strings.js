// Collects the app's own English UI text (JSX text, labels, toasts, templates) into src/i18n/strings.json.
// Only these strings are ever AI-translated, so people's names, posts and chats stay as written.
// Run after changing UI text:  node scripts/extract-strings.js
const fs = require("fs");
const path = require("path");
const ts = require("typescript");

const ROOT = path.join(__dirname, "..");
const DIRS = ["app", "src"];
const ATTRS = new Set(["title", "label", "placeholder", "accessibilityLabel", "subtitle", "text", "message", "hint", "description", "empty", "sub", "cta", "header"]);
const SKIP_ATTRS = new Set(["testID", "name", "icon", "source", "keyboardType", "autoCapitalize", "returnKeyType", "contentFit", "behavior", "animationType",
  "pointerEvents", "variant", "presentation", "animation", "resizeMode", "textContentType", "autoComplete", "nativeID", "href", "sf", "mode", "style", "color"]);
const out = new Set();

const letters = (s) => (s.replace(/\{\d+\}/g, "").match(/[A-Za-z]/g) || []).length;
const looksCode = (s) => /^[a-z0-9_\-./:#@?=&%]+$/.test(s) || /^(https?:|\/|#[0-9A-Fa-f]{3,8}$)/.test(s) || /[{}<>]|=>|\bfunction\b/.test(s.replace(/\{\d+\}/g, ""))
  || /^[A-Z_0-9]+$/.test(s) && s.length > 1 && s.includes("_");
function add(s) {
  s = s.replace(/\s+/g, " ").trim();
  if (!s || s.length > 300 || letters(s) < 2 || looksCode(s)) return;
  const lit = s.replace(/\{\d+\}/g, " ").trim();
  if (s.includes("{") && (/^[a-z0-9_\-?&=.#%:/$ ]*$/.test(lit) || /\d+px|deg$|^Bearer|^data:/.test(lit))) return;
  out.add(s);
}
function template(node) {
  let s = node.head.text, i = 0;
  for (const sp of node.templateSpans) s += `{${i++}}` + sp.literal.text;
  return s;
}
function jsxChildrenTemplate(el) {
  const kids = el.children.filter((c) => !(ts.isJsxText(c) && !c.text.trim()));
  if (kids.length < 2 || !kids.some((c) => ts.isJsxText(c)) || !kids.every((c) => ts.isJsxText(c) || ts.isJsxExpression(c))) return;
  let s = "", i = 0;
  for (const c of el.children) {
    if (ts.isJsxText(c)) s += c.text.replace(/\s*\n\s*/g, " ");
    else if (c.expression) s += `{${i++}}`;
  }
  s = s.replace(/\s+/g, " ").trim();
  if (letters(s) >= 3) add(s);
}
function visit(node, file) {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
  if (ts.isJsxAttribute(node)) {
    const n = node.name.getText(file);
    if (SKIP_ATTRS.has(n) || (!ATTRS.has(n) && !/Text|Label|Title|Placeholder/.test(n))) {
      if (node.initializer && ts.isJsxExpression(node.initializer)) ts.forEachChild(node.initializer, (c) => visit(c, file));
      return;
    }
    if (node.initializer && ts.isStringLiteral(node.initializer)) return add(node.initializer.text);
  }
  if (ts.isJsxText(node)) add(node.text);
  else if (ts.isJsxElement(node)) jsxChildrenTemplate(node);
  else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    const p = node.parent;
    const inCall = p && ts.isCallExpression(p) && /^(api|require|router\.\w+|storage\.\w+|StyleSheet\.\w+|fetch|new_id|getItem|setItem|useQuery)$/.test(p.expression.getText(file));
    const isKey = p && (ts.isPropertyAssignment(p) && p.name === node);
    const typeLit = p && ts.isLiteralTypeNode(p);
    const cmp = p && ts.isBinaryExpression(p) && /^(===|!==|==|!=)$/.test(p.operatorToken.getText(file));
    const caseL = p && ts.isCaseClause(p);
    const prop = p && ts.isPropertyAssignment(p) && /^(testID|icon|name|id|key|kind|type|sf|color|anim|fontFamily|route|path|queryKey)$/.test(p.name.getText(file));
    if (!inCall && !isKey && !typeLit && !cmp && !caseL && !prop && !ts.isElementAccessExpression(p)) {
      const s = node.text;
      if (/\s/.test(s.trim()) || /^[A-Z][a-z]/.test(s) || /[.!?…]$/.test(s)) add(s);
    }
  } else if (ts.isTemplateExpression(node)) {
    const p = node.parent;
    const inCall = p && ts.isCallExpression(p) && /^(api|router\.\w+|fetch|uploadForm)$/.test(p.expression.getText(file));
    const s = template(node);
    if (!inCall && !s.startsWith("/") && !s.startsWith("{0}/") && letters(s) >= 3) add(s);
  }
  ts.forEachChild(node, (c) => visit(c, file));
}
function walk(dir) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) walk(p);
    else if (/\.(tsx?|jsx?)$/.test(f) && !f.endsWith(".d.ts")) {
      const src = ts.createSourceFile(p, fs.readFileSync(p, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      visit(src, src);
    }
  }
}
DIRS.forEach((d) => walk(path.join(ROOT, d)));
fs.mkdirSync(path.join(ROOT, "src/i18n"), { recursive: true });
const list = [...out].sort();
fs.writeFileSync(path.join(ROOT, "src/i18n/strings.json"), JSON.stringify(list));
console.log(`${list.length} strings`);
