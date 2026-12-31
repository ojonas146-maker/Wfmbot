// src/services/worldstate/descendia.js
const axios = require('axios')
const fs = require('fs')
const { PLUNDER_ALERTS_FILE } = require('../../config/env')
const { DESCENDIA_TYPES, DESCENDIA_CHALLENGES } = require('../../config/constants')
const { formatBR, formatBRDate } = require('../../utils/time')

function parseWFDate(obj) {
  try {
    if (!obj) return null
    if (typeof obj === 'number') return obj
    if (obj.$date && obj.$date.$numberLong) return Number(obj.$date.$numberLong)
    if (obj.$numberLong) return Number(obj.$numberLong)
    return null
  } catch (e) {
    return null
  }
}

function findDescents(obj, depth) {
  if (depth > 8 || !obj || typeof obj !== 'object') return null
  if (Array.isArray(obj.Descents)) return obj.Descents
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const f = findDescents(item, depth + 1)
      if (f) return f
    }
  } else {
    for (const k of Object.keys(obj)) {
      if (k === 'Descents' && Array.isArray(obj[k])) return obj[k]
      const f = findDescents(obj[k], depth + 1)
      if (f) return f
    }
  }
  return null
}

async function fetchOfficialWorldState() {
  const urls = ['https://api.warframe.com/cdn/worldState.php', 'https://content.warframe.com/dynamic/worldState.php']
  let lastErr = null
  for (const url of urls) {
    try {
      const res = await axios.get(url, {
        timeout: 25000,
        headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json,text/plain,*/*' },
        transformResponse: [(data) => {
          if (typeof data === 'object') return data
          try { return JSON.parse(data) } catch (e) { return data }
        }]
      })
      if (res.data && typeof res.data === 'object') return res.data
    } catch (e) {
      lastErr = e
    }
  }
  throw lastErr || new Error('WorldState indisponível')
}

function getDescendiaFromWS(worldState) {
  const descents = findDescents(worldState, 0)
  if (!Array.isArray(descents) || !descents.length) return null
  return { atual: descents[0], proximas: descents.slice(1, 5), all: descents.slice(0, 5) }
}

function descendiaToken(raw) {
  let s = String(raw == null ? '' : raw).trim()
  if (!s) return ''
  if (s.indexOf('/') !== -1) {
    const parts = s.split('/').filter(Boolean)
    s = parts[parts.length - 1] || s
  }
  s = s.replace(/^DT_/, '')
  return s
}

function descendiaLookupKeys(raw) {
  const token = descendiaToken(raw)
  if (!token) return []
  const spaced = token.replace(/_/g, ' ')
  const pretty = spaced.replace(/([a-z])([A-Z])/g, '$1 $2')
  const compact = token.replace(/[_\s]/g, '')
  const keys = [
    raw, token, spaced, pretty, token.toUpperCase(), spaced.toUpperCase(), pretty.toUpperCase(),
    compact, compact.toUpperCase(), compact.toLowerCase()
  ]
  const seen = {}
  const out = []
  for (const k of keys) {
    if (k != null && k !== '' && !seen[k]) { seen[k] = true; out.push(k) }
  }
  return out
}

function mapDescendia(dict, raw) {
  const keys = descendiaLookupKeys(raw)
  for (const k of keys) if (dict[k]) return dict[k]
  const t = descendiaToken(raw)
  if (!t) return '—'
  return t.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2')
}

function friendlyType(type) { return mapDescendia(DESCENDIA_TYPES, type) }
function friendlyChallenge(ch) {
  if (ch == null || ch === '') return '—'
  return mapDescendia(DESCENDIA_CHALLENGES, ch)
}

function formatDescentDetail(title, descent) {
  const start = parseWFDate(descent.Activation)
  const end = parseWFDate(descent.Expiry)
  let t = title + '\n'
  t += '📅 ' + formatBR(start) + ' → ' + formatBR(end) + '\n\n'

  const challenges = (descent.Challenges || []).slice().sort((a, b) => (a.Index || 0) - (b.Index || 0))
  if (!challenges.length) {
    t += '_No challenges listed._\n'
    return t
  }

  for (let i = 0; i < challenges.length; i++) {
    const c = challenges[i]
    const idx = String(i + 1).padStart(2, '0')
    const typeName = friendlyType(c.Type)
    const mod = friendlyChallenge(c.Challenge)
    const isFrame = /^(Wisp|Harrow|Devil)$/i.test(mod) || /^(Wisp|Harrow|Devil)$/i.test(typeName)

    if (isFrame) {
      const name = /^(Wisp|Harrow|Devil)$/i.test(mod) ? mod : typeName
      t += idx + '. *' + name + '*\n'
    } else if (!c.Challenge || mod === '—') {
      t += idx + '. *' + typeName + '*\n'
    } else {
      t += idx + '. *' + typeName + '* - ' + mod + '\n'
    }
  }
  return t
}

function formatDescentSummaryLine(label, descent) {
  const start = parseWFDate(descent.Activation)
  const end = parseWFDate(descent.Expiry)
  return label + '  ' + formatBRDate(start) + ' → ' + formatBRDate(end)
}

async function handleDescendiaCommand(arg) {
  const ws = await fetchOfficialWorldState()
  const data = getDescendiaFromWS(ws)
  if (!data) return { texts: ['❌ Descendia não encontrada no WorldState oficial.'] }

  const mode = (arg || '').trim().toLowerCase()

  if (mode === 'all') {
    const texts = []
    texts.push(formatDescentDetail('🔥 *DESCENDIA — ROTAÇÃO ATUAL*', data.atual).trim())
    data.proximas.forEach((d, i) => texts.push(formatDescentDetail('🔜 *DESCENDIA — +' + (i + 1) + '*', d).trim()))
    return { texts }
  }

  const num = parseInt(mode, 10)
  if (num >= 2 && num <= 5) {
    const idx = num - 2
    const d = data.proximas[idx]
    if (!d) return { texts: ['❌ Rotação +' + (num - 1) + ' não disponível.'] }
    return { texts: [formatDescentDetail('🔜 *DESCENDIA — ROTAÇÃO +' + (num - 1) + '*', d).trim()] }
  }

  const msg1 = formatDescentDetail('🔥 *DESCENDIA — ROTAÇÃO ATUAL*', data.atual).trim()
  let msg2 = '🔜 *PRÓXIMAS ROTAÇÕES*\n\n'
  if (!data.proximas.length) {
    msg2 += '_Nenhuma próxima listada._'
  } else {
    data.proximas.forEach((d, i) => { msg2 += formatDescentSummaryLine('*' + (i + 1) + '.*', d) + '\n' })
    msg2 += '\n💡 `!descendia 2` detalhe da próxima\n'
    msg2 += '💡 `!descendia 3` / `4` / `5`\n'
    msg2 += '💡 `!descendia all` envia todas (várias msgs)'
  }
  return { texts: [msg1, msg2] }
}


// ===== Snipe de Plunder (cofre) =====
// Plunder = DT_LOOT/BasicLoot: sala cheia de containers (Maphica/Ignia).
// Farm: entrar pelo checkpoint anterior (Wisp 7 / Harrow 14), limpar os
// andares até cair no cofre, coletar e abortar — o jogo salva a cada andar,
// então o recurso fica. Quanto menos andares entre checkpoint e cofre,
// melhor o ciclo. Duracao por tipo e estimativa de run rapida.
const FLOOR_MINUTES = {
  DT_RACE: 1, DT_CAPTURE: 1.5, DT_LOOT_CREATURES: 1.5, DT_BREAK_TARGETS: 1.5,
  DT_COLLECTION: 2, DT_EXTERMINATE: 2, DT_MIMICS: 2, DT_UNIQUE: 2,
  DT_ALCHEMY: 2.5, DT_SABOTAGE_HIVE: 2.5,
  DT_NETRACELLS: 3, DT_BOSS: 3, DT_INFESTED_SALVAGE: 3, DT_SHRINE_DEFENSE: 3,
  DT_SABOTAGE_DEFENSE: 3, DT_PRESURE_GAUGE: 3, DT_PRESSURE_GAUGE: 3,
  DT_DEFENSE: 3.5, DT_EXCAVATION: 4, DT_INTERCEPTION: 4, DT_LOOT: 0.5
}
const CHECKPOINTS = [0, 7, 14]

function analyzePlunder(descent) {
  const challenges = (descent.Challenges || []).slice().sort((a, b) => (a.Index || 0) - (b.Index || 0))
  const byIndex = {}
  challenges.forEach((c) => { byIndex[c.Index] = c })
  const loots = challenges.filter((c) => c.Type === 'DT_LOOT')
  return loots.map((loot) => {
    const checkpoint = CHECKPOINTS.filter((cp) => cp < loot.Index).pop() || 0
    const path = []
    for (let i = checkpoint + 1; i < loot.Index; i++) if (byIndex[i]) path.push(byIndex[i])
    const minutes = path.reduce((sum, c) => sum + (FLOOR_MINUTES[c.Type] || 2.5), 0)
    const rating = path.length <= 2 ? '🟢' : path.length <= 4 ? '🟡' : '🔴'
    return { floor: loot.Index, checkpoint, path, minutes, rating }
  })
}

function plunderWeekLabel(label) {
  if (label === 'Atual') return 'Esta semana'
  if (label === '+1 semana') return 'Semana que vem'
  const m = String(label).match(/^\+(\d+) semana$/)
  return m ? 'Em ' + m[1] + ' semanas' : label
}

function formatPlunderAnalysis(label, descent) {
  const start = parseWFDate(descent.Activation)
  const end = parseWFDate(descent.Expiry)
  let t = '*' + plunderWeekLabel(label) + '* · ' + formatBRDate(start) + ' → ' + formatBRDate(end) + '\n'
  const loots = analyzePlunder(descent)
  if (!loots.length) return t + '   ⚪ sem cofre\n'
  for (const l of loots) {
    const cpName = l.checkpoint === 7 ? 'Wisp (7)' : l.checkpoint === 14 ? 'Harrow (14)' : 'início'
    const pathTxt = l.path.map((c) => c.Index + ' ' + friendlyType(c.Type)).join(' → ') || 'direto'
    t += '   ' + l.rating + ' Cofre no andar *' + l.floor + '* · checkpoint ' + cpName +
      ' · ciclo ~' + l.minutes.toFixed(1).replace('.', ',') + ' min\n'
    t += '      ' + pathTxt + '\n'
  }
  return t
}

function formatPlunderAlert(label, descent, loot) {
  const start = parseWFDate(descent.Activation)
  const end = parseWFDate(descent.Expiry)
  const cpName = loot.checkpoint === 7 ? 'Wisp · andar 7' : loot.checkpoint === 14 ? 'Harrow · andar 14' : 'Início da torre'
  const cycle = loot.path.length <= 2 ? 'ciclo curto' : loot.path.length <= 4 ? 'ciclo médio' : 'ciclo longo'
  const pathTxt = loot.path.map((c) => c.Index + ' ' + friendlyType(c.Type)).join('\n      ↓ ')
  return '💰 *COFRE NA DESCENDIA* 💰\n\n' +
    '📅 *' + plunderWeekLabel(label) + '* · ' + formatBRDate(start) + ' → ' + formatBRDate(end) + '\n' +
    loot.rating + ' ' + cycle + ' · ~' + loot.minutes.toFixed(1).replace('.', ',') + ' min\n\n' +
    '🚪 Checkpoint: *' + cpName + '*\n' +
    '🗝️ Cofre: *andar ' + loot.floor + '*\n' +
    (loot.path.length ? '🛤️ Caminho:\n      ' + pathTxt + '\n' : '')
}

async function getPlunderStatusMessage() {
  const ws = await fetchOfficialWorldState()
  const data = getDescendiaFromWS(ws)
  if (!data) return '❌ Descendia não encontrada no WorldState oficial.'
  let t = '💰 *PLUNDER (COFRE) — PRÓXIMAS 5 SEMANAS*\n\n'
  t += formatPlunderAnalysis('*Atual*', data.atual)
  data.proximas.forEach((d, i) => { t += formatPlunderAnalysis('*+' + (i + 1) + ' semana*', d) })
  t += '\n🟢 ciclo curto · 🟡 médio · 🔴 longo\n'
  t += '`!snipeplunder` ativa o aviso automático nesta conversa.'
  return t
}

function loadPlunderAlerts() {
  try {
    if (!fs.existsSync(PLUNDER_ALERTS_FILE)) return { nextId: 1, alerts: [] }
    const data = JSON.parse(fs.readFileSync(PLUNDER_ALERTS_FILE, 'utf8'))
    if (!data || !Array.isArray(data.alerts)) return { nextId: 1, alerts: [] }
    if (!Number.isInteger(data.nextId) || data.nextId < 1) data.nextId = data.alerts.length + 1
    return data
  } catch (e) {
    console.error('Erro ao ler alertas de plunder:', e.message)
    return { nextId: 1, alerts: [] }
  }
}

function savePlunderAlerts(data) {
  fs.writeFileSync(PLUNDER_ALERTS_FILE, JSON.stringify(data, null, 2))
}

function togglePlunderSnipe(targetJid, ownerJid) {
  const store = loadPlunderAlerts()
  const idx = store.alerts.findIndex((a) => a.targetJid === targetJid)
  if (idx !== -1) {
    store.alerts.splice(idx, 1)
    savePlunderAlerts(store)
    return { enabled: false, message: '🔕 *SNIPE DE PLUNDER DESATIVADO*\n\nNão vou mais avisar nesta conversa sobre cofre na Descendia.' }
  }
  store.alerts.push({
    id: store.nextId++, targetJid, ownerJid: ownerJid || targetJid,
    kind: 'descendia-plunder', createdAt: new Date().toISOString(), notified: []
  })
  savePlunderAlerts(store)
  return {
    enabled: true,
    message: '🎯 *SNIPE DE PLUNDER ATIVADO*\n\nVerifico as 5 rotações da Descendia (semana atual + próximas 4) e aviso nesta conversa quando aparecer cofre depois de checkpoint, com o tamanho do ciclo.\nUse `!snipeplunder off` para desativar · `!plunder` consulta agora.'
  }
}

function disablePlunderSnipe(targetJid) {
  const store = loadPlunderAlerts()
  const before = store.alerts.length
  store.alerts = store.alerts.filter((a) => a.targetJid !== targetJid)
  if (store.alerts.length !== before) savePlunderAlerts(store)
  return store.alerts.length !== before
}

function isPlunderSnipeEnabled(targetJid) {
  return loadPlunderAlerts().alerts.some((a) => a.targetJid === targetJid)
}

let plunderQueue = Promise.resolve()

async function runPlunderSnipeCheck(sock, options = {}) {
  const store = loadPlunderAlerts()
  const alerts = options.targetJid
    ? store.alerts.filter((a) => a.targetJid === options.targetJid)
    : store.alerts
  if (!alerts.length) return { sent: 0 }

  let data
  try {
    const ws = await fetchOfficialWorldState()
    data = getDescendiaFromWS(ws)
  } catch (e) {
    console.error('checkPlunderSnipeAlerts:', e.message)
    return { sent: 0, error: e }
  }
  if (!data) return { sent: 0 }

  const rotations = [{ label: 'Atual', descent: data.atual }]
  data.proximas.forEach((d, i) => rotations.push({ label: '+' + (i + 1) + ' semana', descent: d }))

  let sent = 0
  for (const alert of alerts) {
    if (!Array.isArray(alert.notified)) alert.notified = []
    for (const rot of rotations) {
      const loots = analyzePlunder(rot.descent)
      for (const l of loots) {
        const id = parseWFDate(rot.descent.Activation) + '|floor' + l.floor
        if (alert.notified.includes(id)) continue
        const msg = formatPlunderAlert(rot.label, rot.descent, l).trim()
        try {
          let mentions
          let text = msg
          if (String(alert.targetJid).endsWith('@g.us') && sock.groupMetadata) {
            try {
              const meta = await sock.groupMetadata(alert.targetJid)
              // Marcar de verdade: o texto precisa conter @<numero> de cada um
              // e o array mentions com o JID correspondente (padrao validado
              // no bot de IA). Participante pode vir como LID: phoneNumber
              // traz o JID real quando disponivel.
              mentions = (meta.participants || [])
                .map((pt) => pt.phoneNumber || pt.id)
                .filter(Boolean)
              if (mentions.length) {
                text += '\n\n' + mentions.map((j) => '@' + String(j).split('@')[0].split(':')[0]).join(' ')
              }
            } catch (e) { /* sem metadados: manda sem marcar */ }
          }
          await sock.sendMessage(alert.targetJid, mentions && mentions.length ? { text, mentions } : { text })
          alert.notified.push(id)
          alert.notified = alert.notified.slice(-30)
          savePlunderAlerts(store)
          sent++
        } catch (e) {
          console.error('Erro ao enviar snipe de plunder:', e.message)
        }
      }
    }
  }
  return { sent }
}

function checkPlunderSnipeAlerts(sock, options = {}) {
  const run = () => runPlunderSnipeCheck(sock, options)
  plunderQueue = plunderQueue.then(run, run)
  return plunderQueue
}

module.exports = { handleDescendiaCommand, fetchOfficialWorldState, getDescendiaFromWS, analyzePlunder, getPlunderStatusMessage, togglePlunderSnipe, disablePlunderSnipe, isPlunderSnipeEnabled, checkPlunderSnipeAlerts }
