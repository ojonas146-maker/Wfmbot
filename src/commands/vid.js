// src/commands/vid.js — !vid (ou /vid)
// Uso: responder/citar uma mensagem com link de video usando !vid,
// ou mandar !vid <link>. O bot reage com engrenagem, baixa e envia o
// video no chat, apagando o arquivo temporario logo em seguida.
const fs = require('fs')
const { register } = require('./router')
const { extractUrl, downloadVideo } = require('../services/video/download')

let busy = false // um download por vez (Railway: pouca RAM/disco)

function quotedText(msg) {
  const ctx = msg && msg.message && msg.message.extendedTextMessage && msg.message.extendedTextMessage.contextInfo
  const q = ctx && ctx.quotedMessage
  if (!q) return ''
  return q.conversation || (q.extendedTextMessage && q.extendedTextMessage.text) ||
    (q.imageMessage && q.imageMessage.caption) || (q.videoMessage && q.videoMessage.caption) || ''
}

register(/^!vid(?:\s+(.+))?$/i, async ({ sock, from, msg, match }) => {
  const url = extractUrl(match[1] || '') || extractUrl(quotedText(msg))
  if (!url) {
    await sock.sendMessage(from, { text: '🎬 Cite uma mensagem com link de vídeo usando `!vid`, ou mande `!vid <link>`.\nFunciona com TikTok, Instagram, YouTube, X, Facebook e outros.' })
    return
  }
  if (busy) {
    await sock.sendMessage(from, { text: '⏳ Já estou baixando um vídeo, tenta de novo em instantes.' })
    return
  }
  busy = true
  let dir = null
  try {
    await sock.sendMessage(from, { react: { text: '⚙️', key: msg.key } }).catch(() => {})
    const r = await downloadVideo(url)
    dir = r.dir
    const caption = r.title ? String(r.title).slice(0, 200) : undefined
    await sock.sendMessage(from, { video: fs.readFileSync(r.file), mimetype: 'video/mp4', caption }, { quoted: msg })
  } catch (e) {
    console.error('[vid]', url, e.message)
    await sock.sendMessage(from, { text: '❌ Não consegui baixar esse vídeo. O link pode ser privado, expirado ou a plataforma bloqueou o download.' })
  } finally {
    if (dir) fs.rmSync(dir, { recursive: true, force: true })
    busy = false
  }
})
