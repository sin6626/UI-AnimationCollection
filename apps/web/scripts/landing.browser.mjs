import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const baseURL = process.env.TEST_BASE_URL || 'http://localhost:3000'
const artifacts = resolve(process.env.TEST_ARTIFACTS || '.playwright-cli/landing-fluid')
await mkdir(artifacts, { recursive: true })
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined
})
const results = []

async function instrument(context) {
  await context.addInitScript(() => {
    window.__fluidProbe = { draws: 0, time: null, frozenTime: null, errors: [] }
    const names = new WeakMap()
    const proto = WebGL2RenderingContext.prototype
    const locate = proto.getUniformLocation
    proto.getUniformLocation = function (program, name) {
      const location = locate.call(this, program, name)
      if (location) names.set(location, name)
      return location
    }
    const uniform = proto.uniform1f
    proto.uniform1f = function (location, value) {
      if (names.get(location) === 'uTime') {
        window.__fluidProbe.time = value
        value = window.__fluidProbe.frozenTime ?? value
      }
      return uniform.call(this, location, value)
    }
    for (const method of ['drawArrays', 'drawElements']) {
      const original = proto[method]
      proto[method] = function (...args) {
        window.__fluidProbe.draws++
        return original.apply(this, args)
      }
    }
  })
}

async function pixels(page) {
  const image = await page.locator('.landing-fluid canvas').screenshot()
  return page.evaluate(async (png) => {
    const blob = await (await fetch(`data:image/png;base64,${png}`)).blob()
    const bitmap = await createImageBitmap(blob)
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')
    context.drawImage(bitmap, 0, 0)
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data
    bitmap.close()
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].join(',')
  }, image.toString('base64'))
}

async function open(context, path = '/') {
  const page = await context.newPage()
  page.setDefaultTimeout(20000)
  page.on('pageerror', error => results.push({ error: error.message }))
  await page.goto(`${baseURL}${path}`, { waitUntil: 'domcontentloaded' })
  await page.locator('[data-landing-page]').waitFor()
  await page.waitForFunction(() => document.getElementById('__nuxt')?.__vue_app__?.config.globalProperties.$nuxt?.isHydrating === false)
  return page
}

async function watchHandoff(page) {
  await page.evaluate(() => {
    const targets = []
    const samples = []
    window.__handoff = { targets, samples }
    const animate = Element.prototype.animate
    Element.prototype.animate = function (frames, options) {
      if (options?.duration === 1000 && Array.isArray(frames) && frames[0]?.filter === 'blur(10px)') {
        targets.push({ element: this, landing: !!this.closest('[data-landing-page]') })
      }
      return animate.call(this, frames, options)
    }
    const opacity = (element) => {
      if (!element) return 0
      let value = 1
      for (let current = element; current; current = current.parentElement) {
        const style = getComputedStyle(current)
        if (style.visibility === 'hidden' || style.display === 'none') return 0
        value *= Number(style.opacity)
      }
      return value
    }
    const timer = setInterval(() => {
      const phase = document.querySelector('[data-enter-phase]')?.dataset.enterPhase
      const hasHome = !document.querySelector('[data-landing-page]') && !!document.querySelector('.herodescription')
      if (phase === 'idle' || !hasHome) return
      const title = document.querySelector('h1')
      const list = document.querySelector('main a[href*="/ui/"]')
      const description = document.querySelector('.herodescription')
      samples.push({
        phase, title: opacity(title), list: opacity(list), description: opacity(description),
        fluid: opacity(document.querySelector('.landing-fluid')),
        splitChars: description.querySelectorAll('div').length,
        targetsConnected: targets.every(target => target.element.isConnected)
      })
    }, 40)
    window.__stopHandoff = () => {
      clearInterval(timer)
      Element.prototype.animate = animate
      return { targets: targets.map(target => ({ landing: target.landing, connected: target.element.isConnected })), samples }
    }
  })
}

async function checkHandoff(page, name, buttonName = '进入网站') {
  await watchHandoff(page)
  await page.getByRole('button', { name: buttonName, exact: true }).click()
  await page.waitForURL('**/home')
  await page.locator('.landing-fluid').waitFor({ state: 'detached' })
  const evidence = await page.evaluate(() => window.__stopHandoff())
  await writeFile(`${artifacts}/${name}.json`, JSON.stringify(evidence, null, 2))
  assert.ok(evidence.targets.length > 0, `${name}: 确实执行内容入场`)
  assert.ok(evidence.targets.every(target => !target.landing && target.connected), `${name}: 入场只绑定真实新页面，不能绑定旧首屏`)
  assert.ok(evidence.samples.some(sample => sample.phase === 'entering' && sample.title > 0 && sample.title < 0.98), `${name}: 标题在过渡中逐渐显现`)
  assert.ok(evidence.samples.some(sample => sample.phase === 'entering' && sample.list > 0 && sample.list < 0.98), `${name}: 实际作品列表在过渡中逐渐显现`)
  assert.ok(evidence.samples.some(sample => sample.title > 0.1 && sample.fluid > 0.1), `${name}: 内容显现与流体退场有重叠`)
  assert.ok(evidence.samples.every(sample => sample.splitChars === 0), `${name}: 首屏进入时不重复播放逐字动画`)
  assert.ok(evidence.samples.filter(sample => sample.phase === 'entering').every(sample => sample.targetsConnected), `${name}: 入场期间动画元素保持挂载`)
  assert.equal(await page.locator('[data-enter-phase]').getAttribute('data-enter-phase'), 'idle')
  results.push({ check: name, pass: true })
}

