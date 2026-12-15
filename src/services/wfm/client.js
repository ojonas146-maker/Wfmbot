// src/services/wfm/client.js
// Cliente REST básico do warframe.market: resolução de itens, ordens, preços.
const axios = require('axios')
const { wfmGet } = require('./http')
const { toSlug } = require('../../utils/text')

const headers = {
  Platform: 'pc',
  Language: 'en',
  Accept: 'application/json',
  'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36'
}

const WFM_HEADERS = {
  Platform: 'pc',
  Language: 'en',
  Accept: 'application/json',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Origin: 'https://warframe.market',
  Referer: 'https://warframe.market/',
  'Accept-Language': 'en-US,en;q=0.9'
}

// true quando a última resolução falhou por erro/limite da API (e não porque o item não existe)
const lookupState = { transient: false }

const _itemCache = new Map() // slug -> { at, item|null }
const ITEM_TTL_OK = 6 * 60 * 60 * 1000
const ITEM_TTL_404 = 30 * 60 * 1000

async function getItemInfo(slug) {
  const c = _itemCache.get(slug)
  if (c && Date.now() - c.at < (c.item ? ITEM_TTL_OK : ITEM_TTL_404)) return c.item
  try {
    const res = await wfmGet('https://api.warframe.market/v2/item/' + slug, { headers, timeout: 10000 })
    const item = res.data && res.data.data ? res.data.data : null
    _itemCache.set(slug, { at: Date.now(), item })
    return item
  } catch (e) {
    const st = e.response && e.response.status
    if (st === 404) _itemCache.set(slug, { at: Date.now(), item: null })
    else lookupState.transient = true // 403/429/cooldown, 5xx, timeout, rede... (não cacheia)
    return null
  }
}

// ---- catálogo de itens (v2/items) para achar o nome quando o "slug adivinhado" não existe
let _catalog = null
let _catalogAt = 0
const CATALOG_TTL = 60 * 60 * 1000

async function loadItemsCatalog() {
  if (_catalog && Date.now() - _catalogAt < CATALOG_TTL) return _catalog
  try {
    const res = await wfmGet('https://api.warframe.market/v2/items', { headers, timeout: 20000 })
    const list = (res.data && res.data.data) || []
    if (list.length) {
      _catalog = list.map((it) => ({
        slug: it.slug,
        name: (it.i18n && it.i18n.en && it.i18n.en.name) || String(it.slug || '').replace(/_/g, ' '),
        raw: it
      })).filter((it) => it.slug)
      _catalogAt = Date.now()
    }
  } catch (e) {
    const st = e.response && e.response.status
    if (st !== 404) lookupState.transient = true
  }
  return _catalog || []
}

function normName(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
}

/** { exact, matches } — exact quando o nome bate inteiro ou só um item contém todas as palavras. */
async function findInCatalog(name) {
  const q = normName(name)
  if (!q) return { exact: null, matches: [] }
  const cat = await loadItemsCatalog()
  const words = q.split(' ')
  const exact = cat.find((it) => normName(it.name) === q) || null
  if (exact) return { exact, matches: [exact] }
  const matches = cat.filter((it) => {
    const n = normName(it.name)
    return words.every((w) => n.includes(w))
  }).sort((a, b) => a.name.length - b.name.length)
  return { exact: matches.length === 1 ? matches[0] : null, matches }
}

/** Mensagem de "não encontrado" com sugestões / aviso de falha temporária. */
async function explainItemNotFound(name) {
  if (lookupState.transient) {
    return '⚠️ Não consegui consultar o warframe.market agora (erro ou limite de requisições). Tente de novo em instantes.'
  }
  let sugg = []
  try { sugg = (await findInCatalog(name)).matches.slice(0, 5) } catch (e) {}
  if (sugg.length) {
    return '❌ Item "' + name + '" não encontrado.\nVocê quis dizer: ' + sugg.map((x) => '*' + x.name + '*').join(', ') + '?'
  }
  return '❌ Item "' + name + '" não existe no warframe.market (pode não ser negociável). Confira o nome.'
}

