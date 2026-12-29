// !checkup — testa comandos não-admin (somente leitura) e envia JSON
const { register, route } = require('./router')
const TESTS = [
  '!ajuda','!p rhino prime set','!set rhino prime','!perfil apushka','!relic lith s20',
  '!vendedores solstice square stage scene','!snipesperfil','!alertas','!alertasriven','!alertaslich','!alertasinvasao',
  '!fissuras','!fissfarm','!fornaxsp','!sortie','!archon','!archimedea','!eventos','!nightwave',
  '!cetus','!vallis','!deimos','!ressurgencia','!baro','!invasoes','!arby','!sp','!calendario',
  '!zariman','!lab','!hex','!bounty cetus','!drops rhino prime','!acrithis','!incarnon',
  '!builds rhino prime','!farm orokin cell','!sinergia','!simaris','!spawn orokin cell',
  '!receita rhino prime','!usadoem orokin cell','!vault rhino prime','!npc','!lichajuda','!rivenstats',
  '!meta','!rivendb','!highest','!i rhino prime','!diag','!g oi'
]
let running = false
register(/^!(checkup|check-up)$/i, async ({ sock, from, senderJid, isAdmin }) => {
  if (running) { await sock.sendMessage(from, { text: '⏳ Check-up já rodando.' }); return }
  running = true
  await sock.sendMessage(from, { text: '🩺 Check-up iniciado: ' + TESTS.length + ' comandos. Pode levar alguns minutos.' })
  const results = []
  try {
    for (const cmd of TESTS) {
      const out = []
      const fakeSock = { sendMessage: async (jid, content) => { out.push(content && content.text ? String(content.text) : '[sem texto]'); return {} } }
      const t0 = Date.now()
      let status = 'ok', error = null
      try {
        const handled = await Promise.race([
          route(cmd, { sock: fakeSock, from, senderJid, isAdmin: false, msg: {} }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('timeout 45s')), 45000))
        ])
        if (!handled) status = 'sem_rota'
      } catch (e) { status = 'erro'; error = e.message }
      const text = out.join('\n---\n')
      if (status === 'ok' && (!text || /❌|erro/i.test(text.slice(0, 200)))) status = text ? 'resposta_erro' : 'vazio'
      results.push({ comando: cmd, status, ms: Date.now() - t0, erro: error, resposta: text.slice(0, 4000) })
    }
  } finally { running = false }
  const summary = {}
  for (const r of results) summary[r.status] = (summary[r.status] || 0) + 1
  const report = { geradoEm: new Date().toISOString(), total: results.length, resumo: summary, resultados: results }
  await sock.sendMessage(from, {
    document: Buffer.from(JSON.stringify(report, null, 2)),
    fileName: 'checkup-wfmbot.json', mimetype: 'application/json',
    caption: '🩺 Check-up: ' + JSON.stringify(summary)
  })
})
