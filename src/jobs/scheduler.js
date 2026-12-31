// src/jobs/scheduler.js
// Orquestra os checks periódicos. Regras:
//  - nunca roda dois ciclos ao mesmo tempo (antes, se um ciclo passava de 60s, o próximo empilhava);
//  - cada tarefa tem a sua cadência (antes TUDO rodava a cada 60s, inclusive o steal que varre 10 armas);
//  - se o WFM está em cooldown (403/429), os checks que dependem dele são pulados.
const { sleep } = require('../utils/time')
const { adminState } = require('../core/adminState')
const { isBlocked, blockedForMs } = require('../services/wfm/http')
const { checkAlerts } = require('../services/wfm/priceAlerts')
const { checkInvasionAlerts } = require('../services/worldstate/invasions')
const { checkFornaxSnipeAlerts } = require('../services/worldstate/fornaxSnipe')
const { checkPlunderSnipeAlerts } = require('../services/worldstate/descendia')
const { checkRivenAlerts } = require('../services/riven/alerts')
const { checkRivenSteals } = require('../services/riven/steal')
const { checkLichAlerts } = require('../services/lich/lichAlerts')
const { checkProfileSnipes } = require('../services/wfm/profileSnipe')

// cadência mínima de cada tarefa (o scheduler "bate" a cada CHECK_INTERVAL_MS = 60s)
const EVERY_MS = {
  prices: 5 * 60 * 1000,   // alerta de preço (a mensagem do bot promete 5 min)
  invasions: 60 * 1000,    // não usa WFM
  fornax: 60 * 1000,       // worldState oficial, não usa WFM
  riven: 60 * 1000,        // snipe de riven
  lich: 60 * 1000,         // snipe de kuva/tenet
  perfil: 60 * 1000,
  steal: 10 * 60 * 1000    // varre ~10 armas -> o mais pesado, não precisa ser a cada minuto
}
const TOLERANCE_MS = 5000
const lastRun = {
  prices: 0, invasions: 0, fornax: 0, riven: 0, lich: 0, perfil: 0,
  steal: Date.now() - (EVERY_MS.steal - 3 * 60 * 1000) // 1º steal ~3 min após o boot (como antes)
}

let running = false

function due(name) {
  return Date.now() - lastRun[name] >= EVERY_MS[name] - TOLERANCE_MS
}

// Plunder: a rotação da Descendia só muda no reset semanal
// (segunda 00:00 UTC = domingo 21:00 BRT). Checa uma vez no boot
// (pega a semana atual + próximas 4) e depois toda segunda 00:05 UTC.
let nextPlunderCheckAt = 0
function nextWeeklyResetCheck(from = Date.now()) {
  const d = new Date(from)
  const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 5, 0))
  // avança até a próxima segunda-feira (getUTCDay: 1 = segunda)
  while (next.getTime() <= from || next.getUTCDay() !== 1) {
    next.setUTCDate(next.getUTCDate() + 1)
  }
  return next.getTime()
}
function plunderDue() {
  return Date.now() >= nextPlunderCheckAt
}

async function runAllChecks(sock) {
  if (adminState.alertsPaused) {
    console.log('⏸ Checks pausados pelo admin — pulando')
    return
  }
  if (running) {
    console.log('⏳ ciclo anterior ainda em execução — pulando este')
    return
  }
  running = true
  try {
    adminState.lastCheckAt = Date.now()
    adminState.lastCheckError = null
    const wfmDown = isBlocked()
    if (wfmDown) console.log('⛔ WFM em cooldown (' + Math.ceil(blockedForMs() / 1000) + 's) — pulando checks que usam o market')

    // Snipe de fissura primeiro: é sensível a tempo e não depende do Market.
    if (due('fornax')) {
      lastRun.fornax = Date.now()
      try { await checkFornaxSnipeAlerts(sock) } catch (e) { console.error('checkFornaxSnipeAlerts:', e.message) }
      await sleep(1000)
    }

    if (plunderDue()) {
      nextPlunderCheckAt = nextWeeklyResetCheck()
      try { await checkPlunderSnipeAlerts(sock) } catch (e) { console.error('checkPlunderSnipeAlerts:', e.message) }
      await sleep(1000)
    }

    if (!wfmDown && due('prices')) {
      lastRun.prices = Date.now()
      try { await checkAlerts(sock) } catch (e) { console.error('checkAlerts:', e.message) }
      await sleep(1000)
    }

    if (due('invasions')) {
      lastRun.invasions = Date.now()
      try { await checkInvasionAlerts(sock) } catch (e) { console.error('checkInvasionAlerts:', e.message) }
      await sleep(1000)
    }

    if (!wfmDown && due('riven')) {
      lastRun.riven = Date.now()
      try { await checkRivenAlerts(sock) } catch (e) { console.error('checkRivenAlerts:', e.message) }
      await sleep(1000)
    }

    if (!wfmDown && due('lich')) {
      lastRun.lich = Date.now()
      try { await checkLichAlerts(sock) } catch (e) { console.error('checkLichAlerts:', e.message) }
      await sleep(1000)
    }

    if (!wfmDown && due('perfil')) {
      lastRun.perfil = Date.now()
      try { await checkProfileSnipes(sock) } catch (e) { console.error('checkProfileSnipes:', e.message) }
      await sleep(1000)
    }

    if (!isBlocked() && due('steal')) {
      lastRun.steal = Date.now()
      try { await checkRivenSteals(sock) } catch (e) { console.error('checkRivenSteals:', e.message) }
    }
  } catch (e) {
    adminState.lastCheckError = e.message
    console.error('runAllChecks:', e.message)
  } finally {
    running = false
  }
}

module.exports = { runAllChecks }