async function resolveItem(itemName) {
  lookupState.transient = false
  const base = toSlug(itemName)
  const candidates = [base]
  if (base.indexOf('blueprint') === -1) candidates.push(base + '_blueprint')
  if (base.endsWith('_blueprint')) candidates.push(base.replace(/_blueprint$/, ''))
  const seen = {}
  const unique = []
  for (const c of candidates) {
    if (!seen[c]) { seen[c] = true; unique.push(c) }
  }
  for (const slug of unique) {
    const item = await getItemInfo(slug)
    if (item) return { item, slug }
  }
  // não achou pelo slug: procura pelo nome no catálogo de itens
  try {
    const found = await findInCatalog(itemName)
    if (found.exact) {
      const item = (await getItemInfo(found.exact.slug)) || found.exact.raw
      if (item) return { item, slug: found.exact.slug }
    }
  } catch (e) { /* segue como não encontrado */ }
  return null
}

/** Tenta variações comuns (primed/prime) antes de desistir. Usado pelo RAG e pelo !g. */
async function resolveItemSmart(raw) {
  if (!raw) return null
  const tries = []
  const base = String(raw).trim()
  tries.push(base)
  tries.push(base.replace(/\bprined\b/gi, 'primed'))
  tries.push(base.replace(/\bprime\b/gi, 'primed'))
  tries.push(base.replace(/\bprimed\b/gi, 'prime'))
  if (!/\s/.test(base) && /flow|continuity|pressure|reach|fury|chamber/i.test(base)) {
    tries.push('primed ' + base)
  }
  const seen = {}
  for (const t of tries) {
    const key = t.toLowerCase()
    if (!t || seen[key]) continue
    seen[key] = true
    try {
      const r = await resolveItem(t)
      if (r) return r
    } catch (e) {}
  }
  return null
}

const _topCache = new Map() // url -> { at, val }
const TOP_TTL = 30 * 1000

async function getTopOrders(slug, rank) {
  try {
    let url = 'https://api.warframe.market/v2/orders/item/' + slug + '/top'
    if (rank !== undefined && rank !== null) url += '?rank=' + rank
    const hit = _topCache.get(url)
    if (hit && Date.now() - hit.at < TOP_TTL) return hit.val
    const res = await wfmGet(url, { headers, timeout: 10000 })
    const sell = (res.data && res.data.data && res.data.data.sell) ? res.data.data.sell : []
    const buy = (res.data && res.data.data && res.data.data.buy) ? res.data.data.buy : []
    const val = { sell, buy }
    _topCache.set(url, { at: Date.now(), val })
    if (_topCache.size > 500) _topCache.clear()
    return val
  } catch (e) {
    return { sell: [], buy: [] }
  }
}

function calcStatsFromOrders(orders) {
  const prices = (orders || []).map((o) => o.platinum).filter((p) => p > 0)
  if (!prices.length) return null
  let sum = 0
  for (const p of prices) sum += p
  return { avg: (sum / prices.length).toFixed(1), min: Math.min(...prices), max: Math.max(...prices), count: prices.length }
}

function cheapestSell(orders) {
  const sells = (orders || []).filter((o) => {
    if (!(o.platinum > 0)) return false
    const status = (o.user && o.user.status) ? o.user.status : ''
    return status === 'ingame'
  })
  if (!sells.length) return null
  sells.sort((a, b) => a.platinum - b.platinum)
  return sells[0]
}

