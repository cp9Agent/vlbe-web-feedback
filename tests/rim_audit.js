() => {
  const out = [];
  const vh = window.innerHeight;
  for (const el of document.querySelectorAll('div,button')) {
    const r = el.getBoundingClientRect();
    if (r.width < 30 || r.height < 24 || r.bottom < 0 || r.top > vh * 2) continue;
    const cs = getComputedStyle(el);
    if (parseFloat(cs.borderLeftWidth) < 1 || parseFloat(cs.borderTopWidth) < 1) continue;
    const t = cs.borderTopColor, l = cs.borderLeftColor;
    if (t === l) continue;
    const m = (l.match(/\d+(\.\d+)?/g) || []).map(Number);
    const a = m[3] === undefined ? 1 : m[3];
    if (a < 0.8) continue; // glass edges are translucent; only flag opaque side colors
    out.push((el.dataset.testid || '-') + ' top=' + t + ' left=' + l + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) + '@' + Math.round(r.top));
  }
  return [...new Set(out)].slice(0, 10);
}
