const mineflayer = require('mineflayer')
const express = require('express')

const SECRET = process.env.SECRET || 'change-me'
const HOST = process.env.MC_HOST || 'your.server.address'
const PORT_MC = parseInt(process.env.MC_PORT || '25565')
const EMAIL = process.env.MC_EMAIL || 'you@example.com'

let bot = null
let online = false
let wanted = true
let lastMsaCode = 'none yet'
let assets = null
let nbtLib = null
try { nbtLib = require('prismarine-nbt') } catch (e) {}
let itemIconOverrides = null
try { itemIconOverrides = require('./item-icon-overrides.json') } catch (e) { console.log('No item-icon-overrides.json found, using default icons only') }

function loadAssets(version) {
  try { assets = require('minecraft-assets')(version) }
  catch (e) { console.log('No icons available:', e.message); assets = null }
}

function start() {
  if (bot) return
  wanted = true
  bot = mineflayer.createBot({
    host: HOST, port: PORT_MC, username: EMAIL, auth: 'microsoft',
    profilesFolder: './auth-cache',
    onMsaCode: (data) => {
      lastMsaCode = `Go to ${data.verification_uri} and enter code ${data.user_code}`
      console.log(lastMsaCode)
    }
  })
  bot.once('spawn', () => { online = true; loadAssets(bot.version); console.log('Joined server') })
  bot.on('kicked', r => console.log('Kicked:', JSON.stringify(r)))
  bot.on('error', e => console.log('Error:', e.message))
  bot.on('end', () => { online = false; bot = null; if (wanted) setTimeout(start, 15000) })
}

function stop() { wanted = false; if (bot) bot.quit() }

const esc = s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))

function textOf(j) {
  if (j == null) return ''
  if (typeof j === 'string') return j
  if (Array.isArray(j)) return j.map(textOf).join('')
  let t = ''
  const isObf = j.obfuscated === true || j.obfuscated === 1
  if (j.text !== undefined && !isObf) t += textOf(j.text)
  if (j.extra) t += textOf(j.extra)
  return t
}
function plain(v) {
  if (v == null) return ''
  if (typeof v === 'object') return textOf(v)
  const s = String(v)
  try { return textOf(JSON.parse(s)) } catch (e) { return s }
}
function simple(n) {
  try { return nbtLib && n && n.type ? nbtLib.simplify(n) : n } catch (e) { return n }
}
function getComponent(it, type) {
  try {
    if (!it || !Array.isArray(it.components)) return undefined
    const c = it.components.find(x => x.type === type || x.type === 'minecraft:' + type)
    return c ? simple(c.data) : undefined
  } catch (e) { return undefined }
}
function nbtOf(it) { try { return it && it.nbt ? simple(it.nbt) : null } catch (e) { return null } }

function nameOf(it) {
  if (!it) return ''
  let n = ''
  try { n = plain(it.customName) } catch (e) {}
  if (!n) { const c = getComponent(it, 'custom_name'); if (c) n = plain(c) }
  if (!n) { const nb = nbtOf(it); if (nb && nb.display && nb.display.Name) n = plain(nb.display.Name) }
  if (!n) { const c = getComponent(it, 'item_name'); if (c) n = plain(c) }
  return n || it.displayName || it.name
}

function skinUrlOf(it) {
  try {
    let props = null
    const nb = nbtOf(it)
    if (nb && nb.SkullOwner && nb.SkullOwner.Properties) props = nb.SkullOwner.Properties.textures
    if (!props) {
      const p = getComponent(it, 'profile')
      if (p && p.properties) props = p.properties
      else if (p && p.Properties) props = p.Properties
    }
    if (!props || !props.length) return null
    const val = props[0].Value || props[0].value
    const json = JSON.parse(Buffer.from(val, 'base64').toString('utf8'))
    return json.textures && json.textures.SKIN && json.textures.SKIN.url
  } catch (e) { return null }
}

