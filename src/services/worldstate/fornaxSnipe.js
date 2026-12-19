// src/services/worldstate/fornaxSnipe.js
// Snipe de fissura Omnia de Sobrevivência em Fornax, somente Steel Path.
// Fonte: worldState oficial da DE. O node interno é TauNode124; o alerta da
// Lotus também usa esse node, por isso a busca é restrita a ActiveMissions.
const fs = require('fs')
const { FISSURE_ALERTS_FILE, WORLDSTATE_URL } = require('../../config/env')
const { formatTimeLeft } = require('../../utils/time')

const FORNAX_SURVIVAL_NODE = 'TauNode124'
const CACHE_TTL_MS = 60 * 1000
const MAX_NOTIFIED_PER_ALERT = 20

let cache = { fetchedAt: 0, worldState: null }
let fetchInFlight = null
let checkQueue = Promise.resolve()

function parseMongoDate(value) {
  if (value == null) return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string') {
    const asNumber = Number(value)
    if (Number.isFinite(asNumber)) return asNumber
    const asDate = Date.parse(value)
    return Number.isFinite(asDate) ? asDate : null
  }
  if (typeof value === 'object') {
    if (value.$date != null) return parseMongoDate(value.$date)
    if (value.$numberLong != null) return parseMongoDate(value.$numberLong)
  }
  return null
}

function missionId(mission) {
  if (!mission) return null
  if (mission._id && mission._id.$oid) return String(mission._id.$oid)
  if (mission._id) return String(mission._id)
  if (mission.id) return String(mission.id)
  const activation = parseMongoDate(mission.Activation)
  return [mission.Node, mission.MissionType, mission.Modifier, mission.Hard ? 'hard' : 'normal', activation || ''].join('|')
}

function isFornaxSteelPathSurvival(mission, now = Date.now()) {
  if (!mission) return false
  const expiry = parseMongoDate(mission.Expiry)
  return mission.Node === FORNAX_SURVIVAL_NODE &&
    mission.MissionType === 'MT_SURVIVAL' &&
    mission.Modifier === 'VoidT6' &&
    mission.Hard === true &&
    expiry != null &&
    expiry > now
}

function findFornaxSteelPathSurvival(worldState, now = Date.now()) {
  const missions = worldState && Array.isArray(worldState.ActiveMissions)
    ? worldState.ActiveMissions
    : []
  return missions.filter((mission) => isFornaxSteelPathSurvival(mission, now))
}

async function fetchOfficialWorldState() {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15000)
  try {
    const res = await fetch(WORLDSTATE_URL, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' }
    })
    if (!res.ok) throw new Error('worldState oficial respondeu HTTP ' + res.status)
    const data = await res.json()
    if (!data || !Array.isArray(data.ActiveMissions)) {
      throw new Error('worldState oficial sem ActiveMissions')
    }
    return data
  } finally {
    clearTimeout(timeout)
  }
}

async function getWorldState(options = {}) {
  const now = options.now != null ? options.now : Date.now()
  const fetchWorldState = options.fetchWorldState || fetchOfficialWorldState

  if (!options.force && cache.worldState && now - cache.fetchedAt < CACHE_TTL_MS) {
    return cache.worldState
  }
  if (fetchInFlight) return fetchInFlight

  fetchInFlight = Promise.resolve()
    .then(fetchWorldState)
    .then((worldState) => {
      if (!worldState || !Array.isArray(worldState.ActiveMissions)) {
        throw new Error('worldState oficial sem ActiveMissions')
      }
      cache = { fetchedAt: now, worldState }
      return worldState
    })
    .finally(() => { fetchInFlight = null })

  return fetchInFlight
}

async function getFornaxSteelPathMissions(options = {}) {
  const now = options.now != null ? options.now : Date.now()
  const worldState = await getWorldState(options)
  return findFornaxSteelPathSurvival(worldState, now)
}

