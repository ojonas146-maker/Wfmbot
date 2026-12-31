// src/commands/help.js —  !ajuda
const { register } = require('./router')

function getHelp() {
  return (
    '🤖 *COMANDOS DO BOT*\n' +
    '_`<obrigatório>` · `[opcional]`_\n\n' +

    '━━━━━━━━━━━━━━━━━\n' +
    '💰 *PREÇOS & ITENS*\n' +
    '━━━━━━━━━━━━━━━━━\n' +
    '📊 *!p <item>* — preço médio de venda\n' +
    '   Ex: `!p prime kavat`\n' +
    '🧩 *!set <nome>* — partes de um set + preço do conjunto\n' +
    '📦 *!relic <tier> <nome>* — drops de uma relíquia\n' +
    '   Ex: `!relic lith a1`\n' +
    '📍 *!drops <item>* — em qual missão/inimigo o item dropa\n' +
    '👤 *!perfil <nome>* — perfil de um jogador no warframe.market\n' +
    '🔫 *!riven <arma>* — preço oficial do riven (rolled/unrolled)\n' +
    '🏆 *!highest [cat] [pág]* — ranking dos itens mais caros do mercado\n' +
    '   Ex: `!highest` · `!highest 2` · `!highest 3 2`\n\n' +

    '━━━━━━━━━━━━━━━━━\n' +
    '🌍 *MUNDO ABERTO & EVENTOS*\n' +
    '━━━━━━━━━━━━━━━━━\n' +
    '🕳️ *!fissuras* — fissuras ativas · 🎯 *!fissfarm* — só Defesa/Extermínio\n' +
    '🎯 *!snipefornax* — avisa Sobrevivência Omnia em Fornax no Steel Path · *!fornaxsp* — consulta agora\n🎬 *!vid* — citando um link de vídeo (TikTok, Instagram, YouTube, X...), baixa e manda o vídeo no chat\n' +
    '🎯 *!sortie* — sortie do dia · 👑 *!archon* — Archon Hunt\n' +
    '🧪 *!archimedea* — Archimedea da semana\n' +
    '📅 *!eventos* · 📡 *!nightwave*\n' +
    '🌿 *!cetus* · ❄️ *!vallis* · ☣️ *!deimos* — ciclo dia/noite de cada um\n' +
    '♻️ *!ressurgencia* — evento Ressurgência\n' +
    '🛸 *!baro* — chegada e itens do Baro Ki\'Teer\n' +
    '📅 *!calendario* / *!1999*\n' +
    '🗺️ *!bounty cetus|fortuna|deimos* — bounties ativas do local\n' +
    '🌌 *!zariman* · 🧪 *!lab* · 🏙️ *!hex*\n' +
    '🗡️ *!incursao* — missões Steel Path do dia\n' +
    '🔥 *!descendia [2-5|all]* — status das Descendências\n' +
    '💰 *!plunder* — cofre nas próximas 5 rotações · *!snipeplunder* — avisa quando vier cofre pós-checkpoint\n' +
    '⚔️ *!invasoes* — invasões ativas\n' +
    '📜 *!acrithis* — loja semanal da Acrithis (Duviri)\n\n' +

    '━━━━━━━━━━━━━━━━━\n' +
    '⚔️ *ARBITRAGEM*\n' +
    '━━━━━━━━━━━━━━━━━\n' +
    '⚔️ *!arby* — arbitragem atual + tier da recompensa\n\n' +

    '━━━━━━━━━━━━━━━━━\n' +
    '🔫 *RIVENS*\n' +
    '━━━━━━━━━━━━━━━━━\n' +
    '📐 *!grade <link|id>* — cartão com a grade do riven (add `texto` p/ versão completa)\n' +
    '🖼️ *!grade* (legenda no print do riven ou respondendo a imagem) — lê o riven e gera o cartão\n' +
    '🎯 *!meta <arma>* / *!grol <arma>* — god roll / rolls must-have da arma\n' +
    '🏆 *!rivendb [N] [pop] [rolled|unrolled]* — ranking semanal de rivens\n' +
    '🎯 *!alertariven <arma> [stats] [meta] [grade S|+A] [max N] [2p|3p]*\n' +
    '   Sniper: te avisa só quando aparecer um roll bom, meta ou barato\n' +
    '   Ex: `!alertariven torid meta max 2500`\n' +
    '📖 *!rivenstats [stat]* — dicionário de stats/abreviações e como montar o !alertariven\n' +
    '📅 *!snipeweek [N] [pop|price] [max 900|auto]* — top da semana p/ flip\n' +
    '   Ex: `!snipeweek 20 max 900` · `!snipeweek 15 auto` · `!snipeweek clear`\n' +
    '📋 *!alertasriven* — lista seus alertas · ❌ *!delalertariven <id|all>*\n' +
    '💎 Detector automático de rivens roubados (compara com o top da semana)\n\n' +

    '━━━━━━━━━━━━━━━━━\n' +
    '🏪 *VENDEDORES / NPCs*\n' +
    '━━━━━━━━━━━━━━━━━\n' +
    '🏪 *!npc <vendedor> [MR] [filtros]* — o que ele vende: standing (R0 → Max) + preço no mercado\n' +
    '   Ex: `!npc little duck` · `!npc little duck 25` (dias de farm + melhor retorno por dia)\n' +
    '   Filtros: arcane · mod · tags · plasm · caro · barato · lucro · rapido (sem mercado)\n' +
    '   `!npc fortuna` mostra todos os vendedores da região · `!npc` lista todos\n\n' +
    '━━━━━━━━━━━━━━━━━\n' +
    '🧬 *KUVA LICH / SISTERS OF PARVOS*\n' +
    '━━━━━━━━━━━━━━━━━\n' +
    '🔎 *!lich <filtros>* — mostra agora os 3 mais baratos (cartão + /w pronto)\n' +
    '   Ex: `!lich hek toxin efemera max 400`\n' +
    '🎯 *!alertalich <arma> [elemento] [efemera] [dano 55] [quirk x] [max N]*\n' +
    '   Sniper: avisa quando aparecer a arma/efêmera que você quer, com compra direta\n' +
    '   Ex: `!alertalich lich cold efemera max 300` · `!alertalich tenet plinx dano 55 max 500`\n' +
    '📖 *!lichajuda* — armas, elementos, efêmeras e como montar o comando\n' +
    '📋 *!alertaslich* — lista seus alertas · ❌ *!delalertalich <id|all>*\n\n' +

    '━━━━━━━━━━━━━━━━━\n' +
    '🔔 *ALERTAS*\n' +
    '━━━━━━━━━━━━━━━━━\n' +
    '🔔 *!alerta <item> <=preço>* — avisa quando o item cair pra esse preço\n' +
    '   Ex: `!alerta prime kavat <=40`\n' +
    '📋 *!alertas* — lista seus alertas · ❌ *!delalerta <id|all>*\n' +
    '🔔 *!alertainvasao <item>* — avisa quando o item aparecer numa invasão\n' +
    '📋 *!alertasinvasao* · ❌ *!delalertainvasao <id|all>*\n' +
    '🎯 *!vendedores <item>* — quem vende, preço, status e última vez online\n' +
    '🎯 *!snipeperfil <nick> [item]* — avisa quando o vendedor entrar online\n' +
    '📋 *!snipesperfil* · ❌ *!delsnipeperfil <id|all>*\n\n' +

    '━━━━━━━━━━━━━━━━━\n' +
    '🧭 *BUILDS, FARM & CRAFT*\n' +
    '━━━━━━━━━━━━━━━━━\n' +
    '🛠️ *!builds <item>* — top builds da comunidade (Overframe.gg)\n' +
    '   Ex: `!builds wisp prime`\n' +
    '🗺️ *!farm <recurso1, recurso2, ...>* — melhores nodes p/ farmar vários recursos\n' +
    '   Ex: `!farm plastids, orokin cell`\n' +
    '🧭 *!sinergia* — cruza Nightwave com fissuras/invasões/sortie\n' +
    '🔬 *!simaris* — alvo de síntese de hoje + onde escanear\n' +
    '👾 *!spawn <inimigo>* — onde encontrar um inimigo específico\n' +
    '   Ex: `!spawn nox sp`\n' +
    '🛠️ *!receita <item>* — o que precisa pra craftar (componentes/credits/tempo)\n' +
    '📦 *!usadoem <recurso>* — em quais receitas esse recurso entra (seguro vender?)\n' +
    '🔐 *!vault <prime>* — vaulted? Varzia? farmável via relíquia agora?\n\n' +

    '━━━━━━━━━━━━━━━━━\n' +
    '🧠 *IA & UTILIDADES*\n' +
    '━━━━━━━━━━━━━━━━━\n' +
    '📜 *!i <item>* — informações detalhadas do item\n' +
    '🧠 *!g <pergunta>* — pergunta qualquer coisa pra IA do bot\n' +
    '🧹 *!limpar* — apaga seu histórico de conversa com a IA\n\n' +

    '❓ Precisar desse menu de novo? Manda *!ajuda*'
  )
}

register(/^!(ajuda|h|help)$/i, async ({ sock, from }) => {
  await sock.sendMessage(from, { text: getHelp() })
})

module.exports = { getHelp }
