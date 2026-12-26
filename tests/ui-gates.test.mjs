// The gates measured in a real page: headless Chrome or Edge driven over its debugging port,
// no dependency. Skipped when no such browser is on the machine, because the gates only mean
// something rendered. node --test tests/ui-gates.test.mjs (from code/)
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const gates = fs.readFileSync(path.join(here, '..', 'skills', 'atlas-ui', 'ui', 'gates.js'), 'utf8')
const browser = [process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].find((p) => p && fs.existsSync(p))
const skip = !browser || typeof WebSocket !== 'function' ? 'no Chrome or Edge to render the page' : false
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// One page at 1280 by 800, the gates run on it, the result as gates.js returns it.
async function measure(html, opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-ui-gates-'))
  const file = path.join(dir, 'page.html')
  fs.writeFileSync(file, `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title></head><body>${html}</body></html>`)
  const port = 9400 + Math.floor(Math.random() * 400)
  const proc = spawn(browser, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(dir, 'profile')}`, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' })
  try {
    let target
    for (let i = 0; i < 75 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page') } catch {} }
    const ws = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((r) => ws.addEventListener('open', r))
    let id = 0; const wait = new Map()
    ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id && wait.has(d.id)) { wait.get(d.id)(d); wait.delete(d.id) } })
    const send = (method, params = {}) => new Promise((r) => { const i = ++id; wait.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    await send('Page.navigate', { url: pathToFileURL(file).href })
    await sleep(800)
    const r = await send('Runtime.evaluate', { expression: `(${gates})(${JSON.stringify({ stepWait: 50, wait: 100, ...opts })})`, awaitPromise: true, returnByValue: true })
    ws.close()
    return r.result.result.value
  } finally { proc.kill() }
}
const gate = (res, id) => res.gates.find((g) => g.id === id)

const dark = `<style>html { background: #000 } body { margin: 0; font: 18px/1.6 system-ui, sans-serif; color: #e8e8e8 }
  main > section { padding: 96px 48px; min-height: 240px } h1 { font-size: 64px; margin: 0 } p { max-width: 60ch }
  .glass { background: rgba(255,255,255,.1); backdrop-filter: blur(12px); padding: 24px; max-width: 640px }</style>`

test('translucent grounds are composited over what is behind them', { skip }, async () => {
  const res = await measure(`${dark}<main>
    <section style="background: rgba(255,255,255,.06)"><h1>One</h1></section>
    <section style="background: rgba(255,255,255,.12)"><h1 style="font-size:40px">Two</h1></section>
    <section><div class="glass"><p style="color:#b4b4b4">Light grey words on glass over the black ground of the page.</p></div></section>
  </main>`, { kind: 'persuade' })
  assert.equal(gate(res, 'same-ground-run').status, 'PASS')
  assert.equal(gate(res, 'same-ground-run').value, 1)
  assert.equal(gate(res, 'contrast').status, 'PASS')
  assert.ok(!res.notMeasured.some((n) => /backdrop filter/.test(n)), 'glass that only blurs is measured')
})

test('a faint text on a pale veil still fails, glass or not', { skip }, async () => {
  const res = await measure(`${dark}<main><section style="background: rgba(255,255,255,.45)">
    <p style="color:#9a9a9a">Grey words on a pale veil that adds up to a light grey ground.</p>
    <div class="glass"><p style="color:#707070">Dim words on frosted glass over that same pale veil.</p></div>
  </section></main>`)
  const c = gate(res, 'contrast')
  assert.equal(c.status, 'FAIL')
  assert.equal(c.examples.length, 2)
})

const cards = `<style>body { margin: 0; font: 18px/1.6 system-ui, sans-serif; color: #1c1d21; background: #fff }
  main { padding: 48px } .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 24px }
  .card { position: relative; border: 1px solid #ccc; padding: 24px } .card h2 { font-size: 24px; margin: 0 }
  .card h2 a::after { content: ""; position: absolute; inset: 0 } .cover { position: absolute; inset: 0 }</style>`

test('a card that is one stretched link does not cover its own text', { skip }, async () => {
  const res = await measure(`${cards}<main><h1>Notes</h1><div class="grid">
    <article class="card"><h2><a href="#a">Closing the month</a></h2><p>How the ledger is checked on the last day.</p></article>
    <article class="card"><h2 id="t2">Two people, one book</h2><p>What happens when two people edit one entry.</p><a class="cover" href="#b" aria-labelledby="t2"></a></article>
  </div></main>`)
  assert.equal(gate(res, 'covered-text').status, 'PASS')
})

test('a control under a stretched link, and a link spilling onto another card, are covered', { skip }, async () => {
  const res = await measure(`${cards}<main><h1>Notes</h1><div class="grid">
    <article class="card"><h2><a href="#a">Closing the month</a></h2><p>Checked, with <a href="#m">the full list</a> for that day.</p></article>
    <div style="position:relative"><article class="card" style="position:static"><h2>Receipts by job</h2><p>Each photo is filed under its job.</p></article><a class="cover" style="width:210%" href="#x">Sponsored</a></div>
  </div></main>`)
  const c = gate(res, 'covered-text')
  assert.equal(c.status, 'FAIL')
  assert.ok(c.examples.some((e) => /the full list/.test(e)), 'the inner link cannot be reached')
  assert.ok(c.examples.some((e) => /Receipts by job/.test(e)), 'the spilling link covers its neighbour')
})