try {
  const first = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const firstPage = await open(first)
  await firstPage.locator('.landing-fluid[data-state="ready"]').waitFor()
  await checkHandoff(firstPage, 'first-entry')
  await firstPage.locator('header a[aria-label="返回首屏"]').click()
  await firstPage.locator('[data-landing-page]').waitFor()
  await firstPage.locator('.landing-fluid[data-state="ready"]').waitFor()
  await checkHandoff(firstPage, 'return-and-reenter')
  await first.close()

  const direct = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const directPage = await direct.newPage()
  await directPage.goto(`${baseURL}/home`, { waitUntil: 'domcontentloaded' })
  await directPage.waitForFunction(() => document.querySelector('.herodescription')?.querySelectorAll('div').length > 1)
  assert.equal(await directPage.locator('.landing-fluid').count(), 0, '直接访问内页不挂载首屏流体')
  assert.ok(await directPage.locator('h1').isVisible(), '直接访问保留页面原入场')
  await direct.close()
  results.push({ check: 'direct-home-keeps-own-animation', pass: true })

  const delayed = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  let delayedLayout = 0
  await delayed.route(url => url.pathname.endsWith('/layouts/default.vue'), async (route) => {
    delayedLayout++
    await new Promise(resolve => setTimeout(resolve, 1600))
    await route.continue().catch(() => {})
  })
  const delayedPage = await open(delayed)
  await checkHandoff(delayedPage, 'first-entry-slow-layout')
  assert.ok(delayedLayout > 0, '确实拦截了首次加载的默认布局')
  await delayed.close()

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await instrument(context)
  let releaseHome
  const homeGate = new Promise(resolve => { releaseHome = resolve })
  let delayedRequests = 0
  await context.route(url => url.pathname.endsWith('/pages/home.vue') && !url.searchParams.has('macro'), async (route) => {
    delayedRequests++
    await homeGate
    await new Promise(resolve => setTimeout(resolve, 1600))
    await route.continue().catch(() => {})
  })
  const page = await open(context)
  await page.locator('.landing-fluid canvas').waitFor()
  await page.waitForFunction(() => window.__fluidProbe.draws > 30)
  const hiddenContent = await page.addStyleTag({ content: '[data-landing-page] { visibility: hidden !important; }' })
  const initial = await pixels(page)
  await page.waitForTimeout(160)
  assert.notEqual(await pixels(page), initial, '鼠标静止时背景也自然流动')
  await page.evaluate(() => { window.__fluidProbe.frozenTime = 2 })
  await page.waitForTimeout(100)
  const beforePointer = await pixels(page)
  await page.mouse.move(180, 220)
  await page.mouse.move(800, 550, { steps: 12 })
  assert.notEqual(await pixels(page), beforePointer, '固定噪声时间后，鼠标仍改变真实画布像素')
  await hiddenContent.evaluate(element => element.remove())
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  const paused = await page.evaluate(() => window.__fluidProbe.draws)
  await page.waitForTimeout(150)
  assert.equal(await page.evaluate(() => window.__fluidProbe.draws), paused, '页面隐藏时停帧')
  await page.evaluate(() => {
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForFunction(previous => window.__fluidProbe.draws > previous, paused)
  await page.screenshot({ path: `${artifacts}/desktop.png` })
  results.push({ check: 'desktop-flow-and-pointer', pass: true })

  const originalCanvas = await page.locator('.landing-fluid canvas').elementHandle()
  await page.evaluate(() => {
    const router = document.getElementById('__nuxt').__vue_app__.config.globalProperties.$router
    const removeGuard = router.beforeEach(() => { removeGuard(); return false })
  })
  releaseHome()
  await page.getByRole('button', { name: '进入网站', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('[data-enter-phase]')?.dataset.enterPhase === 'idle')
  assert.equal(new URL(page.url()).pathname, '/', '导航被取消时保留首屏')
  assert.ok(await page.locator('[data-landing-page] [data-enter-group]').evaluateAll(groups => groups.every(group => {
    const style = getComputedStyle(group)
    return style.opacity === '1' && style.visibility === 'visible'
  })), '取消导航后恢复实际内容组的可见性')
  results.push({ check: 'cancelled-navigation-recovers', pass: true })
  await page.getByRole('button', { name: '进入网站', exact: true }).click({ clickCount: 2 })
  await page.waitForTimeout(400)
  assert.ok(delayedRequests > 0, '慢加载拦截确实命中目标页面模块')
  assert.equal(await page.locator('[data-enter-phase]').getAttribute('data-enter-phase'), 'loading', '目标加载期间停留在等待阶段')
  assert.equal(await page.locator('[data-enter-root]').evaluate(element => getComputedStyle(element).visibility), 'hidden', '目标未就绪时不提前显示内容')
  assert.ok(await originalCanvas.evaluate(element => element.isConnected), '导航等待期间保持同一个 Canvas')
  assert.equal(await page.locator('.visit-door-overlay').count(), 0, '移除双开门')
  await page.waitForURL('**/home')
  await page.waitForFunction(() => [...document.querySelectorAll('[data-enter-group]')].some(group => group.getAnimations().some(animation => animation.playState === 'running')))
  await page.screenshot({ path: `${artifacts}/transition.png` })
  await page.locator('.landing-fluid').waitFor({ state: 'detached' })
  await page.waitForTimeout(100)
  assert.ok(await page.locator('main').isVisible(), '目标页面显示')
  const afterLeave = await page.evaluate(() => window.__fluidProbe.draws)
  await page.waitForTimeout(200)
  assert.equal(await page.evaluate(() => window.__fluidProbe.draws), afterLeave, '离开后停止 WebGL 绘制')
  await page.goBack()
  await page.locator('.landing-fluid[data-state="ready"]').waitFor()
  await page.locator('[data-landing-page]').waitFor()
  await page.waitForFunction(previous => window.__fluidProbe.draws > previous, afterLeave)
  assert.equal(await page.locator('.landing-fluid canvas').count(), 1, '返回后只有一个背景 Canvas')
  results.push({ check: 'route-transition-return-cleanup', delayedRequests, pass: true })

  await page.getByRole('link', { name: '3D音乐', exact: true }).click()
  await page.waitForURL('**/Music')
  await page.waitForFunction(() => document.querySelector('.music-stage')?.getAnimations().some(animation => animation.playState === 'running'))
  assert.ok(await page.locator('.music-stage').evaluate(element => element.getBoundingClientRect().height >= innerHeight - 1), '独立布局入场期间保持全屏高度')
  await page.locator('.landing-fluid').waitFor({ state: 'detached' })
  await page.goBack()
  await page.locator('.landing-fluid[data-state="ready"]').waitFor()
  await page.locator('[data-landing-page]').waitFor()
  results.push({ check: 'standalone-page-transition', pass: true })

  await page.evaluate(() => {
    const canvas = document.querySelector('.landing-fluid canvas')
    canvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()
  })
  await page.locator('.landing-fluid[data-state="fallback"]').waitFor()
  await page.getByRole('button', { name: '进入网站', exact: true }).waitFor()
  const afterLoss = await page.evaluate(() => window.__fluidProbe.draws)
  await page.waitForTimeout(200)
  assert.equal(await page.evaluate(() => window.__fluidProbe.draws), afterLoss, '上下文丢失后停帧')
  await page.getByRole('button', { name: '进入网站', exact: true }).click()
  await page.waitForURL('**/home')
  await page.locator('.landing-fluid').waitFor({ state: 'detached' })
  results.push({ check: 'context-loss-navigation', pass: true })
  await context.close()

  const reduced = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  await instrument(reduced)
  const still = await open(reduced)
  await still.locator('.landing-fluid canvas').waitFor()
  await still.waitForFunction(() => window.__fluidProbe.draws > 0)
  const drawn = await still.evaluate(() => window.__fluidProbe.draws)
  await still.mouse.move(800, 200, { steps: 10 })
  await still.waitForTimeout(250)
  assert.equal(await still.evaluate(() => window.__fluidProbe.draws), drawn, '减少动态效果时鼠标移动也不持续绘制')
  await still.getByRole('button', { name: '进入网站', exact: true }).click()
  await still.waitForURL('**/home')
  await reduced.close()
  results.push({ check: 'reduced-motion-stops-gpu', pass: true })

  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const phone = await open(mobile)
  await phone.locator('.landing-fluid canvas').waitFor()
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '移动端没有横向溢出')
  await phone.screenshot({ path: `${artifacts}/mobile-top.png` })
  await phone.getByRole('button', { name: '进入网站', exact: true }).scrollIntoViewIfNeeded()
  await phone.screenshot({ path: `${artifacts}/mobile.png` })
  await checkHandoff(phone, 'mobile-first-entry')
  await mobile.close()
  results.push({ check: 'mobile-scroll-and-navigation', pass: true })

  const fallback = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await fallback.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      return /webgl/.test(kind) ? null : getContext.call(this, kind, ...args)
    }
  })
  const plain = await open(fallback, '/en')
  await plain.locator('.landing-fluid[data-state="fallback"]').waitFor()
  const enter = plain.getByRole('button', { name: 'Visit', exact: true })
  await enter.waitFor()
  await plain.screenshot({ path: `${artifacts}/fallback-en.png` })
  await checkHandoff(plain, 'english-first-entry-without-webgl', 'Visit')
  await fallback.close()
  results.push({ check: 'no-webgl-english-navigation', pass: true })
  assert.equal(results.filter(result => result.error).length, 0, JSON.stringify(results.filter(result => result.error)))
} finally {
  await browser.close()
  await writeFile(`${artifacts}/checks.json`, JSON.stringify(results, null, 2))
}
console.log(JSON.stringify(results, null, 2))
