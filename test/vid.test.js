const { test } = require('node:test')
const assert = require('node:assert')
const { extractUrl, platformOf } = require('../src/services/video/download')

test('extrai link do texto citado', () => {
  assert.equal(extractUrl('ve isso https://vt.tiktok.com/ZSGTjcuxj/ agora'), 'https://vt.tiktok.com/ZSGTjcuxj/')
  assert.equal(extractUrl('sem link'), null)
})

test('identifica plataforma', () => {
  assert.equal(platformOf('https://vt.tiktok.com/x/'), 'tiktok')
  assert.equal(platformOf('https://www.instagram.com/reel/x/'), 'instagram')
  assert.equal(platformOf('https://youtu.be/x'), 'youtube')
  assert.equal(platformOf('https://x.com/u/status/1'), 'x')
  assert.equal(platformOf('https://fb.watch/x'), 'facebook')
  assert.equal(platformOf('nao-e-url'), null)
})
