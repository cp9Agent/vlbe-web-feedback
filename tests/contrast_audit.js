() => {
  const parse = (c) => { const m = (c.match(/\d+(\.\d+)?/g) || []).map(Number); return { r: m[0], g: m[1], b: m[2], a: m[3] === undefined ? 1 : m[3] }; };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const bad = [];
  const vh = window.innerHeight;
  for (const el of document.querySelectorAll('div[dir], span, div')) {
    if (!el.childNodes.length || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 5 || r.bottom < 0 || r.top > vh) continue;
    const cs = getComputedStyle(el);
    const fg = parse(cs.color);
    if (fg.a < 0.3) continue;
    let p = el, bg = null, img = false;
    while (p && p !== document.documentElement) {
      const s = getComputedStyle(p);
      if (s.backgroundImage && s.backgroundImage !== 'none') { img = true; break; }
      const b = parse(s.backgroundColor);
      if (b.a >= 0.6) { bg = b; break; }
      p = p.parentElement;
    }
    if (img || !bg) continue;
    const L1 = lum(fg), L2 = lum(bg);
    const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    if (ratio < 3) bad.push(el.textContent.trim().slice(0, 24) + ' | ' + cs.color + ' on ' + `rgb(${bg.r},${bg.g},${bg.b})` + ' = ' + ratio.toFixed(2));
  }
  return [...new Set(bad)].slice(0, 12);
}
