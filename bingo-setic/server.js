// Servidor do Bingo Setic
// Mesma base do Quiz Setic: Node.js + Express (arquivos estáticos) + ws (WebSocket)
//
// Regras extras (poderes):
// - Quem marca a primeira diagonal da cartela ganha UM poder (o poder pertence à cartela).
// - Poder "trocar": troca de cartela com outro jogador. Se a cartela recebida já tinha
//   diagonal marcada (poder pendente), esse poder se perde.
// - Poder "animal": uma palavra já sorteada da cartela do alvo vira galinha, porco ou vaca
//   (sorteado). Ela deixa de valer por 2 rodadas. Com animal na cartela não dá pra bater.
// - Palavra secreta (Fazendinha): só entra no sorteio quando existe animal em alguma
//   cartela. Quando sai, todos os animais vão embora.
//
// Marcação: cada jogador marca as próprias palavras (toque + confirmação). Ao marcar as 9,
// o BINGO é anunciado para todos e a partida para. O mestre vê quais marcações conferem
// e pode cancelar um bingo falso: as palavras marcadas que não saíram são desmarcadas e o
// jogo continua. Enquanto o bingo está na tela, outros jogadores ainda podem completar a
// cartela: aí vira EMPATE e o mestre desempata.
//
// O Node processa uma mensagem de cada vez, então dois jogadores usando poder no mesmo
// alvo ao mesmo tempo são tratados em sequência: cada ação é validada no momento em que
// é aplicada (o poder ainda está disponível? o alvo ainda existe? ainda não bateu?).

const path = require('path');
const fs = require('fs');
const express = require('express');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'palavras.json'), 'utf-8'));

const PALAVRAS = [...new Set((config.palavras || []).map((p) => String(p).trim()).filter(Boolean))];
const PALAVRAS_POR_CARTELA = config.palavrasPorCartela || 9;
const MAX_JOGADORES = config.maxJogadores || 50;
const TEMPO_ANIMACAO_MS = config.tempoAnimacaoMs || 4500;
const FAZ = String(config.palavraAnimal || 'Fazendinha').trim();
const RODADAS_ANIMAL = config.rodadasAnimal || 2;
const ANIMAIS = {
  galinha: { nome: 'galinha', emoji: '🐔', artigo: 'uma galinha', o: 'A galinha' },
  porco: { nome: 'porco', emoji: '🐷', artigo: 'um porco', o: 'O porco' },
  vaca: { nome: 'vaca', emoji: '🐮', artigo: 'uma vaca', o: 'A vaca' },
};
const DIAGONAIS = PALAVRAS_POR_CARTELA === 9 ? [[0, 4, 8], [2, 4, 6]] : [];

if (PALAVRAS.length < PALAVRAS_POR_CARTELA) {
  console.error(`palavras.json precisa ter pelo menos ${PALAVRAS_POR_CARTELA} palavras diferentes.`);
  process.exit(1);
}
if (PALAVRAS.includes(FAZ)) {
  console.error(`A palavra animal "${FAZ}" não pode estar também na lista de palavras.`);
  process.exit(1);
}

// ---------- Geração das cartelas ----------
function gerarCartelas(qtd) {
  const uso = new Map(PALAVRAS.map((p) => [p, 0]));
  const vistas = new Set();
  const cartelas = [];
  let tentativas = 0;
  while (cartelas.length < qtd && tentativas < qtd * 200) {
    tentativas++;
    const escolhidas = [...PALAVRAS]
      .map((p) => ({ p, peso: uso.get(p) + Math.random() * 1.5 }))
      .sort((a, b) => a.peso - b.peso)
      .slice(0, PALAVRAS_POR_CARTELA)
      .map((x) => x.p);
    const chave = [...escolhidas].sort().join('|');
    if (vistas.has(chave)) continue;
    vistas.add(chave);
    escolhidas.forEach((p) => uso.set(p, uso.get(p) + 1));
    for (let i = escolhidas.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [escolhidas[i], escolhidas[j]] = [escolhidas[j], escolhidas[i]];
    }
    cartelas.push(escolhidas);
  }
  return cartelas;
}

function gerarPin() {
  return String(Math.floor(100000 + Math.random() * 900000));
}
const sortear1 = (arr) => arr[Math.floor(Math.random() * arr.length)];
const clone = (o) => JSON.parse(JSON.stringify(o));

