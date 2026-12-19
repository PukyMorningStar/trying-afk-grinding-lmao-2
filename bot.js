cat > bot.js << 'EOF'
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

function loadAssets(version) {
  try {
    assets = require('minecraft-assets')(version)
  } catch (e) {
    console.log('No icons for version', version, '- showing names only')
    assets = null
  }
}

function start() {
  if (bot) return
  wanted = true
  bot = mineflayer.createBot({
    host: HOST,
    port: PORT_MC,
    username: EMAIL,
    auth: 'microsoft',
    profilesFolder: './auth-cache',
    onMsaCode: (data) => {
      lastMsaCode = `Go to ${data.verification_uri} and enter code ${data.user_code}`
      console.log(lastMsaCode)
    }
  })
  bot.once('spawn', () => {
    online = true
    loadAssets(bot.version)
    console.log('Joined server')
  })
  bot.on('kicked', r => console.log('Kicked:', JSON.stringify(r)))
  bot.on('error', e => console.log('Error:', e.message))
  bot.on('end', () => {
    online = false
    bot = null
    if (wanted) setTimeout(start, 15000)
  })
}

function stop() {
  wanted = false
  if (bot) bot.quit()
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))

function icon(name) {
  try {
    const t = assets && assets.textureContent && assets.textureContent[name]
    return t && t.texture ? t.texture : null
  } catch (e) { return null }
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
    const totals = {}
    for (const it of bot.inventory.items()) {
      const key = it.name
      if (!totals[key]) totals[key] = { label: it.displayName || it.name, count: 0 }
      totals[key].count += it.count
    }
    const cells = Object.entries(totals)
      .sort((a, b) => b[1].count - a[1].count)
      .map(([name, v]) => {
        const src = icon(name)
        const img = src
          ? `<img src="${src}" alt="">`
          : '<div class="noimg">?</div>'
        return `<div class="slot" title="${esc(v.label)}">${img}<span class="n">${v.count}</span><span class="l">${esc(v.label)}</span></div>`
      })
      .join('')
    body = cells ? `<div class="grid">${cells}</div>` : '<p>Inventory is empty.</p>'
  }
  res.send(`<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="10"><title>Inventory</title>
<style>
body{font-family:sans-serif;background:#111;color:#eee;padding:16px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(84px,1fr));gap:8px;max-width:700px}
.slot{position:relative;background:#222;border:1px solid #444;border-radius:6px;padding:8px 4px 6px;text-align:center}
.slot img{width:40px;height:40px;image-rendering:pixelated}
.noimg{width:40px;height:40px;line-height:40px;margin:0 auto;color:#888}
.n{position:absolute;right:6px;top:4px;font-weight:bold;font-size:13px}
.l{display:block;font-size:11px;color:#aaa;margin-top:4px;word-break:break-word}
</style></head>
<body><h2>Inventory (${online ? 'online' : 'offline'})</h2>${body}</body></html>`)
}))

app.listen(process.env.PORT || 3000, () => console.log('Control panel up'))
start()
EOF
