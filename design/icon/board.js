// Shared by round 2 and later: drawing helpers and the board itself.
// A mark is a function that returns SVG in a 100 x 100 box.
const W = '#f2f1f4', P = '#7c5cff', B = '#101014'
let n = 0
const cut = (s, h) => { const i = 'm' + n++; return `<mask id="${i}" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100"><rect width="100" height="100" fill="#fff"/><g fill="#000">${h}</g></mask><g fill="var(--w)" mask="url(#${i})">${s}</g>` }
const c = (x, y, r, f = '') => `<circle cx="${x}" cy="${y}" r="${r}" ${f}/>`
const w = (s) => `<g fill="var(--w)">${s}</g>`
const dot = (x, y, r) => c(x, y, r, 'fill="var(--p)"')
const slit = (d, width) => `<path d="${d}" fill="none" stroke="#000" stroke-width="${width}"/>`
const rad = (deg) => deg * Math.PI / 180
// Band around (x,y) whose radius and width change along the way, with round ends
const taper = (x, y, r0, r1, a0, a1, w0, w1) => {
  const N = 72, out = [], back = []
  for (let i = 0; i <= N; i++) { const t = i / N, a = rad(a0 + (a1 - a0) * t), r = r0 + (r1 - r0) * t, h = (w0 + (w1 - w0) * t) / 2
    out.push([x + Math.cos(a) * (r + h), y + Math.sin(a) * (r + h)]); back.unshift([x + Math.cos(a) * (r - h), y + Math.sin(a) * (r - h)]) }
  const end = (a, r, q) => c(x + Math.cos(rad(a)) * r, y + Math.sin(rad(a)) * r, q / 2)
  return `<path d="M${[...out, ...back].map((p) => p.map((v) => v.toFixed(2)).join(' ')).join('L')}Z"/>` + end(a0, r0, w0) + end(a1, r1, w1)
}
// Dots along a spiral around (x,y)
const beads = (x, y, r0, r1, a0, a1, q0, q1, count) => Array.from({ length: count }, (_, i) => { const t = i / (count - 1), a = rad(a0 + (a1 - a0) * t), r = r0 + (r1 - r0) * t; return c((x + Math.cos(a) * r).toFixed(2), (y + Math.sin(a) * r).toFixed(2), (q0 + (q1 - q0) * t).toFixed(2)) }).join('')
const icon = (f, s) => `<svg width="${s}" height="${s}" viewBox="0 0 100 100" style="--w:${W};--p:${P}"><rect width="100" height="100" rx="20" fill="${B}"/><g transform="translate(13 13) scale(.74)">${f()}</g></svg>`
const bare = (f, s, col) => `<svg width="${s}" height="${s}" viewBox="0 0 100 100" style="--w:${col};--p:${col}">${f()}</svg>`
function board({ round, note, groups }) {
  document.title = `Fovica icon, round ${round}`
  const style = document.createElement('style')
  style.textContent = `:root{color-scheme:dark}body{margin:0;padding:32px;background:#070708;color:#f2f1f4;font:13px/1.45 "Noto Sans","Segoe UI",sans-serif}main{max-width:1240px;margin:auto}h1{font:600 24px/1.2 Sora,"Segoe UI",sans-serif;margin:0 0 6px}h2{font:600 15px/1.3 Sora,"Segoe UI",sans-serif;margin:36px 0 2px}p{margin:0;color:#a6a4ae;max-width:68ch}.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:28px 24px;margin-top:16px}.id{font:600 13px Sora,"Segoe UI",sans-serif;margin:10px 0 2px}.sizes{display:flex;align-items:center;gap:14px;margin-top:12px;height:66px}.bar{display:flex;align-items:center;gap:16px;padding:10px 16px;margin-top:10px}.d{background:#1c1c1f}.l{background:#e9e9ec;color:#101014}.bar span{display:grid;justify-items:center;gap:5px;font-size:11px;min-width:38px}svg{display:block;flex:none}`
  document.head.append(style)
  const all = groups.flatMap((g) => g.marks)
  const row = (q) => all.map(([i, , f]) => `<span>${q(f)}${i}</span>`).join('')
  document.body.innerHTML = `<main><h1>Fovica icon, round ${round}</h1><p>${note}</p>` + groups.map((g) => `<h2>${g.title}</h2><p>${g.text}</p><div class="grid">${g.marks.map(([i, name, f]) => `<div>${icon(f, 160)}<div class="id">R${round}-${i}</div><p>${name}</p><div class="sizes">${[64, 36, 24, 18].map((s) => icon(f, s)).join('')}</div></div>`).join('')}</div>`).join('') +
    `<h2>In the taskbar, 24 px</h2><div class="bar d">${row((f) => icon(f, 24))}</div><div class="bar l">${row((f) => icon(f, 24))}</div><h2>One color, 48 px</h2><div class="bar l">${row((f) => bare(f, 48, B))}</div></main>`
}
