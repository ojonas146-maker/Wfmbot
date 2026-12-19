const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')

process.env.DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'wfmbot-fornax-'))
process.env.GROQ_API_KEY = process.env.GROQ_API_KEY || 'test-only'

const fornaxSnipe = require('../src/services/worldstate/fornaxSnipe')

const NOW = Date.parse('2026-12-19T12:30:00.000Z')

function mission(overrides = {}) {
  return {
    _id: { $oid: 'fornax-sp-1' },
    Activation: { $date: { $numberLong: String(NOW - 10 * 60 * 1000) } },
    Expiry: { $date: { $numberLong: String(NOW + 80 * 60 * 1000) } },
    Node: 'TauNode124',
    MissionType: 'MT_SURVIVAL',
    Modifier: 'VoidT6',
    Hard: true,
    ...overrides
  }
}

function worldState(activeMissions) {
  return {
    ActiveMissions: activeMissions,
    Alerts: [{
      MissionInfo: {
        location: 'TauNode124',
        missionType: 'MT_SURVIVAL'
      },
      Tag: 'LotusGift'
    }]
  }
}

test('filtro aceita somente Sobrevivência Omnia em Fornax no Steel Path e vigente', () => {
  const active = mission()
  const cases = [
    mission({ _id: { $oid: 'normal' }, Hard: false }),
    mission({ _id: { $oid: 'sem-hard' }, Hard: undefined }),
    mission({ _id: { $oid: 'expirada' }, Expiry: { $date: { $numberLong: String(NOW - 1) } } }),
    mission({ _id: { $oid: 'outro-node' }, Node: 'TauNode104' }),
    mission({ _id: { $oid: 'outro-tipo' }, MissionType: 'MT_VOID_CASCADE' }),
    mission({ _id: { $oid: 'outro-tier' }, Modifier: 'VoidT5' })
  ]

  assert.deepEqual(
    fornaxSnipe.findFornaxSteelPathSurvival(worldState([active, ...cases]), NOW),
    [active]
  )
  assert.deepEqual(fornaxSnipe.findFornaxSteelPathSurvival(worldState([]), NOW), [])
})

test('toggle é por conversa e off/status respeitam o alvo', () => {
  const group = '120363000000000000@g.us'
  const dm = '5511999999999@s.whatsapp.net'

  assert.equal(fornaxSnipe.isFornaxSnipeEnabled(group), false)
  assert.equal(fornaxSnipe.toggleFornaxSnipe(group, dm).enabled, true)
  assert.equal(fornaxSnipe.isFornaxSnipeEnabled(group), true)
  assert.equal(fornaxSnipe.isFornaxSnipeEnabled(dm), false)
  assert.equal(fornaxSnipe.disableFornaxSnipe(group), true)
  assert.equal(fornaxSnipe.disableFornaxSnipe(group), false)
})

test('check envia uma vez por fissura e deduplica nos ciclos seguintes', async () => {
  const target = 'grupo-dedupe@g.us'
  fornaxSnipe.toggleFornaxSnipe(target, 'dono@s.whatsapp.net')
  fornaxSnipe.resetFornaxSnipeCacheForTests()

  const sent = []
  const sock = {
    async sendMessage(jid, content) {
      sent.push({ jid, text: content.text })
    }
  }
  const options = {
    targetJid: target,
    now: NOW,
    force: true,
    fetchWorldState: async () => worldState([mission()])
  }

  assert.deepEqual(await fornaxSnipe.checkFornaxSnipeAlerts(sock, options), { sent: 1, active: 1 })
  assert.deepEqual(await fornaxSnipe.checkFornaxSnipeAlerts(sock, options), { sent: 0, active: 1 })
  assert.equal(sent.length, 1)
  assert.equal(sent[0].jid, target)
  assert.match(sent[0].text, /SNIPE DE FISSURA/)
  assert.match(sent[0].text, /Steel Path/)
  assert.match(sent[0].text, /Fornax/)
})

test('falha de envio não marca como avisado e o próximo ciclo tenta de novo', async () => {
  const target = 'grupo-retry@g.us'
  fornaxSnipe.toggleFornaxSnipe(target, 'dono@s.whatsapp.net')
  fornaxSnipe.resetFornaxSnipeCacheForTests()

  let attempts = 0
  const sent = []
  const sock = {
    async sendMessage(jid, content) {
      attempts++
      if (attempts === 1) throw new Error('falha simulada')
      sent.push({ jid, text: content.text })
    }
  }
  const options = {
    targetJid: target,
    now: NOW,
    force: true,
    fetchWorldState: async () => worldState([mission({ _id: { $oid: 'fornax-sp-retry' } })])
  }

  assert.deepEqual(await fornaxSnipe.checkFornaxSnipeAlerts(sock, options), { sent: 0, active: 1 })
  assert.deepEqual(await fornaxSnipe.checkFornaxSnipeAlerts(sock, options), { sent: 1, active: 1 })
  assert.equal(attempts, 2)
  assert.equal(sent.length, 1)
})

test('comandos registram toggle com check imediato, status, off e consulta', async () => {
  const original = {
    toggleFornaxSnipe: fornaxSnipe.toggleFornaxSnipe,
    checkFornaxSnipeAlerts: fornaxSnipe.checkFornaxSnipeAlerts,
    getFornaxSnipeStatusMessage: fornaxSnipe.getFornaxSnipeStatusMessage,
    disableFornaxSnipe: fornaxSnipe.disableFornaxSnipe,
    getFornaxSteelPathStatusMessage: fornaxSnipe.getFornaxSteelPathStatusMessage,
    isFornaxSnipeEnabled: fornaxSnipe.isFornaxSnipeEnabled
  }

  const calls = []
  fornaxSnipe.toggleFornaxSnipe = (from, senderJid) => {
    calls.push(['toggle', from, senderJid])
    return { enabled: true, message: 'ativado' }
  }
  fornaxSnipe.checkFornaxSnipeAlerts = async (_sock, options) => {
    calls.push(['check', options.targetJid])
  }
  fornaxSnipe.getFornaxSnipeStatusMessage = async (from) => 'status:' + from
  fornaxSnipe.disableFornaxSnipe = (from) => {
    calls.push(['off', from])
    return true
  }
  fornaxSnipe.getFornaxSteelPathStatusMessage = async () => 'consulta'
  fornaxSnipe.isFornaxSnipeEnabled = () => false

  try {
    const { route } = require('../src/commands/router')
    require('../src/commands/worldstate')

    const sent = []
    const sock = {
      async sendMessage(jid, content) {
        sent.push({ jid, text: content.text })
      }
    }
    const ctx = { sock, from: 'grupo@g.us', senderJid: 'pessoa@s.whatsapp.net', isAdmin: false }

    assert.equal(await route('!snipefornax', ctx), true)
    assert.equal(await route('!snipefornax status', ctx), true)
    assert.equal(await route('!snipefornax off', ctx), true)
    assert.equal(await route('!fornaxsp', ctx), true)

    assert.deepEqual(calls, [
      ['toggle', 'grupo@g.us', 'pessoa@s.whatsapp.net'],
      ['check', 'grupo@g.us'],
      ['off', 'grupo@g.us']
    ])
    assert.deepEqual(sent.map((item) => item.text), [
      'ativado',
      'status:grupo@g.us',
      '🔕 *SNIPE DE FORNAX DESATIVADO*\n\nNão vou mais avisar nesta conversa quando abrir Sobrevivência Omnia em Fornax no Steel Path.',
      'consulta'
    ])
  } finally {
    Object.assign(fornaxSnipe, original)
  }
})