const MATERIALS = ['Quartz','Iron','Netherite','Redstone','Copper','Gold','Emerald','Diamond','Lapis','Amethyst','Resin']
const MAT_COLORS = ['#e3d4c4','#cfd3d4','#4d4349','#a01d0f','#c0644a','#deb12d','#11a036','#6ceae0','#21497b','#9a5cc6','#eb6b1c']
const PATTERNS = ['Sentry','Dune','Coast','Wild','Ward','Eye','Vex','Tide','Snout','Rib','Spire','Wayfinder','Shaper','Silence','Raiser','Host','Flow','Bolt']

function trimOf(it) {
  try {
    const t = getComponent(it, 'trim')
    if (!t) return null
    let m = t.material && (t.material.materialId !== undefined ? t.material.materialId : t.material)
    let p = t.pattern && (t.pattern.patternId !== undefined ? t.pattern.patternId : t.pattern)
    let mi = typeof m === 'number' ? m : MATERIALS.findIndex(x => String(m).toLowerCase().includes(x.toLowerCase()))
    let pi = typeof p === 'number' ? p : PATTERNS.findIndex(x => String(p).toLowerCase().includes(x.toLowerCase()))
    const mn = MATERIALS[mi] || ('Material ' + m)
    const pn = PATTERNS[pi] || ('Pattern ' + p)
    return { text: mn + ' / ' + pn, color: MAT_COLORS[mi] || '#888' }
  } catch (e) { return null }
}

function dyeOf(it) {
  try {
    const d = getComponent(it, 'dyed_color')
    if (d === undefined || d === null) return null
    const c = typeof d === 'number' ? d : (d && d.rgb !== undefined ? d.rgb : null)
    if (c === null) return null
    return '#' + (c & 0xFFFFFF).toString(16).padStart(6, '0')
  } catch (e) { return null }
}

function isShulker(it) {
  return !!(it && /(^|_)shulker_box$/.test(it.name))
}

function containerEntries(it) {
  const c = getComponent(it, 'container')
  if (Array.isArray(c)) return c
  try {
    const nb = nbtOf(it)
    const items = nb && nb.BlockEntityTag && Array.isArray(nb.BlockEntityTag.Items) ? nb.BlockEntityTag.Items : null
    if (items) return items
  } catch (e) {}
  return null
}

function normalizeNestedItem(raw) {
  try {
    const itemObj = raw.item || raw.Item || raw
    if (!itemObj) return null
    let name = itemObj.name
    if (!name && itemObj.id !== undefined) {
      try {
        if (typeof itemObj.id === 'number' && bot && bot.registry && bot.registry.items[itemObj.id]) {
          name = bot.registry.items[itemObj.id].name
        } else if (typeof itemObj.id === 'string') {
          name = itemObj.id.split(':').pop()
        }
      } catch (e) {}
    }
    const count = itemObj.count !== undefined ? itemObj.count : (itemObj.Count !== undefined ? itemObj.Count : 1)
    let components = Array.isArray(itemObj.components) ? itemObj.components : []
    if (!Array.isArray(itemObj.components) && itemObj.components && typeof itemObj.components === 'object') {
      components = Object.entries(itemObj.components).map(([type, data]) => ({ type, data }))
    }
    const nestedNbt = itemObj.nbt || itemObj.tag || itemObj.Tag || null
    return {
      name: name || 'unknown',
      displayName: name || 'unknown',
      count,
      components,
      nbt: nestedNbt,
      customName: itemObj.customName
    }
  } catch (e) { return null }
}

function customModelDataValue(it) {
  try {
    const cmd = getComponent(it, 'custom_model_data')
    if (cmd && Array.isArray(cmd.floats) && cmd.floats.length) return cmd.floats[0]
  } catch (e) {}
  return 0
}

function overrideIconFor(it) {
  if (!itemIconOverrides || !it) return null
  const table = itemIconOverrides[it.name]
  if (!table) return null
  const val = customModelDataValue(it)
  let best = null
  if (Array.isArray(table.entries)) {
    for (const e of table.entries) {
      if (val >= e.threshold && (!best || e.threshold > best.threshold)) best = e
    }
  }
  if (best) return best.icon
  if (table.fallback) return table.fallback
  return null
}