// ---------- Estado ----------
// card: { id, num, palavras[], poder: 'nenhum' | 'pendente' | 'usado', animais: [{ palavra, animal, rodadas }] }
// player: { name, cardId, ws }
const state = {
  pin: gerarPin(),
  status: 'lobby', // lobby | playing | drawing | ended
  partida: 1,
  campeoes: [], // [{ partida, name }] vencedores das partidas anteriores
  cartelas: gerarCartelas(MAX_JOGADORES),
  cards: new Map(),
  sorteadas: [], // em ordem; a palavra animal pode aparecer mais de uma vez
  sorteando: null,
  bingos: [], // pedidos de BINGO da partida, em ordem: [{ id, name, cartelaNum, rodada }]
  vencedorEscolhido: null, // id escolhido pelo mestre no desempate
  eventos: [], // mais recente primeiro
  historico: [], // fotos do estado antes de cada sorteio (para desfazer)
  players: new Map(),
};
let proximoCardId = 1;
// ids de jogadores removidos pelo "Resetar jogadores": não podem voltar com a cartela antiga
const removidos = new Set();

const hostSockets = new Set();

function send(ws, msg) {
  if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}
function broadcastHosts(msg) {
  for (const ws of hostSockets) send(ws, msg);
}

const chaveCartela = (c) => [...c].sort().join('|');
const cardDe = (playerId) => state.cards.get(state.players.get(playerId)?.cardId);
// "jaVenceu" = pediu BINGO nesta partida (o mestre ainda pode cancelar)
const jaVenceu = (playerId) => state.bingos.some((v) => v.id === playerId);
const sorteada = (w) => state.sorteadas.includes(w);
const temAnimalAtivo = () => [...state.players.values()].some((p) => state.cards.get(p.cardId).animais.length > 0);

function restantes() {
  const sorteadas = new Set(state.sorteadas);
  const lista = PALAVRAS.filter((w) => !sorteadas.has(w));
  if (temAnimalAtivo()) lista.push(FAZ);
  return lista;
}

// palavra que já saiu e não está coberta por bicho
function valida(card, w) {
  return sorteada(w) && !card.animais.some((a) => a.palavra === w);
}
// quantas palavras o jogador marcou E que conferem (o que o telão mostra como "certas")
function marcadas(card) {
  return card.marcadas.filter((w) => valida(card, w)).length;
}
// marcadas pelo jogador que ainda não saíram
function erradas(card) {
  return card.marcadas.filter((w) => !sorteada(w));
}
// diagonal só conta se o jogador marcou as 3 e elas realmente saíram
function temDiagonal(card) {
  return DIAGONAIS.some((d) => d.every((i) => card.marcadas.includes(card.palavras[i]) && valida(card, card.palavras[i])));
}
// o jogador marcou todas as palavras (certas ou não: quem confere é o mestre)
function todasMarcadas(card) {
  return card.palavras.every((w) => card.marcadas.includes(w));
}

function criarCard(palavras, num) {
  const card = { id: proximoCardId++, num, palavras, poder: 'nenhum', animais: [], marcadas: [] };
  state.cards.set(card.id, card);
  return card;
}

function proximaCartelaLivre() {
  if (state.players.size >= MAX_JOGADORES) return null;
  const emUso = [...state.players.values()].map((p) => state.cards.get(p.cardId));
  const chavesUsadas = new Set(emUso.map((c) => chaveCartela(c.palavras)));
  const numsUsados = new Set(emUso.map((c) => c.num));
  let palavras = state.cartelas.find((c) => !chavesUsadas.has(chaveCartela(c)));
  if (!palavras) palavras = gerarCartelas(MAX_JOGADORES * 2).find((c) => !chavesUsadas.has(chaveCartela(c)));
  let num = 1;
  while (numsUsados.has(num)) num++;
  return { palavras, num };
}

function evento(emoji, texto, destaque = false) {
  const e = { emoji, texto, t: Date.now() };
  state.eventos.unshift(e);
  state.eventos = state.eventos.slice(0, 30);
  if (destaque) broadcastHosts({ type: 'evento', ...e });
}

