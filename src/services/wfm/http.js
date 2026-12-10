// src/services/wfm/http.js
// Porteiro ÚNICO para todas as chamadas ao api.warframe.market.
//
// Por que existe: antes, cada módulo (preços, riven, lich, steal, highest, NPC...) chamava a API
// por conta própria, sem limite global. Somados, passavam de 3 req/s (limite do WFM) e, quando a
// API respondia 403/429, só alguns módulos recuavam — os outros continuavam martelando, o que
// prolonga o bloqueio (Cloudflare).
//
// O que faz:
//  1. Espaça TODAS as requisições (mín. WFM_MIN_GAP_MS entre inícios, ~2 req/s por padrão).
//  2. Duas filas: normal (comandos, alertas, snipes) passa na frente da baixa (Highest).
//  3. Em 429 — ou 403 repetido / 403 vindo como HTML do Cloudflare — entra em COOLDOWN global
//     (1, 2, 5, 10, 15 min). Durante o cooldown, as chamadas falham na hora (sem tocar a rede).
//  4. Loga um resumo a cada 5 min (req, 403, 429) pra você enxergar o consumo real.

const axios = require('axios')

const MIN_GAP_MS = Number(process.env.WFM_MIN_GAP_MS) || 450       // ~2,2 req/s no total
const LOW_GAP_MS = Number(process.env.WFM_LOW_GAP_MS) || 1000      // fila baixa (Highest): ~1 req/s
const BLOCK_STEPS_MS = [60e3, 120e3, 300e3, 600e3, 900e3]

const state = {
  blockedUntil: 0,
  blockLevel: 0,
  consec403: 0,
  lastStart: 0,
  lastLowStart: 0,
  pumping: false,
  high: [],
  low: [],
  win: { req: 0, ok: 0, e403: 0, e429: 0, other: 0, since: Date.now() }
}

function isBlocked() {
  return Date.now() < state.blockedUntil
}

function blockedForMs() {
  return Math.max(0, state.blockedUntil - Date.now())
}

function cooldownError() {
  const e = new Error('WFM em cooldown (' + Math.ceil(blockedForMs() / 1000) + 's)')
  e.wfmCooldown = true
  return e
}

function startBlock(why, retryAfterMs) {
  // não reinicia/escala se já estamos em cooldown (várias respostas em voo chegam juntas)
  if (isBlocked()) return
  const base = BLOCK_STEPS_MS[Math.min(state.blockLevel, BLOCK_STEPS_MS.length - 1)]
  const wait = Math.max(base, retryAfterMs || 0)
  state.blockedUntil = Date.now() + wait
  state.blockLevel++
  console.warn('⛔ [wfm] ' + why + ' — cooldown global de ' + Math.round(wait / 1000) + 's (nível ' + state.blockLevel + '). Todas as consultas ao WFM pausam.')
}

function onResponseError(e) {
  const status = e && e.response && e.response.status
  if (status === 429) {
    state.win.e429++
    const ra = Number(e.response.headers && e.response.headers['retry-after'])
    startBlock('429 (rate limit)', ra ? ra * 1000 : 0)
    return
  }
  if (status === 403) {
    state.win.e403++
    state.consec403++
    const ct = String((e.response.headers && e.response.headers['content-type']) || '')
    const looksCloudflare = /html/i.test(ct)
    if (looksCloudflare || state.consec403 >= 2) startBlock('403 (bloqueio/Cloudflare)')
    return
  }
  state.win.other++
}

async function pump() {
  if (state.pumping) return
  state.pumping = true
  try {
    while (state.high.length || state.low.length) {
      const now = Date.now()

      // cooldown: esvazia as filas na hora (sem rede e sem esperar)
      if (isBlocked()) {
        const all = state.high.splice(0).concat(state.low.splice(0))
        for (const j of all) j.reject(cooldownError())
        break
      }

      // só ESCOLHE o job depois de respeitar o espaçamento — assim, uma chamada normal que
      // chega durante a espera ainda passa na frente das de baixa prioridade.
      let job = null
      if (now >= state.lastStart + MIN_GAP_MS) {
        if (state.high.length) job = state.high.shift()
        else if (now >= state.lastLowStart + LOW_GAP_MS) job = state.low.shift()
      }
      if (!job) { await new Promise((r) => setTimeout(r, 25)); continue }

      state.lastStart = Date.now()
      if (job.low) state.lastLowStart = state.lastStart
      state.win.req++
      // NÃO damos await: uma resposta lenta não trava a fila (só o espaçamento entre inícios vale)
      axios.get(job.url, job.config).then(
        (res) => {
          state.win.ok++
          state.consec403 = 0
          if (state.blockLevel > 0 && !isBlocked()) state.blockLevel = 0
          job.resolve(res)
        },
        (err) => {
          onResponseError(err)
          job.reject(err)
        }
      )
    }
  } finally {
    state.pumping = false
  }
}

/**
 * Substituto direto de axios.get para o warframe.market.
 * @param {string} url
 * @param {object} [config]  mesmo objeto do axios (headers, timeout, params...)
 * @param {{low?: boolean}} [opts]  low:true = fila de baixa prioridade (tarefas em segundo plano)
 */
function wfmGet(url, config, opts) {
  const low = !!(opts && opts.low)
  return new Promise((resolve, reject) => {
    if (isBlocked()) return reject(cooldownError())
    ;(low ? state.low : state.high).push({ url, config: config || {}, resolve, reject, low })
    pump()
  })
}

function wfmStatus() {
  return {
    blocked: isBlocked(),
    blockedForMs: blockedForMs(),
    level: state.blockLevel,
    queueHigh: state.high.length,
    queueLow: state.low.length,
    window: { ...state.win }
  }
}

// resumo a cada 5 min
const SUMMARY_MS = 5 * 60 * 1000
const summaryTimer = setInterval(() => {
  const w = state.win
  const mins = Math.max(1, (Date.now() - w.since) / 60000)
  console.log('📡 [wfm] últimos ' + mins.toFixed(0) + ' min: ' + w.req + ' req (' + (w.req / mins).toFixed(1) + '/min) · ok ' + w.ok + ' · 403 ' + w.e403 + ' · 429 ' + w.e429 + ' · outros ' + w.other +
    ' · fila ' + state.high.length + '/' + state.low.length + (isBlocked() ? ' · EM COOLDOWN' : ''))
  state.win = { req: 0, ok: 0, e403: 0, e429: 0, other: 0, since: Date.now() }
}, SUMMARY_MS)
if (summaryTimer.unref) summaryTimer.unref()

module.exports = { wfmGet, isBlocked, blockedForMs, wfmStatus }