function iconHtml(it) {
  if (!it) return '<div class="noimg">?</div>'
  const override = overrideIconFor(it)
  if (override) return `<img src="${override}" alt="">`
  if (it.name === 'player_head') {
    const url = skinUrlOf(it)
    if (url) {
      const u = esc(url.replace(/^http:/, 'https:'))
      return `<div class="head" style="background-image:url('${u}')"></div>` +
             `<div class="head hat" style="background-image:url('${u}')"></div>`
    }
    return '<div class="noimg">?</div>'
  }
  try {
    const t = assets && assets.textureContent && assets.textureContent[it.name]
    if (t && t.texture) return `<img src="${t.texture}" alt="">`
  } catch (e) {}
  return '<div class="noimg">?</div>'
}

function cell(it, actionLink, actionLabel, peekLink, peekLabel) {
  if (!it) return '<div class="slot empty"></div>'
  const nm = nameOf(it)
  const tr = trimOf(it)
  const dye = dyeOf(it)
  const inner = `<div class="ic">${iconHtml(it)}</div>` +
         (it.count > 1 ? `<span class="n">${it.count}</span>` : '') +
         (dye ? `<span class="dye" style="background:${dye}"></span>` : '') +
         `<span class="l">${esc(nm)}</span>` +
         (tr ? `<span class="t"><i style="background:${tr.color}"></i>${esc(tr.text)}</span>` : '')
  const mini = []
  if (actionLink) mini.push(`<a class="mini" href="${actionLink}">${actionLabel || 'Take'}</a>`)
  if (peekLink) mini.push(`<a class="mini" href="${peekLink}">${peekLabel || 'Peek'}</a>`)
  const minibar = mini.length ? `<div class="links">${mini.join('')}</div>` : ''
  return `<div class="slot" title="${esc(nm)}">${inner}${minibar}</div>`
}

function section(title, slots, cols) {
  const s = bot.inventory.slots
  return `<h3>${title}</h3><div class="grid" style="grid-template-columns:repeat(${cols},72px)">` +
         slots.map(i => {
           const it = s[i]
           const peek = it && isShulker(it) ? `/shulkerbox?loc=inv:${i}&key=${esc(SECRET)}` : null
           return cell(it, null, null, peek, 'Open')
         }).join('') + '</div>'
}
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i)

const PAGE_STYLE = `<style>
body{font-family:sans-serif;background:#111;color:#eee;padding:16px}
h3{margin:18px 0 8px;color:#aaa;font-size:14px}
a{color:#7ab8ff}
.grid{display:grid;gap:6px}
.slot{position:relative;width:72px;min-height:92px;background:#222;border:1px solid #444;border-radius:6px;padding:6px 2px;text-align:center;overflow:hidden}
.slot.empty{background:#181818;border-color:#2a2a2a;height:92px}
.ic{position:relative;width:40px;height:40px;margin:0 auto}
.ic img{width:40px;height:40px;image-rendering:pixelated}
.head{position:absolute;left:0;top:0;width:40px;height:40px;image-rendering:pixelated;background-size:320px 320px;background-position:-40px -40px}
.head.hat{background-position:-200px -40px}
.noimg{width:40px;height:40px;line-height:40px;color:#888}
.n{position:absolute;right:4px;top:3px;font-weight:bold;font-size:13px;text-shadow:0 0 3px #000}
.dye{position:absolute;left:4px;top:4px;width:10px;height:10px;border-radius:50%;border:1px solid #fff}
.l{display:block;font-size:9px;color:#aaa;margin-top:4px;line-height:1.15;word-break:break-word;max-height:31px;overflow:hidden}
.t{display:block;font-size:9px;color:#ccc;margin-top:3px;line-height:1.1}
.t i{display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:3px;border:1px solid #000}
.links{display:flex;gap:3px;justify-content:center;margin-top:4px;flex-wrap:wrap}
.mini{font-size:9px;background:#333;border-radius:3px;padding:1px 5px;color:#9cf;text-decoration:none}
.vgrid{display:grid;grid-template-columns:repeat(10,56px);gap:4px}
.vcell{display:block;width:56px;height:40px;background:#222;border:1px solid #444;border-radius:4px;text-align:center;line-height:40px;color:#ccc;text-decoration:none;font-size:12px}
.vcell.has{background:#243}
.vcell.err{background:#422}
.btn{display:inline-block;background:#2a2a2a;border:1px solid #555;border-radius:5px;padding:6px 12px;margin:6px 6px 6px 0;color:#eee;text-decoration:none}
</style>`

