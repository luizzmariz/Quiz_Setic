// Servidor do Bingo Setic
// Mesma base do Quiz Setic: Node.js + Express (arquivos estáticos) + ws (WebSocket)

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

if (PALAVRAS.length < PALAVRAS_POR_CARTELA) {
  console.error(`palavras.json precisa ter pelo menos ${PALAVRAS_POR_CARTELA} palavras diferentes.`);
  process.exit(1);
}

// ---------- Geração das cartelas ----------
// Cada cartela é uma combinação diferente de 9 palavras. Para ser justo,
// as palavras são distribuídas de forma equilibrada: cada palavra aparece
// em mais ou menos o mesmo número de cartelas.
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
    // embaralha a ordem de exibição dentro da cartela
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

// ---------- Estado (uma sala, um evento) ----------
const state = {
  pin: gerarPin(),
  status: 'lobby', // lobby | playing | drawing
  cartelas: gerarCartelas(MAX_JOGADORES),
  sorteadas: [], // palavras já sorteadas, em ordem
  sorteando: null, // palavra sendo animada agora
  vencedores: [], // [{ id, name, rodada }]
  players: new Map(), // id -> { name, cartela, cartelaNum, ws }
};

const hostSockets = new Set();

function send(ws, msg) {
  if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}
function broadcastPlayers(msg) {
  for (const p of state.players.values()) send(p.ws, msg);
}
function broadcastHosts(msg) {
  for (const ws of hostSockets) send(ws, msg);
}

const chaveCartela = (c) => [...c].sort().join('|');

// Próxima cartela livre: uma combinação que ninguém tem e um número que ninguém usa
function proximaCartelaLivre() {
  if (state.players.size >= MAX_JOGADORES) return null;
  const chavesUsadas = new Set([...state.players.values()].map((p) => chaveCartela(p.cartela)));
  const numsUsados = new Set([...state.players.values()].map((p) => p.cartelaNum));
  let cartela = state.cartelas.find((c) => !chavesUsadas.has(chaveCartela(c)));
  if (!cartela) {
    // todas as pré-geradas já estão em uso (pode acontecer depois de restaurações)
    cartela = gerarCartelas(MAX_JOGADORES * 2).find((c) => !chavesUsadas.has(chaveCartela(c)));
  }
  let num = 1;
  while (numsUsados.has(num)) num++;
  return { cartela, num };
}

// Recalcula quem completou a cartela e em qual rodada (usado ao desfazer e ao restaurar)
function recalcularVencedores() {
  const lista = [];
  for (const [id, p] of state.players.entries()) {
    const idx = p.cartela.map((w) => state.sorteadas.indexOf(w));
    if (idx.every((i) => i >= 0)) {
      lista.push({ id, name: p.name, cartelaNum: p.cartelaNum, rodada: Math.max(...idx) + 1 });
    }
  }
  state.vencedores = lista.sort((a, b) => a.rodada - b.rodada || a.cartelaNum - b.cartelaNum);
}

function marcadas(player) {
  return player.cartela.filter((p) => state.sorteadas.includes(p)).length;
}

function publicPlayerList() {
  return [...state.players.entries()]
    .map(([id, p]) => ({
      id,
      name: p.name,
      cartelaNum: p.cartelaNum,
      marcadas: marcadas(p),
      connected: !!(p.ws && p.ws.readyState === p.ws.OPEN),
    }))
    .sort((a, b) => b.marcadas - a.marcadas || a.cartelaNum - b.cartelaNum);
}

function hostSnapshot() {
  return {
    type: 'host:state',
    pin: state.pin,
    titulo: config.titulo,
    subtitulo: config.subtitulo,
    status: state.status,
    palavras: PALAVRAS,
    sorteadas: state.sorteadas,
    vencedores: state.vencedores,
    players: publicPlayerList(),
    maxJogadores: MAX_JOGADORES,
    palavrasPorCartela: PALAVRAS_POR_CARTELA,
  };
}

function playerSnapshot(id) {
  const p = state.players.get(id);
  return {
    type: 'player:state',
    playerId: id,
    name: p.name,
    titulo: config.titulo,
    status: state.status,
    cartela: p.cartela,
    cartelaNum: p.cartelaNum,
    sorteadas: state.sorteadas,
    ultima: state.sorteadas[state.sorteadas.length - 1] || null,
    bingo: state.vencedores.some((v) => v.id === id),
    vencedores: state.vencedores.map((v) => v.name),
  };
}

function broadcastHostState() {
  broadcastHosts(hostSnapshot());
}

// ---------- Fluxo ----------
function iniciar() {
  if (state.status !== 'lobby') return;
  state.status = 'playing';
  broadcastHostState();
  for (const id of state.players.keys()) send(state.players.get(id).ws, playerSnapshot(id));
}

function sortear() {
  if (state.status !== 'playing') return;
  const restantes = PALAVRAS.filter((p) => !state.sorteadas.includes(p));
  if (restantes.length === 0) return;
  const palavra = restantes[Math.floor(Math.random() * restantes.length)];
  state.status = 'drawing';
  state.sorteando = palavra;

  // O telão recebe a palavra final para montar a animação; os celulares só
  // ficam sabendo quando a animação termina.
  broadcastHosts({ type: 'draw:start', palavra, restantes, duracaoMs: TEMPO_ANIMACAO_MS });
  broadcastPlayers({ type: 'draw:start', restantes, duracaoMs: TEMPO_ANIMACAO_MS });

  setTimeout(() => concluirSorteio(palavra), TEMPO_ANIMACAO_MS);
}