async function getAveragePrice(itemName) {
  try {
    const resolved = await resolveItem(itemName)
    if (!resolved) return await explainItemNotFound(itemName)
    const item = resolved.item
    const slug = resolved.slug
    const name = (item.i18n && item.i18n.en && item.i18n.en.name) ? item.i18n.en.name : itemName
    const maxRank = item.maxRank || 0
    let reply = '📊 *' + name + '* (PC)\n\n'

    // ===== Volume de vendas (90d / 48h) — inline, sem dependência externa =====
    let salesStats = null
    try {
      const statsRes = await wfmGet(
        'https://api.warframe.market/v1/items/' + slug + '/statistics',
        {
          timeout: 15000,
          headers: {
            'Platform': 'pc',
            'Language': 'en',
            'Accept': 'application/json',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Origin': 'https://warframe.market',
            'Referer': 'https://warframe.market/'
          }
        }
      )
      const payload = statsRes.data && statsRes.data.payload ? statsRes.data.payload : {}
      const closed = payload.statistics_closed || {}
      let vol48 = 0, vol90 = 0
      const h48 = closed['48hours'] || []
      const d90 = closed['90days'] || []
      for (const r of h48) vol48 += (r.volume || 0)
      for (const r of d90) vol90 += (r.volume || 0)
      salesStats = { vol48h: vol48, vol90d: vol90 }
    } catch (e) {
      console.error('volume stats:', e.message)
    }

    // ===== Preços =====
    if (maxRank > 0) {
      const rank0 = await getTopOrders(slug, 0)
      const rankMax = await getTopOrders(slug, maxRank)
      const stats0 = calcStatsFromOrders(rank0.sell)
      const statsMax = calcStatsFromOrders(rankMax.sell)
      reply += stats0
        ? '🔹 *Rank 0*\nMédia: *' + stats0.avg + 'p* | Min: ' + stats0.min + 'p\nOrdens: ' + stats0.count + '\n\n'
        : '🔹 *Rank 0*: Nenhuma ordem online\n\n'
      reply += statsMax
        ? '🔸 *Rank ' + maxRank + ' (Máximo)*\nMédia: *' + statsMax.avg + 'p* | Min: ' + statsMax.min + 'p\nOrdens: ' + statsMax.count
        : '🔸 *Rank ' + maxRank + '*: Nenhuma ordem online'
    } else {
      const orders = await getTopOrders(slug)
      const statsSell = calcStatsFromOrders(orders.sell)
      const statsBuy = calcStatsFromOrders(orders.buy)
      if (!statsSell && !statsBuy) return '❌ Nenhuma ordem online para *' + name + '*.'
      if (statsSell) reply += '🟢 *Vendendo (online)*\nMédia: *' + statsSell.avg + 'p*\nMin: ' + statsSell.min + 'p | Max: ' + statsSell.max + 'p\nOrdens: ' + statsSell.count + '\n\n'
      if (statsBuy) reply += '🔵 *Comprando (online)*\nMédia: *' + statsBuy.avg + 'p*\nMin: ' + statsBuy.min + 'p | Max: ' + statsBuy.max + 'p\nOrdens: ' + statsBuy.count
    }

    // ===== Volume de vendas no rodapé =====
    if (salesStats && (salesStats.vol90d || salesStats.vol48h)) {
      const v90 = salesStats.vol90d != null ? salesStats.vol90d.toLocaleString('pt-BR') : '—'
      const v48 = salesStats.vol48h != null ? salesStats.vol48h.toLocaleString('pt-BR') : '—'
      reply += '\n\n📈 *Volume de vendas*\n'
      reply += '• 90d: *' + v90 + '* vendas\n'
      reply += '• 48h: *' + v48 + '* vendas'
    }

    return reply.trim()
  } catch (err) {
    console.error(err.message)
    return '❌ Erro ao consultar preço.'
  }
}

