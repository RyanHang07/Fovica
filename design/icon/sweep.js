// The curve from round 3 plus links between dots, for round 4 and later.
// Coordinates are around (0,0): angles in degrees, 0 right, -90 up. The whole mark
// is centered and scaled into one box afterwards.
const band = ({ a, r, inner, w: q }) => {
  const N = 96, out = [], back = [], caps = []
  for (let i = 0; i <= N; i++) { const t = i / N, g = rad(a[0] + (a[1] - a[0]) * t), h = (q[0] + (q[1] - q[0]) * t) / 2
    const m = inner ? inner + h : r[0] + (r[1] - r[0]) * t, u = Math.cos(g), v = Math.sin(g)
    out.push([u * (m + h), v * (m + h)]); back.unshift([u * (m - h), v * (m - h)])
    if (i === 0 || i === N) caps.push([u * m, v * m, h]) }
  return { pts: [...out, ...back], caps } }
// links: { from, to, w: [width at from, width at to], purple, gap }. `gap` leaves
// space between the answer and the link.
const mark = ({ curve = { a: [-95, -258], r: [36, 31], w: [13, 25] }, dots = [], dot: d = [3, 0, 14], links = [], purpleDots }) => () => {
  const b = band(curve), round = [...b.caps, ...dots, d]
  const xs = [...b.pts.map((p) => p[0]), ...round.flatMap(([x, , q]) => [x - q, x + q])], ys = [...b.pts.map((p) => p[1]), ...round.flatMap(([, y, q]) => [y - q, y + q])]
  const [l, R, t, B2] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)], k = 88 / Math.max(R - l, B2 - t)
  const X = (x) => (50 + (x - (l + R) / 2) * k).toFixed(2), Y = (y) => (50 + (y - (t + B2) / 2) * k).toFixed(2)
  const C = ([x, y, q], f) => c(X(x), Y(y), (q * k).toFixed(2), f), poly = (p, f = '') => `<path d="M${p.map(([x, y]) => X(x) + ' ' + Y(y)).join('L')}Z" ${f}/>`
  const link = ({ from, to, w: q = [3.5, 3.5], purple, gap }) => {
    const L = Math.hypot(to[0] - from[0], to[1] - from[1]), u = (to[0] - from[0]) / L, v = (to[1] - from[1]) / L, s = gap ? from[2] + gap : 0
    const [x, y] = [from[0] + u * s, from[1] + v * s], [h, g] = q.map((z) => z / 2)
    return poly([[x - v * h, y + u * h], [to[0] - v * g, to[1] + u * g], [to[0] + v * g, to[1] - u * g], [x + v * h, y - u * h]], purple ? 'fill="var(--p)"' : 'fill="var(--w)"') }
  return links.map(link).join('') + w(poly(b.pts) + b.caps.map((q) => C(q)).join('')) + dots.map((q) => C(q, `fill="var(--${purpleDots ? 'p' : 'w'})"`)).join('') + C(d, 'fill="var(--p)"') }
