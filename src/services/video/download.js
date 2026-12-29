// src/services/video/download.js
// Baixa video de link (TikTok, Instagram, YouTube, X/Twitter, Facebook, etc.)
// Rota principal: yt-dlp (binario via youtube-dl-exec). Fallback TikTok: API tikwm.
// Arquivo vai pra pasta temporaria e quem chama apaga depois de enviar.
const fs = require('fs')
const os = require('os')
const path = require('path')
const axios = require('axios')
const { execFile } = require('child_process')

const MAX_BYTES = 50 * 1024 * 1024 // teto de seguranca p/ envio no WhatsApp

const URL_RE = /https?:\/\/[^\s<>"']+/i

function extractUrl(text) {
  const m = String(text || '').match(URL_RE)
  return m ? m[0].replace(/[),.!?]+$/, '') : null
}

function platformOf(url) {
  try {
    const h = new URL(url).hostname.replace(/^www\./, '')
    if (/(^|\.)tiktok\.com$/.test(h)) return 'tiktok'
    if (/(^|\.)instagram\.com$/.test(h)) return 'instagram'
    if (/(^|\.)(youtube\.com|youtu\.be)$/.test(h)) return 'youtube'
    if (/(^|\.)(twitter\.com|x\.com)$/.test(h)) return 'x'
    if (/(^|\.)(facebook\.com|fb\.watch)$/.test(h)) return 'facebook'
    if (/(^|\.)(reddit\.com|redd\.it)$/.test(h)) return 'reddit'
    if (/(^|\.)twitch\.tv$/.test(h)) return 'twitch'
    return 'outro'
  } catch { return null }
}

async function downloadToFile(url, dest) {
  const res = await axios.get(url, {
    responseType: 'stream', timeout: 120000, maxRedirects: 5,
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
  })
  let total = 0
  await new Promise((resolve, reject) => {
    const ws = fs.createWriteStream(dest)
    res.data.on('data', (c) => {
      total += c.length
      if (total > MAX_BYTES) { res.data.destroy(); ws.destroy(); reject(new Error('video maior que 50MB')) }
    })
    res.data.on('error', reject)
    ws.on('error', reject)
    ws.on('finish', resolve)
    res.data.pipe(ws)
  })
  return total
}

async function viaTikwm(url, dest) {
  const { data } = await axios.get('https://www.tikwm.com/api/', {
    params: { url }, timeout: 30000,
    headers: { 'User-Agent': 'Mozilla/5.0' }
  })
  const play = data && data.data && (data.data.play || data.data.wmplay)
  if (!play) throw new Error('tikwm nao retornou o video')
  await downloadToFile(play, dest)
  return { title: (data.data && data.data.title) || '' }
}

async function viaYtDlp(url, dir) {
  const youtubedl = require('youtube-dl-exec')
  const out = path.join(dir, 'video.%(ext)s')
  await youtubedl(url, {
    output: out,
    format: 'best[height<=720][ext=mp4]/best[ext=mp4]/best',
    maxFilesize: '50M',
    noPlaylist: true,
    noWarnings: true,
    socketTimeout: 30,
    retries: 2
  }, { timeout: 180000 })
  const file = fs.readdirSync(dir).map((f) => path.join(dir, f)).find((f) => fs.statSync(f).size > 0)
  if (!file) throw new Error('yt-dlp nao gerou arquivo')
  return file
}

function youtubeId(url) {
  try {
    const u = new URL(url)
    if (u.hostname.replace(/^www\./, '') === 'youtu.be') return u.pathname.slice(1).split('/')[0] || null
    if (u.searchParams.get('v')) return u.searchParams.get('v')
    const m = u.pathname.match(/\/(?:shorts|live|embed)\/([\w-]{6,})/)
    return m ? m[1] : null
  } catch { return null }
}

// YouTube bloqueia IP de datacenter (Railway) no yt-dlp com "Sign in to
// confirm you're not a bot". Reserva: instancias publicas do Invidious,
// que entregam os streams direto. Lista buscada na hora, com reserva fixa.
async function viaInvidious(url, dir) {
  const id = youtubeId(url)
  if (!id) throw new Error('id do youtube nao encontrado')
  let bases = ['https://yt.chocolatemoo53.com']
  try {
    const { data } = await axios.get('https://api.invidious.io/instances.json?sort_by=type,users', { timeout: 15000 })
    const https = data.filter(([, i]) => i && i.type === 'https' && i.api).map(([n]) => 'https://' + n)
    bases = [...new Set([...https, ...bases])]
  } catch { /* usa a reserva fixa */ }
  let lastErr = null
  for (const base of bases.slice(0, 5)) {
    try {
      const { data } = await axios.get(base + '/api/v1/videos/' + id + '?local=true', {
        timeout: 30000, headers: { 'User-Agent': 'Mozilla/5.0' }
      })
      const dest = path.join(dir, 'video.mp4')
      const muxed = (data.formatStreams || []).filter((f) => f.url)
      if (muxed.length) {
        await downloadToFile(muxed[muxed.length - 1].url, dest)
        return { file: dest, title: data.title || '' }
      }
      const altura = (f) => Number(f.height || parseInt(f.qualityLabel) || 9999)
      const vids = (data.adaptiveFormats || []).filter((f) => f.url && /^video\/mp4/.test(f.type || '') && altura(f) <= 720)
      const auds = (data.adaptiveFormats || []).filter((f) => f.url && /^audio\/mp4/.test(f.type || ''))
      if (!vids.length || !auds.length) throw new Error('invidious sem stream mp4')
      vids.sort((a, b) => altura(b) - altura(a) || Number(b.bitrate || 0) - Number(a.bitrate || 0))
      auds.sort((a, b) => Number(b.bitrate || 0) - Number(a.bitrate || 0))
      const vFile = path.join(dir, 'v.mp4'); const aFile = path.join(dir, 'a.m4a')
      await downloadToFile(vids[0].url, vFile)
      await downloadToFile(auds[0].url, aFile)
      const ffmpeg = require('ffmpeg-static')
      await new Promise((resolve, reject) => {
        execFile(ffmpeg, ['-y', '-i', vFile, '-i', aFile, '-c', 'copy', '-movflags', '+faststart', dest],
          { timeout: 120000 }, (e) => (e ? reject(e) : resolve()))
      })
      fs.rmSync(vFile, { force: true }); fs.rmSync(aFile, { force: true })
      if (!fs.existsSync(dest) || !fs.statSync(dest).size) throw new Error('ffmpeg nao gerou arquivo')
      return { file: dest, title: data.title || '' }
    } catch (e) { lastErr = e }
  }
  throw lastErr || new Error('invidious falhou')
}

// Retorna { file, dir, title, platform }. Quem chama DEVE apagar dir depois.
async function downloadVideo(url) {
  const platform = platformOf(url)
  if (!platform) throw new Error('link invalido')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wfmbot-vid-'))
  try {
    if (platform === 'tiktok') {
      try {
        const dest = path.join(dir, 'video.mp4')
        const { title } = await viaTikwm(url, dest)
        return { file: dest, dir, title, platform }
      } catch (e) { /* cai pro yt-dlp */ }
    }
    try {
      const file = await viaYtDlp(url, dir)
      return { file, dir, title: '', platform }
    } catch (e) {
      if (platform !== 'youtube') throw e
      const r = await viaInvidious(url, dir)
      return { file: r.file, dir, title: r.title, platform }
    }
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true })
    throw e
  }
}

module.exports = { extractUrl, platformOf, downloadVideo, youtubeId, MAX_BYTES }
