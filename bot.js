const mineflayer = require('mineflayer')
const express = require('express')

const SECRET = process.env.SECRET || 'change-me'
const HOST = process.env.MC_HOST || 'rizzmines.minehut.gg'
const PORT_MC = parseInt(process.env.MC_PORT || '25565')
const EMAIL = process.env.MC_EMAIL || 'luckypukys1@gmail.com'

let bot = null
let wanted = true
let lastMsaCode = 'none yet'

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
  bot.once('spawn', () => console.log('Joined server'))
  bot.on('kicked', r => console.log('Kicked:', JSON.stringify(r)))
  bot.on('error', e => console.log('Error:', e.message))
  bot.on('end', () => {
    bot = null
    if (wanted) setTimeout(start, 15000)
  })
}

function stop() {
  wanted = false
  if (bot) bot.quit()
}

const app = express()
const auth = (req, res, fn) => req.query.key === SECRET ? fn() : res.sendStatus(403)

app.get('/', (req, res) => res.send('ok'))
app.get('/status', (req, res) => res.send(bot ? 'online' : 'offline'))
app.get('/login', (req, res) => auth(req, res, () => res.send(lastMsaCode)))
app.get('/on',  (req, res) => auth(req, res, () => { start(); res.send('starting') }))
app.get('/off', (req, res) => auth(req, res, () => { stop();  res.send('stopped')  }))

app.listen(process.env.PORT || 3000, () => console.log('Control panel up'))
start()
