// index.js — bootstrap do bot. Toda a lógica de domínio vive em src/;
// este arquivo só levanta o socket do WhatsApp e liga os comandos.
// require('./test-ws')


const fs = require('fs')
const path = require('path')
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys')
const pino = require('pino')

const env = require('./src/config/env')
const { isAdmin, getSenderJid, isUserMuted, canUseRivenSnipe } = require('./src/core/adminAuth')
const { loadAdminConfig } = require('./src/core/adminConfig')
const { adminState } = require('./src/core/adminState')
const { ensureArbyData } = require('./src/services/worldstate/arbitration')
const { setGlobalSock, initWfmSockets, sendToWfmMarket } = require('./src/services/wfm/statusChat')
const { runHighestUpdater } = require('./src/services/wfm/highest')
const { runAllChecks } = require('./src/jobs/scheduler')
const { route } = require('./src/commands/router')

// Registra todos os comandos (cada require só tem efeito colateral de chamar
// router.register(...) várias vezes — ver src/commands/router.js).
require('./src/commands/help')
require('./src/commands/ai')
require('./src/commands/price')
require('./src/commands/riven')
require('./src/commands/lich')
require('./src/commands/diag')
require('./src/commands/npc')
require('./src/commands/worldstate')
require('./src/commands/mcp')
require('./src/commands/admin')
require('./src/commands/vid')
require('./src/commands/checkup')


let globalSock = null
let retry = 0
let pairFails = 0 // pareamentos seguidos que expiraram sem concluir

// Marcador: existe enquanto um pareamento foi iniciado e ainda não concluiu.
// Se o processo reiniciar com ele presente, a sessão é lixo -> apaga e gera código novo.
const PENDING_FILE = path.join(env.DATA_ROOT, 'pairing_pending')
function setPending(v) {
  try {
    if (v) fs.writeFileSync(PENDING_FILE, String(Date.now()))
    else fs.rmSync(PENDING_FILE, { force: true })
  } catch (e) {}
}

function wipeAuth(why) {
  try {
    fs.rmSync(env.AUTH_DIR, { recursive: true, force: true })
    console.log(`🧹 auth_info apagado (${why}). Vai gerar um novo código de pareamento.`)
  } catch (e) {
    console.error('Falha ao apagar auth_info:', e.message)
  }
}