// ---- vault support ----
function sleep(ms) { return new Promise(r => setTimeout(r, ms)) }
let vaultQueue = Promise.resolve()
function queueVaultOp(fn) {
  const run = vaultQueue.then(fn, fn)
  vaultQueue = run.catch(() => {})
  return run
}
let vaultResults = {}
let scanProgress = { current: 0, total: 0, running: false }

function openVaultWindow(n) {
  return new Promise((resolve, reject) => {
    if (!bot || !online) return reject(new Error('Bot is offline'))
    let done = false
    const onOpen = (window) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(window)
    }
    bot.once('windowOpen', onOpen)
    const timer = setTimeout(() => {
      if (done) return
      done = true
      bot.removeListener('windowOpen', onOpen)
      reject(new Error('Timed out opening vault ' + n))
    }, 8000)
    bot.chat('/pv ' + n)
  })
}
async function closeVaultWindow(window) {
  try { bot.closeWindow(window) } catch (e) {}
  await sleep(400)
}
function readVaultItems(window) {
  const containerSize = window.slots.length - 36
  const items = []
  for (let i = 0; i < containerSize; i++) {
    const it = window.slots[i]
    if (it) items.push({ slot: i, item: it })
  }
  return items
}
function playerInvWindowSlot(window, invIndex) {
  const containerSize = window.slots.length - 36
  if (invIndex >= 9 && invIndex <= 35) return containerSize + (invIndex - 9)
  if (invIndex >= 36 && invIndex <= 44) return containerSize + 27 + (invIndex - 36)
  return null
}
async function scanVault(n) {
  return queueVaultOp(async () => {
    const win = await openVaultWindow(n)
    const items = readVaultItems(win)
    await closeVaultWindow(win)
    vaultResults[n] = { items, scannedAt: Date.now() }
    return vaultResults[n]
  })
}
async function scanAllVaults() {
  if (scanProgress.running) return
  scanProgress = { current: 0, total: 50, running: true }
  for (let n = 1; n <= 50; n++) {
    try { await scanVault(n) } catch (e) { vaultResults[n] = { error: e.message } }
    scanProgress.current = n
    await sleep(500)
  }
  scanProgress.running = false
}
async function takeFromVault(n, slot) {
  return queueVaultOp(async () => {
    const win = await openVaultWindow(n)
    try { await bot.clickWindow(slot, 0, 1) } catch (e) {}
    await sleep(400)
    vaultResults[n] = { items: readVaultItems(win), scannedAt: Date.now() }
    await closeVaultWindow(win)
  })
}
async function putIntoVault(n, invIndex) {
  return queueVaultOp(async () => {
    const win = await openVaultWindow(n)
    const wslot = playerInvWindowSlot(win, invIndex)
    if (wslot != null) {
      try { await bot.clickWindow(wslot, 0, 1) } catch (e) {}
      await sleep(400)
    }
    vaultResults[n] = { items: readVaultItems(win), scannedAt: Date.now() }
    await closeVaultWindow(win)
  })
}

function openByClick(slot, button) {
  return new Promise((resolve, reject) => {
    if (!bot || !online) return reject(new Error('Bot is offline'))
    let done = false
    const onOpen = (window) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(window)
    }
    bot.once('windowOpen', onOpen)
    const timer = setTimeout(() => {
      if (done) return
      done = true
      bot.removeListener('windowOpen', onOpen)
      reject(new Error('Nothing opened (right-click may work differently for this item here)'))
    }, 5000)
    try {
      const p = bot.clickWindow(slot, button, 0)
      if (p && typeof p.catch === 'function') p.catch(() => {})
    } catch (e) {}
  })
}