function loadFissureAlerts() {
  try {
    if (!fs.existsSync(FISSURE_ALERTS_FILE)) return { nextId: 1, alerts: [] }
    const data = JSON.parse(fs.readFileSync(FISSURE_ALERTS_FILE, 'utf8'))
    if (!data || !Array.isArray(data.alerts)) return { nextId: 1, alerts: [] }
    if (!Number.isInteger(data.nextId) || data.nextId < 1) data.nextId = data.alerts.length + 1
    return data
  } catch (e) {
    console.error('Erro ao ler alertas de fissura:', e.message)
    return { nextId: 1, alerts: [] }
  }
}

function saveFissureAlerts(data) {
  fs.writeFileSync(FISSURE_ALERTS_FILE, JSON.stringify(data, null, 2))
}

function findAlert(store, targetJid) {
  return store.alerts.find((alert) => alert.targetJid === targetJid) || null
}

function toggleFornaxSnipe(targetJid, ownerJid) {
  const store = loadFissureAlerts()
  const existingIndex = store.alerts.findIndex((alert) => alert.targetJid === targetJid)

  if (existingIndex !== -1) {
    store.alerts.splice(existingIndex, 1)
    saveFissureAlerts(store)
    return {
      enabled: false,
      message: '🔕 *SNIPE DE FORNAX DESATIVADO*\n\nNão vou mais avisar nesta conversa quando abrir Sobrevivência Omnia em Fornax no Steel Path.'
    }
  }

  const alert = {
    id: store.nextId++,
    targetJid,
    ownerJid: ownerJid || targetJid,
    kind: 'fornax-survival-steel-path',
    createdAt: new Date().toISOString(),
    notified: []
  }
  store.alerts.push(alert)
  saveFissureAlerts(store)

  return {
    enabled: true,
    alert,
    message: '🎯 *SNIPE DE FORNAX ATIVADO*\n\n⚔️ Steel Path\n🕳️ Omnia — Sobrevivência\n📍 Fornax (Tau)\n\nVerifico a cada 1 minuto e aviso nesta conversa quando abrir.\nUse `!snipefornax off` para desativar.'
  }
}

function disableFornaxSnipe(targetJid) {
  const store = loadFissureAlerts()
  const before = store.alerts.length
  store.alerts = store.alerts.filter((alert) => alert.targetJid !== targetJid)
  if (store.alerts.length !== before) saveFissureAlerts(store)
  return store.alerts.length !== before
}

function isFornaxSnipeEnabled(targetJid) {
  return !!findAlert(loadFissureAlerts(), targetJid)
}

function formatExpiryTime(expiry) {
  return new Date(expiry).toLocaleTimeString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit'
  })
}

function formatRemaining(expiry, now = Date.now()) {
  const remaining = expiry - now
  if (remaining <= 0) return 'agora'
  if (remaining < 60 * 1000) return 'menos de 1min'
  return formatTimeLeft(remaining)
}

function formatFornaxMission(mission, now = Date.now()) {
  const expiry = parseMongoDate(mission.Expiry)
  return '⚔️ Steel Path\n' +
    '🕳️ Omnia — Sobrevivência\n' +
    '📍 Fornax (Tau)\n' +
    '⏳ Termina em ' + formatRemaining(expiry, now) + '\n' +
    '🕐 Expira às ' + formatExpiryTime(expiry)
}

function formatFornaxAlert(mission, now = Date.now()) {
  return '🚨 *SNIPE DE FISSURA*\n\n' + formatFornaxMission(mission, now)
}