async function getProfile(username) {
  try {
    const slug = toSlug(username)
    const res = await wfmGet('https://api.warframe.market/v2/user/' + slug, { headers, timeout: 10000 })
    const user = res.data && res.data.data ? res.data.data : null
    if (!user) return '❌ Jogador "' + username + '" não encontrado.'
    let sellCount = 0, buyCount = 0
    try {
      const ordersRes = await wfmGet('https://api.warframe.market/v2/orders/user/' + slug, { headers, timeout: 10000 })
      const orders = ordersRes.data && ordersRes.data.data ? ordersRes.data.data : []
      for (const o of orders) {
        if (o.type === 'sell') sellCount++
        if (o.type === 'buy') buyCount++
      }
    } catch (e) {}
    let achievementsText = 'Nenhum'
    try {
      const achRes = await wfmGet('https://api.warframe.market/v2/achievements/user/' + slug, { headers, timeout: 10000 })
      const achs = achRes.data && achRes.data.data ? achRes.data.data : []
      if (achs.length > 0) {
        achievementsText = achs.map((a) => (a.i18n && a.i18n.en && a.i18n.en.name) ? a.i18n.en.name : (a.slug || 'Achievement')).join(', ')
      }
    } catch (e) {}
    let statusEmoji = '⚫'
    if (user.status === 'online') statusEmoji = '🟢'
    if (user.status === 'ingame') statusEmoji = '🟡'
    let activityText = 'Nenhuma'
    if (user.activity) {
      const actType = user.activity.type || ''
      const actDetails = user.activity.details || ''
      if (actType && actType !== 'UNKNOWN' && actType !== 'unknown') {
        activityText = actType
        if (actDetails && actDetails !== 'unknown') activityText += ' — ' + actDetails
      } else if (actDetails && actDetails !== 'unknown') activityText = actDetails
    }
    let lastSeen = 'Desconhecido'
    if (user.lastSeen) {
      const d = new Date(user.lastSeen)
      lastSeen = d.toLocaleString('pt-BR')
      const diffMin = Math.floor((Date.now() - d.getTime()) / 60000)
      if (diffMin < 1) lastSeen += ' (agora)'
      else if (diffMin < 60) lastSeen += ' (há ' + diffMin + ' min)'
      else if (diffMin < 1440) lastSeen += ' (há ' + Math.floor(diffMin / 60) + ' h)'
      else lastSeen += ' (há ' + Math.floor(diffMin / 1440) + ' dias)'
    }
    let about = 'Nenhuma descrição'
    if (user.about) about = user.about.replace(/<[^>]+>/g, '').replace(/&hellip;/g, '...').replace(/&ldquo;|&rdquo;/g, '"').replace(/&amp;/g, '&').trim()
    const platform = (user.platform || 'pc').toUpperCase()
    const cross = user.crossplay ? 'Sim' : 'Não'
    const tier = user.tier ? user.tier.charAt(0).toUpperCase() + user.tier.slice(1) : 'Nenhum'
    let reply = statusEmoji + ' *' + user.ingameName + '*\n\n'
    reply += '📌 *Status:* ' + user.status + '\n'
    reply += '🎮 *Activity:* ' + activityText + '\n'
    reply += '💻 *Plataforma:* ' + platform + '\n'
    reply += '🔄 *Crossplay:* ' + cross + '\n'
    reply += '⭐ *Reputação:* ' + user.reputation + '\n'
    reply += '📈 *Mastery Rank:* ' + ((user.masteryRank != null) ? user.masteryRank : '?') + '\n'
    reply += '👑 *Tier:* ' + tier + '\n'
    reply += '🎭 *Role:* ' + (user.role || 'user') + '\n'
    reply += '🌐 *Locale:* ' + (user.locale || 'en') + '\n'
    reply += '🕒 *Last seen:* ' + lastSeen + '\n'
    reply += '📦 *Ordens:* ' + sellCount + ' venda | ' + buyCount + ' compra\n'
    reply += '🏅 *Achievements:* ' + achievementsText + '\n\n'
    reply += '📝 *Sobre:*\n' + about.slice(0, 400)
    if (about.length > 400) reply += '...'
    reply += '\n\n🔗 https://warframe.market/profile/' + (user.slug || slug)
    return reply
  } catch (err) {
    console.error(err.message)
    return '❌ Erro ao buscar perfil de "' + username + '".'
  }
}

async function getSetPrice(setName) {
  try {
    const slug = toSlug(setName).replace(/_set$/, '')
    const setSlug = slug + '_set'
    let data = null
    try {
      const res = await wfmGet('https://api.warframe.market/v2/item/' + setSlug + '/set', { headers, timeout: 10000 })
      data = res.data && res.data.data ? res.data.data : null
    } catch (e) {
      try {
        const res2 = await wfmGet('https://api.warframe.market/v2/item/' + toSlug(setName) + '/set', { headers, timeout: 10000 })
        data = res2.data && res2.data.data ? res2.data.data : null
      } catch (e2) {}
    }
    if (!data) return '❌ Set "' + setName + '" não encontrado.\nEx: !set hildryn prime'
    const items = data.items || (Array.isArray(data) ? data : [data])
    if (!items || !items.length) return '❌ Nenhuma parte encontrada para esse set.'
    let reply = '🧩 *Set — ' + setName + '*\n\n'
    let totalMin = 0, hasAll = true, setItem = null
    for (const it of items) {
      const itemSlug = it.slug || ''
      const itemName = (it.i18n && it.i18n.en && it.i18n.en.name) ? it.i18n.en.name : itemSlug
      const isSetRoot = it.setRoot === true || (itemSlug && itemSlug.indexOf('_set') !== -1)
      const orders = await getTopOrders(itemSlug)
      const stats = calcStatsFromOrders(orders.sell)
      if (isSetRoot) { setItem = { name: itemName, stats }; continue }
      if (stats) { reply += '• *' + itemName + '*\n  Min: *' + stats.min + 'p* | Média: ' + stats.avg + 'p\n'; totalMin += stats.min }
      else { reply += '• *' + itemName + '*\n  Sem ordens online\n'; hasAll = false }
      await new Promise((r) => setTimeout(r, 250))
    }
    reply += '\n────────────\n'
    reply += (hasAll && totalMin > 0) ? '💰 *Soma das partes (min):* ' + totalMin + 'p\n' : '💰 *Soma das partes:* incompleta (faltam ordens)\n'
    if (setItem) {
      if (setItem.stats) {
        reply += '📦 *Set completo:* *' + setItem.stats.min + 'p* (média ' + setItem.stats.avg + 'p)\n'
        if (hasAll && totalMin > 0) {
          const diff = setItem.stats.min - totalMin
          if (diff > 0) reply += '📉 Mais barato montar: *partes* (economia de ' + diff + 'p no set)'
          else if (diff < 0) reply += '📈 Mais barato comprar: *set completo* (economia de ' + Math.abs(diff) + 'p)'
          else reply += '⚖️ Preço igual entre partes e set'
        }
      } else reply += '📦 *Set completo:* sem ordens online'
    }
    return reply.trim()
  } catch (err) {
    console.error(err.message)
    return '❌ Erro ao buscar set.'
  }
}