async function peekShulkerFromInventory(invIndex) {
  return queueVaultOp(async () => {
    const win = await openByClick(invIndex, 1)
    const items = readVaultItems(win)
    await closeVaultWindow(win)
    return items
  })
}

const app = express()
const auth = (req, res, fn) => req.query.key === SECRET ? fn() : res.sendStatus(403)

app.get('/', (req, res) => res.send('ok'))
app.get('/status', (req, res) => res.send(online ? 'online' : 'offline'))
app.get('/login', (req, res) => auth(req, res, () => res.send(lastMsaCode)))
app.get('/on',  (req, res) => auth(req, res, () => { start(); res.send('starting') }))
app.get('/off', (req, res) => auth(req, res, () => { stop();  res.send('stopped')  }))

app.get('/inventory', (req, res) => auth(req, res, () => {
  let body
  if (!online || !bot || !bot.inventory) {
    body = '<p>Bot is offline, so no inventory to show.</p>'
  } else {
    body = section('Armor (head to feet)', [5, 6, 7, 8], 4) +
           section('Offhand', [45], 1) +
           section('Inventory', range(9, 35), 9) +
           section('Hotbar', range(36, 44), 9)
  }
  res.send(`<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="10"><title>Inventory</title>${PAGE_STYLE}</head>
<body><h2>Inventory (${online ? 'online' : 'offline'})</h2>
<p><a class="btn" href="/vaults?key=${esc(SECRET)}">View vaults</a></p>
${body}</body></html>`)
}))

app.get('/vaults', (req, res) => auth(req, res, () => {
  const rows = range(1, 50).map(n => {
    const r = vaultResults[n]
    let cls = '', label = n
    if (r && r.error) { cls = 'err'; label = n + ' !' }
    else if (r) { cls = r.items.length ? 'has' : ''; label = n + (r.items.length ? ' (' + r.items.length + ')' : '') }
    return `<a class="vcell ${cls}" href="/vault?n=${n}&key=${esc(SECRET)}">${label}</a>`
  }).join('')
  res.send(`<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="5"><title>Vaults</title>${PAGE_STYLE}</head>
<body><h2>Vaults (${online ? 'online' : 'offline'})</h2>
<p><a class="btn" href="/vaults/scanall?key=${esc(SECRET)}">Scan all vaults</a>
<a class="btn" href="/inventory?key=${esc(SECRET)}">Back to inventory</a></p>
${scanProgress.running ? `<p>Scanning... ${scanProgress.current}/${scanProgress.total}</p>` : ''}
<div class="vgrid">${rows}</div>
<p style="color:#888;font-size:12px">Green = has items, red ! = error opening, click a number to view and manage it.</p>
</body></html>`)
}))

app.get('/vaults/scanall', (req, res) => auth(req, res, () => {
  if (!online) return res.send('Bot is offline.')
  scanAllVaults()
  res.redirect('/vaults?key=' + encodeURIComponent(SECRET))
}))

app.get('/vault', (req, res) => auth(req, res, async () => {
  const n = parseInt(req.query.n || '1')
  if (!online || !bot) return res.send('Bot is offline.')
  try {
    if (!vaultResults[n] || req.query.rescan) await scanVault(n)
  } catch (e) {
    return res.send('Could not open vault ' + n + ': ' + esc(e.message) +
      `<p><a href="/vaults?key=${esc(SECRET)}">Back</a></p>`)
  }
  const r = vaultResults[n] || { items: [] }
  const vaultCells = range(0, 53).map(slot => {
    const found = r.items.find(x => x.slot === slot)
    if (!found) return cell(null)
    const peek = isShulker(found.item) ? `/shulker?loc=vault:${n}:${slot}&key=${esc(SECRET)}` : null
    return cell(found.item, `/vault/take?n=${n}&slot=${slot}&key=${esc(SECRET)}`, 'Take', peek)
  }).join('')
  const invCells = [...range(9, 35), ...range(36, 44)].map(idx => {
    const it = bot.inventory.slots[idx]
    if (!it) return cell(null)
    const peek = isShulker(it) ? `/shulkerbox?loc=inv:${idx}&key=${esc(SECRET)}` : null
    return cell(it, `/vault/put?n=${n}&slot=${idx}&key=${esc(SECRET)}`, 'Put', peek, 'Open')
  }).join('')
  res.send(`<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Vault ${n}</title>${PAGE_STYLE}</head>
<body><h2>Vault ${n}</h2>
<p><a class="btn" href="/vault?n=${n}&rescan=1&key=${esc(SECRET)}">Rescan this vault</a>
<a class="btn" href="/vaults?key=${esc(SECRET)}">All vaults</a></p>
<h3>Vault contents (tap to take)</h3>
<div class="grid" style="grid-template-columns:repeat(9,72px)">${vaultCells}</div>
<h3>Your inventory (tap to put into vault ${n})</h3>
<div class="grid" style="grid-template-columns:repeat(9,72px)">${invCells}</div>
</body></html>`)
}))