function concluirSorteio(palavra) {
  if (state.sorteando !== palavra) return; // sorteio foi cancelado por um reinício
  state.sorteadas.push(palavra);
  state.sorteando = null;
  state.status = 'playing';

  const novosVencedores = [];
  for (const [id, p] of state.players.entries()) {
    const jaVenceu = state.vencedores.some((v) => v.id === id);
    if (!jaVenceu && marcadas(p) === p.cartela.length) {
      const v = { id, name: p.name, cartelaNum: p.cartelaNum, rodada: state.sorteadas.length };
      state.vencedores.push(v);
      novosVencedores.push(v);
    }
  }

  for (const [id, p] of state.players.entries()) {
    send(p.ws, {
      ...playerSnapshot(id),
      type: 'draw:result',
      palavra,
      tenho: p.cartela.includes(palavra),
      novosVencedores: novosVencedores.map((v) => v.name),
    });
  }
  broadcastHosts({ type: 'draw:result', palavra, novosVencedores });
  broadcastHostState();
}

function desfazerUltimo() {
  if (state.status !== 'playing' || state.sorteadas.length === 0) return;
  const rodada = state.sorteadas.length;
  state.sorteadas.pop();
  state.vencedores = state.vencedores.filter((v) => v.rodada < rodada);
  broadcastHostState();
  for (const id of state.players.keys()) send(state.players.get(id).ws, playerSnapshot(id));
}

function reiniciar({ novasCartelas } = {}) {
  state.status = 'lobby';
  state.sorteadas = [];
  state.sorteando = null;
  state.vencedores = [];
  if (novasCartelas) {
    state.cartelas = gerarCartelas(MAX_JOGADORES);
    let i = 0;
    for (const p of state.players.values()) {
      p.cartela = state.cartelas[i];
      p.cartelaNum = i + 1;
      i++;
    }
  }
  broadcastHostState();
  for (const id of state.players.keys()) send(state.players.get(id).ws, playerSnapshot(id));
}

// Se o servidor reiniciou no meio do jogo, o telão reenvia as palavras já sorteadas
function restaurarJogo(sorteadas) {
  if (state.status !== 'lobby' || state.sorteadas.length) return;
  state.sorteadas = [...new Set(sorteadas)].filter((w) => PALAVRAS.includes(w));
  state.status = 'playing';
  recalcularVencedores();
  broadcastHostState();
  for (const id of state.players.keys()) send(state.players.get(id).ws, playerSnapshot(id));
  console.log(`Jogo restaurado com ${state.sorteadas.length} palavras sorteadas.`);
}

// ---------- HTTP ----------
const app = express();
app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (req, res) => res.send('ok'));

const server = app.listen(PORT, () => {
  console.log('');
  console.log('========================================');
  console.log('  ' + (config.titulo || 'Bingo Setic'));
  console.log(`  ${PALAVRAS.length} palavras | ${state.cartelas.length} cartelas de ${PALAVRAS_POR_CARTELA}`);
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
        if (!livre) {
          return send(ws, { type: 'error', message: `A sala está cheia (${MAX_JOGADORES} cartelas já distribuídas).` });
        }
        const id = 'b_' + Math.random().toString(36).slice(2, 10);
        state.players.set(id, { name, cartela: livre.cartela, cartelaNum: livre.num, ws });
        ws.role = 'player';
        ws.playerId = id;
        send(ws, playerSnapshot(id));
        broadcastHostState();
        break;
      }

      case 'player:rejoin': {
        const p = state.players.get(msg.playerId);
        if (!p) return send(ws, { type: 'rejoin:fail' });
        p.ws = ws;
        ws.role = 'player';
        ws.playerId = msg.playerId;
        send(ws, playerSnapshot(msg.playerId));
        if (state.status === 'drawing') {
          const restantes = PALAVRAS.filter((w) => !state.sorteadas.includes(w));
          send(ws, { type: 'draw:start', restantes, duracaoMs: TEMPO_ANIMACAO_MS });
        }
        broadcastHostState();
        break;
      }

      case 'player:restore': {
        // O servidor reiniciou e esqueceu este jogador: o celular devolve a cartela que tinha
        const name = String(msg.name || '').trim().slice(0, 24);
        const cartela = Array.isArray(msg.cartela) ? msg.cartela.map(String) : [];
        const valida =
          name &&
          typeof msg.playerId === 'string' &&
          cartela.length === PALAVRAS_POR_CARTELA &&
          new Set(cartela).size === cartela.length &&
          cartela.every((w) => PALAVRAS.includes(w));
        const chave = valida ? chaveCartela(cartela) : null;
        const duplicada = valida && [...state.players.values()].some((p) => chaveCartela(p.cartela) === chave);
        if (!valida || duplicada || state.players.size >= MAX_JOGADORES || state.players.has(msg.playerId)) {
          return send(ws, { type: 'error', message: 'Não foi possível recuperar sua cartela, entre novamente.' });
        }
        const numsUsados = new Set([...state.players.values()].map((p) => p.cartelaNum));
        let num = Number(msg.cartelaNum);
        if (!Number.isInteger(num) || num < 1 || numsUsados.has(num)) {
          num = 1;
          while (numsUsados.has(num)) num++;
        }
        const id = msg.playerId.slice(0, 20);
        state.players.set(id, { name, cartela, cartelaNum: num, ws });
        ws.role = 'player';
        ws.playerId = id;
        if (state.sorteadas.length) recalcularVencedores();
        send(ws, playerSnapshot(id));
        broadcastHostState();
        break;
      }

      case 'ping':
        // sinal de vida: mantém a conexão (e o servidor gratuito) acordados
        break;

      case 'host:restore':
        if (hostSockets.has(ws) && Array.isArray(msg.sorteadas)) restaurarJogo(msg.sorteadas);
        break;

      case 'host:start':
        if (hostSockets.has(ws)) iniciar();
        break;
      case 'host:draw':
        if (hostSockets.has(ws)) sortear();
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
