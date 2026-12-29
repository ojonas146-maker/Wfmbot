// src/commands/price.js — !p, !set, !perfil, !relic, !alerta, !alertas, !delalerta
const { register } = require('./router')
const { getAveragePrice, getProfile, getSetPrice, getRelic } = require('../services/wfm/client')
const { createAlert, listAlerts, deleteAlert } = require('../services/wfm/priceAlerts')
const profileSnipe = require('../services/wfm/profileSnipe')

register(/^!p\s+(.+)/i, async ({ sock, from, match }) => {
  await sock.sendMessage(from, { text: '🔍 Buscando *' + match[1].trim() + '*...' })
  await sock.sendMessage(from, { text: await getAveragePrice(match[1].trim()) })
})

register(/^!set\s+(.+)/i, async ({ sock, from, match }) => {
  await sock.sendMessage(from, { text: '🧩 Buscando set *' + match[1].trim() + '*...' })
  await sock.sendMessage(from, { text: await getSetPrice(match[1].trim()) })
})

register(/^!perfil\s+(.+)/i, async ({ sock, from, match }) => {
  await sock.sendMessage(from, { text: '👤 Buscando perfil de *' + match[1].trim() + '*...' })
  await sock.sendMessage(from, { text: await getProfile(match[1].trim()) })
})

register(/^!relic\s+(.+)/i, async ({ sock, from, match }) => {
  await sock.sendMessage(from, { text: '📦 Buscando relíquia *' + match[1].trim() + '*...' })
  await sock.sendMessage(from, { text: await getRelic(match[1].trim()) })
})

register(/^!alerta\s+(.+)/i, async ({ sock, from, match }) => {
  await sock.sendMessage(from, { text: await createAlert(from, match[1].trim()) })
})

register(/^!alertas$/i, async ({ sock, from }) => {
  await sock.sendMessage(from, { text: listAlerts(from) })
})

register(/^!delalerta\s+(.+)/i, async ({ sock, from, match }) => {
  const arg = match[1].trim()
  let out = deleteAlert(from, arg)
  if (/^\d+$/.test(arg) && /n[ãa]o encontrado/i.test(out)) {
    out += '\n💡 É um *sniper de riven*? Use *!delalertariven ' + arg + '*'
  }
  await sock.sendMessage(from, { text: out })
})

register(/^!snipeperfil\s+(.+)/i, async ({ sock, from, match }) => {
  await sock.sendMessage(from, { text: await profileSnipe.createSnipe(from, match[1].trim()) })
})
register(/^!snipesperfil$/i, async ({ sock, from }) => {
  await sock.sendMessage(from, { text: profileSnipe.listSnipes(from) })
})
register(/^!delsnipeperfil\s+(.+)/i, async ({ sock, from, match }) => {
  await sock.sendMessage(from, { text: profileSnipe.deleteSnipe(from, match[1].trim()) })
})
register(/^!vendedores\s+(.+)/i, async ({ sock, from, match }) => {
  await sock.sendMessage(from, { text: '🔍 Buscando vendedores de *' + match[1].trim() + '*...' })
  await sock.sendMessage(from, { text: await profileSnipe.listSellers(match[1].trim()) })
})