// ---------- Snapshots ----------
function publicPlayerList() {
  return [...state.players.entries()]
    .map(([id, p]) => {
      const c = state.cards.get(p.cardId);
      return {
        id,
        name: p.name,
        cartelaNum: c.num,
        marcadas: marcadas(c),
        marcou: c.marcadas.length,
        erradas: erradas(c).length,
        animais: c.animais.map((a) => ANIMAIS[a.animal].emoji),
        poder: c.poder,
        venceu: jaVenceu(id),
        connected: !!(p.ws && p.ws.readyState === p.ws.OPEN),
      };
    })
    .sort((a, b) => Number(b.venceu) - Number(a.venceu) || b.marcadas - a.marcadas || a.cartelaNum - b.cartelaNum);
}

function hostSnapshot() {
  return {
    type: 'host:state',
    pin: state.pin,
    titulo: config.titulo,
    subtitulo: config.subtitulo,
    status: state.status,
    partida: state.partida,
    resultado: resultadoHost(),
    campeoes: state.campeoes,
    palavras: PALAVRAS,
    palavraAnimal: FAZ,
    sorteadas: state.sorteadas,
    animalNaRoleta: temAnimalAtivo(),
    restantes: restantes().length,
    eventos: state.eventos.slice(0, 8),
    players: publicPlayerList(),
    maxJogadores: MAX_JOGADORES,
    palavrasPorCartela: PALAVRAS_POR_CARTELA,
  };
}

