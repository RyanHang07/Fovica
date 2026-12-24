// node design/icon/shot.mjs round-1   writes round-1.png beside the board
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
const here = path.dirname(fileURLToPath(import.meta.url))
const { chromium } = createRequire(path.join(here, '../../app/package.json'))('playwright-core')
const name = process.argv[2]
const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 1304, height: 900 } })
await page.goto(pathToFileURL(path.join(here, `${name}.html`)).href)
await page.screenshot({ path: path.join(here, `${name}.png`), fullPage: true })
await browser.close()
