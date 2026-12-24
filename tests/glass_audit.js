() => {
  const out = { thick: [], hard: [], clippedText: 0, overflowX: document.documentElement.scrollWidth > window.innerWidth + 2 };
  const vh = window.innerHeight;
  for (const el of document.querySelectorAll('div,button,a,input,textarea')) {
    const r = el.getBoundingClientRect();
    if (r.width < 20 || r.height < 20 || r.bottom < 0 || r.top > vh * 2) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.opacity === '0') continue;
    for (const side of ['Top', 'Bottom', 'Left', 'Right']) {
      const w = parseFloat(cs['border' + side + 'Width']);
      const c = cs['border' + side + 'Color'];
      if (w >= 2 && cs['border' + side + 'Style'] !== 'none') {
        const m = (c.match(/\d+(\.\d+)?/g) || []).map(Number);
        const a = m[3] === undefined ? 1 : m[3];
        const dark = m[0] < 60 && m[1] < 60 && m[2] < 60 && a > 0.5;
        const light = m[0] > 230 && m[1] > 230 && m[2] > 230 && a > 0.5;
        if (dark || light) { out.thick.push((el.dataset.testid || '-') + ':' + side + ':' + w + ':' + c + ':' + Math.round(r.width) + 'x' + Math.round(r.height) + '@' + Math.round(r.top)); break; }
      }
    }
    const bs = cs.boxShadow;
    if (bs && bs !== 'none') {
      const parts = bs.split(/,(?![^(]*\))/);
      for (const p of parts) {
        const nums = (p.replace(/rgba?\([^)]*\)/, '').match(/-?\d+(\.\d+)?px/g) || []).map(parseFloat);
        if (nums.length >= 3 && nums[2] === 0 && (Math.abs(nums[0]) >= 2 || Math.abs(nums[1]) >= 2) && !/inset/.test(p)) { out.hard.push((el.dataset.testid || '-') + ':' + p.trim().slice(0, 50)); break; }
      }
    }
  }
  out.thick = [...new Set(out.thick)].slice(0, 12);
  out.hard = [...new Set(out.hard)].slice(0, 8);
  return out;
}
