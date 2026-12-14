const { chromium } = require('playwright')

async function main() {
  const browser = await chromium.launch({ channel: 'msedge', headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await page.goto('http://localhost:4173/?audit=1')
  await page.waitForFunction(() => {
    const scene = window.__fieldScene
    return scene && scene.nodes.size >= 120
  }, null, { timeout: 30000 })
  await page.waitForTimeout(1500)
  const info = await page.evaluate(() => {
    const scene = window.__fieldScene
    const node = scene.order[0]
    const t = node.thumb
    const tex = t.texture
    const source = tex && tex.source
    const res = source && source.resource
    return {
      zoom: scene.zoom,
      thumbReady: node.thumbReady,
      thumbUrl: node.thumbUrl,
      thumb: {
        visible: t.visible,
        alpha: t.alpha,
        width: t.width,
        height: t.height,
        x: t.x,
        y: t.y,
        zIndex: t.zIndex,
        renderable: t.renderable,
        parent: t.parent && t.parent.constructor && t.parent.constructor.name,
        texture: tex && {
          width: tex.width,
          height: tex.height,
          valid: tex.valid,
          label: tex.label,
          sourceWidth: source && source.width,
          sourceHeight: source && source.height,
          resourceType: res && res.constructor && res.constructor.name,
          resourceWidth: res && res.width,
          resourceHeight: res && res.height,
          resourceTag: res && res.tagName,
          firstPixel: (() => {
            try {
              const c = document.createElement('canvas')
              c.width = 4
              c.height = 4
              const ctx = c.getContext('2d')
              ctx.drawImage(res, 0, 0, 4, 4)
              return [...ctx.getImageData(0, 0, 4, 4).data]
            } catch (error) {
              return String(error)
            }
          })(),
        },
      },
      dot: { visible: node.dot.visible, alpha: node.dot.alpha, tint: node.dot.tint, x: node.dot.x, y: node.dot.y },
      counts: { order: scene.order.length, thumbs: scene.visibleThumbs },
    }
  })
  console.log(JSON.stringify(info, null, 2))
  await page.screenshot({ path: 'debug-home.png' })
  await browser.close()
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
