// node design/icon/build.mjs <empty folder>
// Draws the final icon (R4-09) and writes app/public/favicon.svg. PNG files for
// icon.ico go to the folder. Sizes up to 32 px use a sturdier drawing of the same
// mark, because the triangle closes up otherwise.
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
const here = path.dirname(fileURLToPath(import.meta.url)), out = path.resolve(process.argv[2])
const read = (f) => readFileSync(path.join(here, f), 'utf8')
const { mark, W, P, B } = new Function(`${read('board.js')}\n${read('sweep.js')}\nreturn { mark, W, P, B }`)()
const graph = (answer, u, v, w, curve) => mark({ ...(curve && { curve }), dot: answer, dots: [u, v], links: [[answer, u], [answer, v], [u, v]].map(([from, to]) => ({ from, to, w: [w, w] })) })
const large = graph([3, 0, 14], [18, -36, 7], [40, -13, 7], 4.5)
const small = graph([2, 2, 12.5], [17, -39, 7.5], [47, -11, 7.5], 5.5, { a: [-108, -258], r: [36, 31], w: [13, 24] })
const svg = (f, scale, size = '') => `<svg xmlns="http://www.w3.org/2000/svg" ${size}viewBox="0 0 100 100"><rect width="100" height="100" rx="20" fill="${B}"/><g transform="translate(${(50 - 50 * scale).toFixed(2)} ${(50 - 50 * scale).toFixed(2)}) scale(${scale})">${f().replaceAll('var(--w)', W).replaceAll('var(--p)', P)}</g></svg>`
writeFileSync(path.join(here, '../../app/public/favicon.svg'), svg(large, 0.74) + '\n')
const { chromium } = createRequire(path.join(here, '../../app/package.json'))('playwright-core')
const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage()
for (const s of [16, 20, 24, 32, 40, 48, 64, 128, 256]) {
  await page.setViewportSize({ width: s, height: s })
  await page.setContent(`<body style="margin:0;background:none">${s <= 32 ? svg(small, 0.86, `width="${s}" height="${s}" style="display:block" `) : svg(large, 0.74, `width="${s}" height="${s}" style="display:block" `)}`)
  await page.screenshot({ path: path.join(out, `${s}.png`), omitBackground: true })
}
await browser.close()