async function startBot() {
  // fecha o socket antigo (evita sockets/listeners acumulados a cada reconexão)
  if (globalSock) {
    try { globalSock.ev.removeAllListeners() } catch (e) {}
    try { globalSock.end(undefined) } catch (e) {}
    globalSock = null
  }

  const auth = await useMultiFileAuthState(env.AUTH_DIR)

  const opts = {
    auth: auth.state,
    logger: pino({ level: process.env.LOG_LEVEL || 'silent' })
  }
  try {
    const { version } = await fetchLatestBaileysVersion()
    opts.version = version
    console.log('[wa] versão do WhatsApp Web:', version.join('.'))
  } catch (e) {
    console.warn('[wa] não consegui buscar a versão mais nova, usando a padrão:', e.message)
  }

  const sock = makeWASocket(opts)
  let pairRequested = false // 1 código por socket: pedir outro invalida o anterior
  let pairingPending = false
  globalSock = sock
  setGlobalSock(sock)
  sock.ev.on('creds.update', auth.saveCreds)

  sock.ev.on('connection.update', async (update) => {
    // pede UM código por socket (o código vale enquanto a conexão viver, ~2 min).
    // Quando a conexão cai, o bot reabre e gera outro automaticamente.
    if (update.qr && !sock.authState.creds.registered && !pairRequested) {
      pairRequested = true
      try {
        const phone = String(env.BOT_PHONE || '').replace(/\D/g, '') // só dígitos, com DDI
        const code = await sock.requestPairingCode(phone)
        pairingPending = true
        setPending(true)
        console.log('\n==============================')
        console.log('CÓDIGO DE PAREAMENTO:', code)
        console.log('(número:', phone + ' — o código vale ~2 min; digite ele INTEIRO, sem pedir outro)')
        console.log('==============================\n')
      } catch (e) {
        pairRequested = false
        console.error('[pairing] falhou ao pedir código:', e.message)
      }
    }

    if (update.connection === 'open') {
      retry = 0
      pairFails = 0
      pairingPending = false
      setPending(false)
      console.log('✅ Bot conectado!')

      if (!global.wfmWsInit) {
        global.wfmWsInit = true
        initWfmSockets()
      }

      if (!global.alertInterval) {
        global.alertInterval = setInterval(() => {
          if (globalSock) {
            runAllChecks(globalSock).catch((e) => console.error('runAllChecks:', e.message))
          }
        }, env.CHECK_INTERVAL_MS)

        // Primeira passagem em 30s — pelo scheduler (com trava e cadência), não chamando
        // cada check solto como antes (isso rodava em paralelo com o ciclo normal).
        setTimeout(() => {
          if (globalSock) runAllChecks(globalSock).catch((e) => console.error('runAllChecks (1ª):', e.message))
        }, 30000)
      }

      // Highest em segundo plano: UMA vez por processo (antes rodava a cada reconexão) e só
      // 5 min depois do boot, pra não competir com os snipes logo na partida.
      if (!global.highestStarted) {
        global.highestStarted = true
        setTimeout(() => {
          runHighestUpdater().catch((e) => console.error('Highest updater:', e.message))
        }, 5 * 60 * 1000)
      }
    }

    if (update.connection === 'close') {
      const err = update.lastDisconnect && update.lastDisconnect.error
      const code = err && err.output && err.output.statusCode
      console.log(`[wa] conexão fechada. code=${code} msg=${err && err.message}`)

      // pareamento começou mas expirou/não concluiu: apaga a sessão pela metade
      // e gera código novo (515 = pareou com sucesso, não apagar!)
      if (pairingPending && code !== DisconnectReason.restartRequired) {
        pairingPending = false
        setPending(false)
        wipeAuth('pareamento expirou')
        retry = 0
        pairFails++
        // Sem ninguém digitando, o bot gerava código novo pra sempre. Muitos pedidos seguidos
        // podem fazer o WhatsApp restringir o número por um tempo -> pausa longa após 4 falhas.
        let waitPair = 3000
        if (pairFails >= 4) {
          waitPair = 30 * 60 * 1000
          pairFails = 0
          console.warn('⏸️ [pairing] 4 códigos expirados seguidos — pausando 30 min para não levar bloqueio do WhatsApp. Reinicie o deploy quando for digitar o código.')
        }
        setTimeout(() => startBot().catch((e) => console.error('startBot:', e.message)), waitPair)
        return
      }

      // sessão inválida/deslogada: apaga e gera novo código de pareamento
      if (code === DisconnectReason.loggedOut || code === DisconnectReason.badSession) {
        wipeAuth(`code ${code}`)
        retry = 0
        setTimeout(() => startBot().catch((e) => console.error('startBot:', e.message)), 15000)
        return
      }
      // normal logo após parear: reinicia na hora
      if (code === DisconnectReason.restartRequired) {
        retry = 0
        setTimeout(() => startBot().catch((e) => console.error('startBot:', e.message)), 500)
        return
      }
      // qualquer outro erro: espera com backoff (3s, 6s, 12s ... até 60s)
      retry++
      const wait = Math.min(60000, 3000 * Math.pow(2, Math.min(retry - 1, 5)))
      console.log(`[wa] reconectando em ${wait / 1000}s (tentativa ${retry})`)
      setTimeout(() => startBot().catch((e) => console.error('startBot:', e.message)), wait)
    }
  })


  sock.ev.on('messages.upsert', async (m) => {
    const msg = m.messages[0]
    if (!msg.message) return
    let text = (msg.message.conversation || (msg.message.extendedTextMessage && msg.message.extendedTextMessage.text) || (msg.message.imageMessage && msg.message.imageMessage.caption) || '').trim()
    const from = msg.key.remoteJid
    if (msg.key.fromMe) return
    if (text.startsWith('/')) text = '!' + text.slice(1)

    const senderJid = getSenderJid(msg)
    const isAdm = isAdmin(msg)

    // mute por usuário
    if (!isAdm && isUserMuted(senderJid)) return

    // mute global
    if (adminState.botMuted && !isAdm && !msg.key.fromMe) return

    // bloqueio de comandos específicos (não-admin)
    if (!isAdm && text.charAt(0) === '!') {
      const cfgBlock = loadAdminConfig()
      const cmdName = text.slice(1).split(/\s+/)[0].toLowerCase()
      if ((cfgBlock.blockedCommands || []).indexOf(cmdName) !== -1) {
        await sock.sendMessage(from, { text: '❌ Comando desativado pelo admin.' })
        return
      }
    }

    // trava snipe riven se desligado
    if (!isAdm && /^!(alertariven|snipeweek|alertasriven|delalertariven|alertalich|alertaslich|delalertalich)\b/i.test(text)) {
      if (!canUseRivenSnipe(senderJid, false)) {
        await sock.sendMessage(from, { text: '❌ Snipe de riven desativado pelo admin.' })
        return
      }
    }

    if (isAdm) adminState.commandsToday++

    // resposta citando notificação do WFM (admin, texto livre sem "!")
    if (isAdm && text.charAt(0) !== '!') {
      const wfmQuoted = msg.message.extendedTextMessage && msg.message.extendedTextMessage.contextInfo && msg.message.extendedTextMessage.contextInfo.quotedMessage
      if (wfmQuoted) {
        const wfmQText = wfmQuoted.conversation || (wfmQuoted.extendedTextMessage && wfmQuoted.extendedTextMessage.text) || ''
        const wfmChatIdMatch = wfmQText.match(/im\/chats\/([a-f0-9]{24})/i) || wfmQText.match(/chat_id:([a-f0-9]{24})/i)
        if (wfmChatIdMatch) {
          const wfmChatId = wfmChatIdMatch[1]
          await sock.sendMessage(from, { text: '⏳ Enviando resposta para o Warframe.market...' })
          const wfmSendResult = await sendToWfmMarket(wfmChatId, text)
          if (wfmSendResult.success) {
            await sock.sendMessage(from, { text: '✅ Resposta enviada ao comprador no Market!' })
          } else {
            await sock.sendMessage(from, { text: '❌ Erro ao enviar resposta: ' + wfmSendResult.error })
          }
          return
        }
        if (/Nova mensagem WFM/.test(wfmQText)) {
          await sock.sendMessage(from, { text: '⚠️ Não achei o chat_id nessa notificação. Cite a mensagem inteira do bot.' })
          return
        }
      }
    }

    if (!text.startsWith('!')) return // texto livre sem ser resposta de WFM: ignora

    const handled = await route(text, { sock, from, senderJid, isAdmin: isAdm, msg })
    // comando desconhecido: silêncio (comportamento igual ao original, que
    // simplesmente não tinha nenhum "else" no fim da cadeia de ifs)
    void handled
  })
}


async function boot() {
  // Defina RESET_AUTH=1 no Railway para apagar a sessão e gerar novo código.
  // Depois de parear, REMOVA essa variável.
  if (process.env.RESET_AUTH === '1') wipeAuth('RESET_AUTH=1')
  // processo reiniciou no meio de um pareamento que não terminou
  if (fs.existsSync(PENDING_FILE)) {
    wipeAuth('pareamento anterior não concluído')
    setPending(false)
  }

  try {
    await ensureArbyData()
    console.log('✅ Dados de Arbitragem/Incursões prontos.')
  } catch (e) {
    console.error('Aviso dados locais:', e.message)
  }
  await startBot()
}

boot().catch((e) => console.error('boot:', e))