async function getRelic(relicName) {
  const parts = String(relicName || '').trim().toLowerCase().replace(/\brelic\b/g, ' ').split(/[^a-z0-9]+/).filter(Boolean)
  const tiers = { lith: 'Lith', meso: 'Meso', neo: 'Neo', axi: 'Axi', requiem: 'Requiem' }
  const tier = tiers[parts[0]]
  const code = parts[1] ? parts[1].toUpperCase() : ''
  if (!tier || !code) {
    return '❌ Use o tier e o código da relíquia. Ex: !relic lith m3'
  }

  // A rota v1/items/{slug} do WFM foi desativada (404 até para lith_m3_relic).
  // Os drops vêm da tabela oficial parseada pelo WFCD/warframestat.
  const url = 'https://drops.warframestat.us/data/relics/' + tier + '/' + encodeURIComponent(code) + '.json'
  try {
    const res = await axios.get(url, { timeout: 10000, headers: { Accept: 'application/json' } })
    const rewards = res.data && res.data.rewards ? res.data.rewards : {}
    const intact = rewards.Intact || []
    const radiant = rewards.Radiant || []
    if (!intact.length) return '❌ Sem dados de drop para *' + tier + ' ' + code + '*.'

    const priceText = async (slug) => {
      const orders = await getTopOrders(slug)
      const stats = calcStatsFromOrders(orders.sell)
      return stats ? 'Min: *' + stats.min + 'p* | Média: ' + stats.avg + 'p' : 'sem ordens online'
    }
    const rewardSlug = (name) => String(name || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')

    let reply = '📦 *' + tier + ' ' + code + ' Relic*\n'
    reply += '💰 Relíquia: ' + await priceText(rewardSlug(tier + ' ' + code + ' relic')) + '\n\n'
    for (const drop of intact) {
      const rad = radiant.find((d) => d.itemName === drop.itemName)
      // A fonte rotula os comuns como "Uncommon"; a chance do Intact é a referência confiável.
      const rarity = drop.chance >= 20 ? 'Common' : drop.chance >= 5 ? 'Uncommon' : 'Rare'
      reply += '• *' + drop.itemName + '* (' + rarity + ') — ' + drop.chance + '%'
      if (rad) reply += ' → ' + rad.chance + '% radiante'
      reply += '\n  '
      if (/forma blueprint/i.test(drop.itemName)) {
        reply += 'não negociável'
      } else {
        let slug = rewardSlug(drop.itemName)
        let text = await priceText(slug)
        if (text === 'sem ordens online') {
          const resolved = await resolveItem(drop.itemName).catch(() => null)
          if (resolved && resolved.slug !== slug) text = await priceText(resolved.slug)
        }
        reply += text
      }
      reply += '\n'
    }
    return reply.trim()
  } catch (err) {
    const status = err.response && err.response.status
    console.error('getRelic', tier, code, status || err.message)
    if (status === 404) return '❌ Relíquia "' + relicName + '" não encontrada. Ex: !relic lith m3'
    return '⚠️ Não consegui consultar a relíquia agora. Tente de novo em instantes.'
  }
}

module.exports = {
  headers, WFM_HEADERS,
  getItemInfo, resolveItem, resolveItemSmart, explainItemNotFound,
  getTopOrders, calcStatsFromOrders, cheapestSell,
  getAveragePrice, getProfile, getSetPrice, getRelic
}