app.get('/vault/take', (req, res) => auth(req, res, async () => {
  const n = parseInt(req.query.n), slot = parseInt(req.query.slot)
  try { await takeFromVault(n, slot) } catch (e) { return res.send('Error: ' + esc(e.message)) }
  res.redirect(`/vault?n=${n}&key=${encodeURIComponent(SECRET)}`)
}))

app.get('/vault/put', (req, res) => auth(req, res, async () => {
  const n = parseInt(req.query.n), slot = parseInt(req.query.slot)
  try { await putIntoVault(n, slot) } catch (e) { return res.send('Error: ' + esc(e.message)) }
  res.redirect(`/vault?n=${n}&key=${encodeURIComponent(SECRET)}`)
}))

app.get('/shulker', (req, res) => auth(req, res, async () => {
  if (!online || !bot) return res.send('Bot is offline. <a href="javascript:history.back()">Back</a>')
  const loc = req.query.loc || ''
  let it = null
  if (loc.startsWith('inv:')) {
    it = bot.inventory.slots[parseInt(loc.slice(4))]
  } else if (loc.startsWith('vault:')) {
    const parts = loc.split(':')
    const r = vaultResults[parseInt(parts[1])]
    const found = r && r.items && r.items.find(x => x.slot === parseInt(parts[2]))
    it = found && found.item
  }
  if (!it) return res.send('Item not found, it may have moved. <a href="javascript:history.back()">Back</a>')

  let liveItems = null, liveError = null
  if (loc.startsWith('inv:')) {
    try { liveItems = await peekShulkerFromInventory(parseInt(loc.slice(4))) }
    catch (e) { liveError = e.message }
  }

  let body
  if (liveItems) {
    const cells = liveItems.map(x => cell(x.item)).join('')
    body = cells ? `<div class="grid" style="grid-template-columns:repeat(9,72px)">${cells}</div>` : '<p>Empty.</p>'
  } else if (loc.startsWith('vault:')) {
    body = '<p>Shulker boxes inside a vault can\'t be opened directly, since the right-click trick only works on items in your own inventory. Take it out into your inventory first (use Take above), then open it from there.</p>'
  } else {
    const entries = containerEntries(it)
    if (!entries) {
      body = '<p>Could not open it live' + (liveError ? (': ' + esc(liveError)) : '') + ', and no readable data was found on the item either.</p>' +
        '<pre style="white-space:pre-wrap;background:#1a1a1a;padding:8px;border-radius:6px;font-size:11px;max-height:400px;overflow:auto">' +
        esc(JSON.stringify({ components: it.components || [], nbt: nbtOf(it) }, null, 1).slice(0, 4000)) + '</pre>'
    } else if (!entries.length) {
      body = '<p>Empty.</p>'
    } else {
      const cells = entries.map(raw => {
        const n = normalizeNestedItem(raw)
        return n ? cell(n) : cell(null)
      }).join('')
      body = `<div class="grid" style="grid-template-columns:repeat(9,72px)">${cells}</div>`
    }
  }
  res.send(`<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Shulker contents</title>${PAGE_STYLE}</head>
<body><h2>Shulker contents (${esc(nameOf(it))})</h2>
<p><a class="btn" href="javascript:history.back()">Back</a></p>
${body}</body></html>`)
}))