function alvosPara(playerId) {
  return [...state.players.entries()]
    .filter(([id]) => id !== playerId && !jaVenceu(id))
    .map(([id, p]) => {
      const c = state.cards.get(p.cardId);
      return {
        id,
        name: p.name,
        cartelaNum: c.num,
        marcadas: marcadas(c),
        podeAnimal: c.palavras.some((w) => valida(c, w)), // precisa ter palavra que já saiu
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

function playerSnapshot(id) {
  const p = state.players.get(id);
  const c = state.cards.get(p.cardId);
  const venceu = jaVenceu(id);
  const ultima = state.sorteadas[state.sorteadas.length - 1] || null;
  const poder = venceu && c.poder === 'pendente' ? 'usado' : c.poder;
  return {
    type: 'player:state',
    playerId: id,
    name: p.name,
    titulo: config.titulo,
    status: state.status,
    cartela: c.palavras,
    cartelaNum: c.num,
    poder: state.status === 'ended' ? 'usado' : poder,
    partida: state.partida,
    resultado: resultadoPara(id),
    animais: c.animais.map((a) => ({ ...a, emoji: ANIMAIS[a.animal].emoji })),
    marcadas: c.marcadas,
    sorteadas: state.sorteadas,
    ultima,
    ultimaEhAnimal: ultima === FAZ,
    bingo: venceu,
    alvos: poder === 'pendente' && (state.status === 'playing' || state.status === 'drawing') ? alvosPara(id) : [],
  };
}

function resultadoAtual() {
  const b = state.bingos;
  if (!b.length) return null;
  if (b.length === 1) return { tipo: 'vencedor', vencedor: b[0] };
  const escolhido = b.find((v) => v.id === state.vencedorEscolhido);
  if (escolhido) return { tipo: 'vencedor', vencedor: escolhido, desempate: true };
  return { tipo: 'empate', empatados: b };
}

// para o telão: cada pedido de bingo com o que confere e o que não confere
function resultadoHost() {
  const r = resultadoAtual();
  if (!r) return null;
  const info = (v) => {
    const c = cardDe(v.id);
    const errs = c ? erradas(c) : [];
    return { ...v, erradas: errs, confere: !!c && errs.length === 0 };
  };
  return {
    ...r,
    vencedor: r.vencedor ? info(r.vencedor) : undefined,
    pedidos: state.bingos.map(info),
  };
}

function resultadoPara(id) {
  const r = resultadoAtual();
  if (!r) return null;
  const nomes = state.bingos.map((v) => v.name);
  if (r.tipo === 'vencedor') {
    return { tipo: 'vencedor', nomes: [r.vencedor.name], euVenci: r.vencedor.id === id, pedi: jaVenceu(id), desempate: !!r.desempate, todos: nomes };
  }
  return { tipo: 'empate', nomes, euVenci: jaVenceu(id), pedi: jaVenceu(id) };
}

function broadcastHostState() {
  broadcastHosts(hostSnapshot());
}
function broadcastPlayersState(extra = () => ({})) {
  for (const id of state.players.keys()) {
    send(state.players.get(id).ws, { ...playerSnapshot(id), ...extra(id) });
  }
}
function broadcastTudo() {
  if (tudoAgendado) {
    clearTimeout(tudoAgendado);
    tudoAgendado = null;
  }
  broadcastHostState();
  broadcastPlayersState();
}
// Várias marcações/entradas no mesmo instante viram UMA atualização (a cada 60ms no máximo).
// Com 70 pessoas marcando juntas isso evita mandar o estado inteiro 70 vezes seguidas.
let tudoAgendado = null;
function agendarTudo() {
  if (tudoAgendado) return;
  tudoAgendado = setTimeout(() => {
    tudoAgendado = null;
    broadcastTudo();
  }, 60);
}

// Depois de qualquer mudança: quem completou uma diagonal (marcada e conferida) ganha poder
function verificarPoderes() {
  if (state.status !== 'playing' && state.status !== 'drawing') return;
  for (const [id, p] of state.players.entries()) {
    if (jaVenceu(id)) continue;
    const c = state.cards.get(p.cardId);
    if (c.poder === 'nenhum' && temDiagonal(c)) {
      c.poder = 'pendente';
      evento('⭐', `${p.name} marcou uma diagonal e ganhou um poder!`, true);
    }
  }
}

// ---------- Marcação e BINGO ----------
function marcarPalavra(playerId, palavra, marcar) {
  const p = state.players.get(playerId);
  if (!p) return;
  const c = state.cards.get(p.cardId);
  const erro = (message) => {
    send(p.ws, { type: 'poder:erro', message });
    send(p.ws, playerSnapshot(playerId)); // desfaz qualquer marcação otimista no celular
  };
  if (state.status === 'lobby') return erro('Espere o mestre começar a partida.');
  if (jaVenceu(playerId)) return erro('Seu BINGO está com o mestre para conferir.');
  if (!c.palavras.includes(palavra)) return erro('Essa palavra não está na sua cartela.');
  if (c.animais.some((a) => a.palavra === palavra)) return erro('Tem um bicho nessa palavra: espere ele ir embora.');

  const tem = c.marcadas.includes(palavra);
  if (marcar && !tem) c.marcadas.push(palavra);
  if (!marcar && tem) c.marcadas = c.marcadas.filter((w) => w !== palavra);

  verificarPoderes();
  if (marcar && todasMarcadas(c)) {
    pedirBingo(playerId);
    return broadcastTudo(); // BINGO vai na hora
  }
  agendarTudo();
}

// O jogador marcou as 9: o BINGO aparece para todo mundo e a partida para
function pedirBingo(playerId) {
  const p = state.players.get(playerId);
  const c = state.cards.get(p.cardId);
  state.bingos.push({ id: playerId, name: p.name, cartelaNum: c.num, rodada: state.sorteadas.length });
  state.status = 'ended';
  if (state.bingos.length === 1) {
    evento('🎉', `${p.name} gritou BINGO!`);
  } else {
    state.vencedorEscolhido = null;
    evento('⚖️', `${p.name} também completou: EMPATE entre ${state.bingos.map((v) => v.name).join(', ')}!`);
  }
  broadcastHosts({ type: 'bingo', id: playerId, name: p.name });
}

// O mestre cancela um bingo falso: desmarca o que não saiu e o jogo segue
function cancelarBingo(playerId) {
  if (state.status !== 'ended' || !jaVenceu(playerId)) return;
  state.bingos = state.bingos.filter((v) => v.id !== playerId);
  if (state.vencedorEscolhido === playerId || state.bingos.length < 2) state.vencedorEscolhido = null;
  const p = state.players.get(playerId);
  let errs = [];
  if (p) {
    const c = state.cards.get(p.cardId);
    errs = erradas(c);
    c.marcadas = c.marcadas.filter((w) => sorteada(w));
    send(p.ws, {
      type: 'poder:aviso',
      emoji: '❌',
      texto: errs.length
        ? `O mestre cancelou seu BINGO. Essas palavras ainda não saíram e foram desmarcadas: ${errs.join(', ')}.`
        : 'O mestre cancelou seu BINGO.',
    });
  }
  evento('❌', `O mestre cancelou o BINGO de ${p ? p.name : 'um jogador'}.`, true);
  if (!state.bingos.length) state.status = state.sorteando ? 'drawing' : 'playing';
  verificarPoderes();
  broadcastTudo();
}

// ---------- Fluxo ----------
function iniciar() {
  if (state.status !== 'lobby') return;
  state.status = 'playing';
  broadcastTudo();
}

function fotografar() {
  return clone({
    sorteadas: state.sorteadas,
    cards: [...state.cards.values()],
    donos: [...state.players.entries()].map(([id, p]) => [id, p.cardId]),
  });
}

// escolhida: palavra que o mestre clicou no quadro (opcional). Sem ela, sorteia.
function sortear(escolhida) {
  if (state.status !== 'playing') return;
  const lista = restantes();
  if (lista.length === 0) return;
  if (escolhida !== undefined && !lista.includes(escolhida)) return; // já saiu ou não vale agora
  const palavra = escolhida !== undefined ? escolhida : sortear1(lista);
  state.historico.push(fotografar());
  state.historico = state.historico.slice(-40);
  state.status = 'drawing';
  state.sorteando = palavra;

  broadcastHosts({ type: 'draw:start', palavra, restantes: lista, duracaoMs: TEMPO_ANIMACAO_MS });
  for (const p of state.players.values()) send(p.ws, { type: 'draw:start', restantes: lista, duracaoMs: TEMPO_ANIMACAO_MS });

  setTimeout(() => concluirSorteio(palavra), TEMPO_ANIMACAO_MS);
}

function concluirSorteio(palavra) {
  if (state.sorteando !== palavra) return;
  state.sorteadas.push(palavra);
  state.sorteando = null;
  // se alguém pediu BINGO durante a animação, a partida continua parada
  state.status = state.bingos.length ? 'ended' : 'playing';

  const donoDoCard = new Map([...state.players.values()].map((p) => [p.cardId, p]));
  // quando o bicho vai embora, a palavra volta como estava: marcada se estava marcada
  const devolver = (c, a) => {
    if (a.marcada && !c.marcadas.includes(a.palavra)) c.marcadas.push(a.palavra);
  };

  if (palavra === FAZ) {
    let total = 0;
    for (const c of state.cards.values()) {
      total += c.animais.length;
      c.animais.forEach((a) => devolver(c, a));
      c.animais = [];
    }
    evento('🐾', `${FAZ}! ${total === 1 ? 'O animal foi embora' : `Os ${total} animais foram embora`} e as palavras voltaram a valer.`, true);
  } else {
    // o tempo dos animais passa a cada rodada normal
    for (const c of state.cards.values()) {
      const ficam = [];
      for (const a of c.animais) {
        a.rodadas -= 1;
        if (a.rodadas > 0) {
          ficam.push(a);
        } else {
          devolver(c, a);
          const dono = donoDoCard.get(c.id);
          const bicho = ANIMAIS[a.animal];
          evento(bicho.emoji, `${bicho.o} de ${dono ? dono.name : 'alguém'} foi embora: "${a.palavra}" voltou a valer.`);
        }
      }
      c.animais = ficam;
    }
  }

  verificarPoderes();
  // a palavra que voltou marcada pode completar a cartela de alguém: aí é BINGO
  for (const [id, p] of state.players.entries()) {
    if (!jaVenceu(id) && todasMarcadas(state.cards.get(p.cardId))) pedirBingo(id);
  }

  broadcastPlayersState(() => ({ type: 'draw:result', palavra, ehAnimal: palavra === FAZ }));
  broadcastHosts({ type: 'draw:result', palavra, ehAnimal: palavra === FAZ });
  broadcastHostState();
}

function desempatar(id) {
  if (state.status !== 'ended' || state.bingos.length < 2) return;
  const v = state.bingos.find((x) => x.id === id);
  if (!v) return;
  state.vencedorEscolhido = id;
  evento('🏆', `${v.name} venceu o desempate!`);
  broadcastTudo();
}

function novaPartida() {
  const r = resultadoHost();
  if (!r || r.tipo !== 'vencedor' || !r.vencedor.confere) return; // bingo falso precisa ser cancelado antes
  state.campeoes.push({ partida: state.partida, name: r.vencedor.name });
  state.partida += 1;
  reiniciar({ novasCartelas: true });
}

function desfazerUltimo() {
  if (!['playing', 'ended'].includes(state.status) || state.sorteadas.length === 0 || state.historico.length === 0) return;
  if (state.status === 'ended') {
    // volta a partida para o meio do jogo
    state.bingos = [];
    state.vencedorEscolhido = null;
    state.status = 'playing';
  }
  const foto = state.historico.pop();
  state.sorteadas = foto.sorteadas;
  // as marcações são do jogador: ficam como estão (menos onde voltar a ter bicho)
  const marcasAtuais = new Map([...state.cards.values()].map((c) => [c.id, c.marcadas]));
  for (const c of foto.cards) {
    c.marcadas = (marcasAtuais.get(c.id) || c.marcadas || []).filter((w) => !c.animais.some((a) => a.palavra === w));
    state.cards.set(c.id, c);
  }
  for (const [id, cardId] of foto.donos) {
    const p = state.players.get(id);
    if (p) p.cardId = cardId;
  }
  evento('↩️', 'O mestre desfez a última rodada.');
  broadcastTudo();
}

function reiniciar({ novasCartelas } = {}) {
  state.status = 'lobby';
  state.bingos = [];
  state.vencedorEscolhido = null;
  state.sorteadas = [];
  state.sorteando = null;
  state.eventos = [];
  state.historico = [];
  if (novasCartelas) state.cartelas = gerarCartelas(MAX_JOGADORES);
  let i = 0;
  for (const p of state.players.values()) {
    const c = state.cards.get(p.cardId);
    if (novasCartelas) {
      c.palavras = state.cartelas[i];
      c.num = i + 1;
    }
    c.poder = 'nenhum';
    c.animais = [];
    c.marcadas = [];
    i++;
  }
  broadcastTudo();
}

// Tira todos os jogadores da sala e começa do zero (partida 1, cartelas e código novos)
function resetarJogadores() {
  for (const [id, p] of state.players.entries()) {
    removidos.add(id);
    if (p.ws) {
      p.ws.role = null;
      p.ws.playerId = null;
    }
  }
  const sockets = [...state.players.values()].map((p) => p.ws);
  state.players.clear();
  state.cards.clear();
  state.pin = gerarPin();
  state.partida = 1;
  state.campeoes = [];
  state.cartelas = gerarCartelas(MAX_JOGADORES);
  state.status = 'lobby';
  state.bingos = [];
  state.vencedorEscolhido = null;
  state.sorteadas = [];
  state.sorteando = null;
  state.eventos = [];
  state.historico = [];
  for (const ws of sockets) send(ws, { type: 'kicked', pin: state.pin });
  broadcastHostState();
  console.log(`Jogadores resetados (${sockets.length} removidos).`);
}

function restaurarJogo(sorteadas, partida) {
  if (state.status !== 'lobby' || state.sorteadas.length) return;
  if (Number.isInteger(partida) && partida > 0) state.partida = partida;
  const vistas = new Set();
  state.sorteadas = sorteadas
    .map(String)
    .filter((w) => w === FAZ || (PALAVRAS.includes(w) && !vistas.has(w) && vistas.add(w)));
  state.status = 'playing';
  broadcastTudo();
  console.log(`Jogo restaurado com ${state.sorteadas.length} palavras sorteadas.`);
}

// ---------- Poderes ----------
function usarPoder(playerId, acao, alvoId) {
  const eu = state.players.get(playerId);
  if (!eu) return;
  const erro = (message) => send(eu.ws, { type: 'poder:erro', message });

  if (state.status === 'lobby') return erro('O jogo ainda não começou.');
  if (state.status === 'ended') return erro('A partida já acabou.');
  const meuCard = state.cards.get(eu.cardId);
  if (meuCard.poder !== 'pendente' || jaVenceu(playerId)) {
    erro('Seu poder não está mais disponível.');
    return send(eu.ws, playerSnapshot(playerId));
  }
  const alvo = state.players.get(alvoId);
  if (!alvo || alvoId === playerId) return erro('Esse jogador não está mais disponível. Escolha outro.');
  if (jaVenceu(alvoId)) return erro(`${alvo.name} já bateu o bingo. Escolha outro jogador.`);
  const cardAlvo = state.cards.get(alvo.cardId);

  if (acao === 'trocar') {
    // a cartela que eu recebo já teve a diagonal feita? então não vem com poder novo
    const recebidaSemPoder = cardAlvo.poder !== 'nenhum';
    // o poder guardado é de quem desbloqueou: o alvo continua com ele na cartela nova
    const alvoGuardava = cardAlvo.poder === 'pendente';
    meuCard.poder = alvoGuardava ? 'pendente' : 'usado'; // vai para o alvo
    if (alvoGuardava) cardAlvo.poder = 'usado'; // vem para mim, já sem poder
    [eu.cardId, alvo.cardId] = [alvo.cardId, eu.cardId];
    evento('🔄', `${eu.name} trocou de cartela com ${alvo.name}!`, true);
    send(eu.ws, {
      type: 'poder:aviso',
      emoji: '🔄',
      texto: `Você agora está com a cartela de ${alvo.name}.` + (recebidaSemPoder ? ' Ela já teve a diagonal feita, então não vem com poder.' : ''),
    });
    send(alvo.ws, {
      type: 'poder:aviso',
      emoji: '🔄',
      texto: `${eu.name} trocou de cartela com você!` + (alvoGuardava ? ' Seu poder continua guardado: use quando quiser.' : ''),
    });
  } else if (acao === 'animal') {
    // uma palavra da cartela dele que já saiu (de preferência uma que ele já marcou)
    const opcoes = cardAlvo.palavras.filter((w) => valida(cardAlvo, w));
    if (!opcoes.length) return erro(`Nenhuma palavra da cartela de ${alvo.name} saiu ainda. Escolha outro.`);
    const marcadasDele = opcoes.filter((w) => cardAlvo.marcadas.includes(w));
    const palavra = sortear1(marcadasDele.length ? marcadasDele : opcoes);
    const animal = sortear1(Object.keys(ANIMAIS));
    const bicho = ANIMAIS[animal];
    // o bicho cobre a palavra; guarda se ela estava marcada para devolver igual depois
    cardAlvo.animais.push({ palavra, animal, rodadas: RODADAS_ANIMAL, marcada: cardAlvo.marcadas.includes(palavra) });
    cardAlvo.marcadas = cardAlvo.marcadas.filter((w) => w !== palavra);
    meuCard.poder = 'usado';
    evento(bicho.emoji, `${eu.name} transformou "${palavra}" de ${alvo.name} em ${bicho.artigo}!`, true);
    send(eu.ws, { type: 'poder:aviso', emoji: bicho.emoji, texto: `"${palavra}" de ${alvo.name} virou ${bicho.artigo}!` });
    send(alvo.ws, {
      type: 'poder:aviso',
      emoji: bicho.emoji,
      texto: `${eu.name} transformou sua palavra "${palavra}" em ${bicho.artigo}! Ela volta como estava quando o bicho for embora (${RODADAS_ANIMAL} rodadas, ou antes se sair a palavra secreta).`,
    });
  } else {
    return erro('Poder desconhecido.');
  }

  verificarPoderes();
  broadcastTudo();
}

// ---------- HTTP ----------
const app = express();
app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (req, res) => res.send('ok'));

const server = app.listen(PORT, () => {
  console.log('');
  console.log('========================================');
  console.log('  ' + (config.titulo || 'Bingo Setic'));
  console.log(`  ${PALAVRAS.length} palavras + "${FAZ}" | ${state.cartelas.length} cartelas de ${PALAVRAS_POR_CARTELA}`);
  console.log('  Servidor rodando em http://localhost:' + PORT);
  console.log('  Tela do mestre (telão): http://localhost:' + PORT + '/host.html');
  console.log('  Entrada dos jogadores:  http://localhost:' + PORT + '/');
  console.log('========================================');
  console.log('');
});

// ---------- WebSocket ----------
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  ws.role = null;
  ws.playerId = null;
  send(ws, { type: 'connected', pin: state.pin, titulo: config.titulo, subtitulo: config.subtitulo, status: state.status });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    switch (msg.type) {
      case 'host:hello':
        ws.role = 'host';
        hostSockets.add(ws);
        send(ws, hostSnapshot());
        break;

      case 'player:join': {
        const name = String(msg.name || '').trim().slice(0, 24);
        if (!name) return send(ws, { type: 'error', message: 'Digite um nome válido.' });
        const livre = proximaCartelaLivre();
        if (!livre) return send(ws, { type: 'error', message: `A sala está cheia (${MAX_JOGADORES} cartelas já distribuídas).` });
        const id = 'b_' + Math.random().toString(36).slice(2, 10);
        const card = criarCard(livre.palavras, livre.num);
        state.players.set(id, { name, cardId: card.id, ws });
        ws.role = 'player';
        ws.playerId = id;
        agendarTudo(); // quem está com poder precisa ver o novo jogador na lista
        break;
      }

      case 'player:rejoin': {
        if (removidos.has(msg.playerId)) return send(ws, { type: 'kicked', pin: state.pin });
        const p = state.players.get(msg.playerId);
        if (!p) return send(ws, { type: 'rejoin:fail' });
        p.ws = ws;
        ws.role = 'player';
        ws.playerId = msg.playerId;
        send(ws, playerSnapshot(msg.playerId));
        if (state.status === 'drawing') send(ws, { type: 'draw:start', restantes: restantes(), duracaoMs: TEMPO_ANIMACAO_MS });
        broadcastHostState();
        break;
      }

      case 'player:restore': {
        // O servidor reiniciou e esqueceu este jogador: o celular devolve a cartela que tinha
        if (removidos.has(msg.playerId)) return send(ws, { type: 'kicked', pin: state.pin });
        const name = String(msg.name || '').trim().slice(0, 24);
        const palavras = Array.isArray(msg.cartela) ? msg.cartela.map(String) : [];
        const ok =
          name &&
          typeof msg.playerId === 'string' &&
          palavras.length === PALAVRAS_POR_CARTELA &&
          new Set(palavras).size === palavras.length &&
          palavras.every((w) => PALAVRAS.includes(w));
        const chave = ok ? chaveCartela(palavras) : null;
        const duplicada =
          ok && [...state.players.values()].some((p) => chaveCartela(state.cards.get(p.cardId).palavras) === chave);
        if (!ok || duplicada || state.players.size >= MAX_JOGADORES || state.players.has(msg.playerId)) {
          return send(ws, { type: 'error', message: 'Não foi possível recuperar sua cartela, entre novamente.' });
        }
        const numsUsados = new Set([...state.players.values()].map((p) => state.cards.get(p.cardId).num));
        let num = Number(msg.cartelaNum);
        if (!Number.isInteger(num) || num < 1 || numsUsados.has(num)) {
          num = 1;
          while (numsUsados.has(num)) num++;
        }
        const card = criarCard(palavras, num);
        if (['nenhum', 'pendente', 'usado'].includes(msg.poder)) card.poder = msg.poder;
        if (Array.isArray(msg.animais)) {
          card.animais = msg.animais
            .filter((a) => a && palavras.includes(a.palavra) && ANIMAIS[a.animal])
            .map((a) => ({
              palavra: a.palavra,
              animal: a.animal,
              rodadas: Math.min(RODADAS_ANIMAL, Math.max(1, Number(a.rodadas) || 1)),
              marcada: !!a.marcada,
            }));
        }
        if (Array.isArray(msg.marcadas)) {
          card.marcadas = [...new Set(msg.marcadas.map(String))].filter(
            (w) => palavras.includes(w) && !card.animais.some((a) => a.palavra === w)
          );
        }
        const id = msg.playerId.slice(0, 20);
        state.players.set(id, { name, cardId: card.id, ws });
        ws.role = 'player';
        ws.playerId = id;
        broadcastTudo();
        break;
      }

      case 'player:marcar':
        if (ws.playerId && typeof msg.palavra === 'string') marcarPalavra(ws.playerId, msg.palavra, msg.marcar !== false);
        break;

      case 'player:poder':
        if (ws.playerId) usarPoder(ws.playerId, msg.acao, msg.alvoId);
        break;

      case 'ping':
        // sinal de vida: mantém a conexão (e o servidor gratuito) acordados
        break;

      case 'host:restore':
        if (hostSockets.has(ws) && Array.isArray(msg.sorteadas)) restaurarJogo(msg.sorteadas, msg.partida);
        break;
      case 'host:kickall':
        if (hostSockets.has(ws)) resetarJogadores();
        break;
      case 'host:newgame':
        // só depois que existe um vencedor definido (empate precisa ser desempatado antes)
        if (hostSockets.has(ws) && state.status === 'ended') novaPartida();
        break;
      case 'host:cancelbingo':
        if (hostSockets.has(ws)) cancelarBingo(msg.id);
        break;
      case 'host:tiebreak':
        if (hostSockets.has(ws)) desempatar(msg.id);
        break;
      case 'host:start':
        if (hostSockets.has(ws)) iniciar();
        break;
      case 'host:draw':
        if (hostSockets.has(ws)) sortear(typeof msg.palavra === 'string' ? msg.palavra : undefined);
        break;
      case 'host:undo':
        if (hostSockets.has(ws)) desfazerUltimo();
        break;
      case 'host:restart':
        if (hostSockets.has(ws)) reiniciar({ novasCartelas: !!msg.novasCartelas });
        break;
      default:
        break;
    }
  });

  ws.on('close', () => {
    if (ws.role === 'host') hostSockets.delete(ws);
    if (ws.role === 'player') broadcastHostState();
  });
});