async function getFornaxSteelPathStatusMessage(options = {}) {
  const now = options.now != null ? options.now : Date.now()
  try {
    const missions = await getFornaxSteelPathMissions(options)
    if (!missions.length) {
      return '🕳️ *FORNAX — SOBREVIVÊNCIA STEEL PATH*\n\nNenhuma fissura Omnia ativa agora.'
    }
    return '🚨 *FORNAX — SOBREVIVÊNCIA STEEL PATH ATIVA*\n\n' +
      missions.map((mission) => formatFornaxMission(mission, now)).join('\n\n────────────\n\n')
  } catch (e) {
    console.error('Erro ao consultar Fornax Steel Path:', e.message)
    return '❌ Não consegui consultar o worldState oficial agora. Tente de novo em instantes.'
  }
}

async function getFornaxSnipeStatusMessage(targetJid, options = {}) {
  const enabled = isFornaxSnipeEnabled(targetJid)
  const current = await getFornaxSteelPathStatusMessage(options)
  return (enabled ? '🎯 *SNIPE DE FORNAX: ATIVO* nesta conversa.' : '🔕 *SNIPE DE FORNAX: DESATIVADO* nesta conversa.') +
    '\n\n' + current +
    '\n\n`!snipefornax` ativa/desativa · `!snipefornax off` desativa'
}

function normalizeNotified(alert, now) {
  if (!Array.isArray(alert.notified)) alert.notified = []
  alert.notified = alert.notified
    .map((entry) => {
      if (typeof entry === 'string') return { id: entry, expiry: null }
      if (entry && entry.id) return { id: String(entry.id), expiry: parseMongoDate(entry.expiry) }
      return null
    })
    .filter((entry) => entry && (entry.expiry == null || entry.expiry > now))
    .slice(-MAX_NOTIFIED_PER_ALERT)
}

async function runFornaxSnipeCheck(sock, options = {}) {
  const now = options.now != null ? options.now : Date.now()
  const store = loadFissureAlerts()
  const alerts = options.targetJid
    ? store.alerts.filter((alert) => alert.targetJid === options.targetJid)
    : store.alerts

  if (!alerts.length) return { sent: 0, active: 0 }

  let missions
  try {
    missions = await getFornaxSteelPathMissions(options)
  } catch (e) {
    console.error('checkFornaxSnipeAlerts:', e.message)
    return { sent: 0, active: 0, error: e }
  }

  if (!missions.length) return { sent: 0, active: 0 }

  let sent = 0
  for (const alert of alerts) {
    normalizeNotified(alert, now)
    for (const mission of missions) {
      const id = missionId(mission)
      if (alert.notified.some((entry) => entry.id === id)) continue

      try {
        await sock.sendMessage(alert.targetJid, { text: formatFornaxAlert(mission, now) })
        alert.notified.push({ id, expiry: parseMongoDate(mission.Expiry) })
        alert.notified = alert.notified.slice(-MAX_NOTIFIED_PER_ALERT)
        saveFissureAlerts(store)
        sent++
      } catch (e) {
        // Sem marcar como avisado: o próximo ciclo tenta novamente.
        console.error('Erro ao enviar snipe de Fornax:', e.message)
      }
    }
  }

  return { sent, active: missions.length }
}

function checkFornaxSnipeAlerts(sock, options = {}) {
  const run = () => runFornaxSnipeCheck(sock, options)
  checkQueue = checkQueue.then(run, run)
  return checkQueue
}

function resetFornaxSnipeCacheForTests() {
  cache = { fetchedAt: 0, worldState: null }
  fetchInFlight = null
}

module.exports = {
  FORNAX_SURVIVAL_NODE,
  parseMongoDate,
  missionId,
  isFornaxSteelPathSurvival,
  findFornaxSteelPathSurvival,
  getFornaxSteelPathMissions,
  loadFissureAlerts,
  saveFissureAlerts,
  toggleFornaxSnipe,
  disableFornaxSnipe,
  isFornaxSnipeEnabled,
  formatFornaxMission,
  formatFornaxAlert,
  getFornaxSteelPathStatusMessage,
  getFornaxSnipeStatusMessage,
  checkFornaxSnipeAlerts,
  resetFornaxSnipeCacheForTests
}