app.get('/shulkerbox', (req, res) => auth(req, res, async () => {
  const loc = req.query.loc || ''
  if (!loc.startsWith('inv:')) return res.send('This only works for a shulker in your main inventory. <a href="javascript:history.back()">Back</a>')
  if (!online || !bot) return res.send('Bot is offline.')
  const invIndex = parseInt(loc.slice(4))
  const boxItem = bot.inventory.slots[invIndex]
  if (!boxItem || !isShulker(boxItem)) return res.send('That slot no longer has a shulker box in it. <a href="/inventory?key=' + esc(SECRET) + '">Back to inventory</a>')
  let win
  try {
    win = await queueVaultOp(() => openByClick(invIndex, 1))
  } catch (e) {
    return res.send('Could not open it: ' + esc(e.message) + ' <a href="javascript:history.back()">Back</a>')
  }
  const items = readVaultItems(win)
  const containerSize = win.slots.length - 36
  await closeVaultWindow(win)
  const boxCells = range(0, containerSize - 1).map(slot => {
    const found = items.find(x => x.slot === slot)
    if (!found) return cell(null)
    return cell(found.item, `/shulkerbox/take?loc=${encodeURIComponent(loc)}&slot=${slot}&key=${esc(SECRET)}`, 'Take')
  }).join('')
  const invCells = [...range(9, 35), ...range(36, 44)].map(idx => {
    const iit = bot.inventory.slots[idx]
    if (!iit) return cell(null)
    if (idx === invIndex) return cell(iit)
    return cell(iit, `/shulkerbox/put?loc=${encodeURIComponent(loc)}&target=${idx}&key=${esc(SECRET)}`, 'Put')
  }).join('')
  res.send(`<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(nameOf(boxItem))}</title>${PAGE_STYLE}</head>
<body><h2>${esc(nameOf(boxItem))}</h2>
<p><a class="btn" href="/inventory?key=${esc(SECRET)}">Back to inventory</a></p>
<h3>Shulker contents (tap to take)</h3>
<div class="grid" style="grid-template-columns:repeat(9,72px)">${boxCells}</div>
<h3>Your inventory (tap to put inside)</h3>
<div class="grid" style="grid-template-columns:repeat(9,72px)">${invCells}</div>
</body></html>`)
}))

app.get('/shulkerbox/take', (req, res) => auth(req, res, async () => {
  const loc = req.query.loc || ''
  const slot = parseInt(req.query.slot)
  if (!loc.startsWith('inv:')) return res.send('Invalid location.')
  const invIndex = parseInt(loc.slice(4))
  try {
    await queueVaultOp(async () => {
      const win = await openByClick(invIndex, 1)
      try { await bot.clickWindow(slot, 0, 1) } catch (e) {}
      await sleep(400)
      await closeVaultWindow(win)
    })
  } catch (e) { return res.send('Error: ' + esc(e.message)) }
  res.redirect(`/shulkerbox?loc=${encodeURIComponent(loc)}&key=${encodeURIComponent(SECRET)}`)
}))

app.get('/shulkerbox/put', (req, res) => auth(req, res, async () => {
  const loc = req.query.loc || ''
  const target = parseInt(req.query.target)
  if (!loc.startsWith('inv:')) return res.send('Invalid location.')
  const invIndex = parseInt(loc.slice(4))
  try {
    await queueVaultOp(async () => {
      const win = await openByClick(invIndex, 1)
      const wslot = playerInvWindowSlot(win, target)
      if (wslot != null) {
        try { await bot.clickWindow(wslot, 0, 1) } catch (e) {}
        await sleep(400)
      }
      await closeVaultWindow(win)
    })
  } catch (e) { return res.send('Error: ' + esc(e.message)) }
  res.redirect(`/shulkerbox?loc=${encodeURIComponent(loc)}&key=${encodeURIComponent(SECRET)}`)
}))

app.listen(process.env.PORT || 3000, () => console.log('Control panel up'))
start()
