// Snipe de perfil: avisa quando vendedor offline entra online/ingame.
// !snipeperfil <nick> [item] | !vendedores <item> | !snipesperfil | !delsnipeperfil <id|all>
const fs = require('fs')
const path = require('path')
const { DATA_ROOT } = require('../../config/env')
const { wfmGet } = require('./http')
const { headers, resolveItem, explainItemNotFound, getItemInfo } = require('./client')
const { toSlug } = require('../../utils/text')
const FILE = path.join(DATA_ROOT, 'profile_snipes.json')
function load() { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) } catch (e) { return { nextId: 1, snipes: [] } } }
function save(d) { fs.mkdirSync(DATA_ROOT, { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(d, null, 2)) }
function ago(iso) {
  if (!iso) return 'desconhecido'
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000)
  if (m < 1) return 'agora'
  if (m < 60) return 'há ' + m + ' min'
  if (m < 1440) return 'há ' + Math.floor(m / 60) + ' h'
  return 'há ' + Math.floor(m / 1440) + ' dias'
}
async function fetchUser(slug) {
  const res = await wfmGet('https://api.warframe.market/v2/user/' + slug, { headers, timeout: 10000 })
  return res.data && res.data.data
}
async function createSnipe(userJid, raw) {
  const parts = raw.trim().split(/\s+/)
  const nick = parts[0]
  const itemName = parts.slice(1).join(' ') || null
  if (!nick) return 'Uso: !snipeperfil <nick> [item]'
  let user
  try { user = await fetchUser(toSlug(nick)) } catch (e) { return '❌ Perfil não encontrado: ' + nick }
  if (!user) return '❌ Perfil não encontrado: ' + nick
  const d = load()
  const s = { id: d.nextId++, userJid, nick: user.ingameName, slug: user.slug, item: itemName, lastStatus: user.status, createdAt: Date.now() }
  d.snipes.push(s); save(d)
  return '🎯 Snipe #' + s.id + ' criado: *' + s.nick + '*' + (itemName ? ' (' + itemName + ')' : '') +
    '\nStatus agora: ' + user.status + ' · visto ' + ago(user.lastSeen) +
    '\nAviso quando entrar online/ingame. Checagem a cada 1 min.'
}
function listSnipes(userJid) {
  const mine = load().snipes.filter(s => s.userJid === userJid)
  if (!mine.length) return 'Nenhum snipe de perfil.'
  return mine.map(s => '#' + s.id + ' ' + s.nick + (s.item ? ' — ' + s.item : '') + ' (' + s.lastStatus + ')').join('\n')
}
function deleteSnipe(userJid, arg) {
  const d = load(); const before = d.snipes.length
  d.snipes = arg === 'all' ? d.snipes.filter(s => s.userJid !== userJid)
    : d.snipes.filter(s => !(s.userJid === userJid && s.id === Number(arg)))
  save(d)
  return before > d.snipes.length ? '🗑️ Removido.' : 'Não encontrado.'
}
async function checkProfileSnipes(sock) {
  const d = load()
  if (!d.snipes.length) return
  let changed = false
  for (const s of d.snipes) {
    try {
      const user = await fetchUser(s.slug)
      if (!user) continue
      const was = s.lastStatus
      if (user.status !== was) {
        s.lastStatus = user.status; changed = true
        if (was === 'offline' && (user.status === 'online' || user.status === 'ingame')) {
          await sock.sendMessage(s.userJid, { text: '🟢 *' + s.nick + '* entrou ' + user.status + '!' +
            (s.item ? '\nItem: ' + s.item : '') +
            '\nhttps://warframe.market/profile/' + s.slug })
        }
      }
    } catch (e) { /* cooldown/404: tenta no próximo ciclo */ }
  }
  if (changed) save(d)
}
async function listSellers(itemName) {
  let resolved = null
  if (!/\b(set|blueprint)\b/i.test(itemName)) {
    const setItem = await getItemInfo(toSlug(itemName) + '_set')
    if (setItem) resolved = { item: setItem, slug: toSlug(itemName) + '_set' }
  }
  if (!resolved) resolved = await resolveItem(itemName)
  if (!resolved) return await explainItemNotFound(itemName)
  const res = await wfmGet('https://api.warframe.market/v2/orders/item/' + resolved.slug, { headers, timeout: 15000 })
  const sells = ((res.data && res.data.data) || []).filter(o => o.type === 'sell').sort((a,b)=>a.platinum-b.platinum)
  if (!sells.length) return 'Sem ordens de venda para ' + itemName + '.'
  const lines = ['🛒 *' + itemName + '* — vendedores']
  for (const o of sells.slice(0, 15)) {
    const u = o.user || {}
    lines.push((u.status === 'offline' ? '⚫' : u.status === 'ingame' ? '🟡' : '🟢') + ' ' +
      (u.ingameName || u.slug || '?') + ' — ' + o.platinum + 'p' + (o.rank !== undefined && o.rank !== null ? ' · rank ' + o.rank : '') + ' · ' + u.status +
      (u.status === 'offline' ? ' · visto ' + ago(u.lastSeen) : ''))
  }
  lines.push('\nPra vigiar um offline: !snipeperfil <nick> ' + itemName)
  return lines.join('\n')
}
module.exports = { createSnipe, listSnipes, deleteSnipe, checkProfileSnipes, listSellers }
