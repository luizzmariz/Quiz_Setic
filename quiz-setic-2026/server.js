// Servidor do Quiz Especial - Pais Tech Setic 2026
// Node.js + Express (arquivos estáticos) + ws (WebSocket em tempo real)

const path = require('path');
const fs = require('fs');
const express = require('express');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const QUESTIONS_PATH = path.join(__dirname, 'questions.json');

const quizData = JSON.parse(fs.readFileSync(QUESTIONS_PATH, 'utf-8'));

// Achata todas as perguntas de todas as etapas em uma única sequência ordenada,
// mantendo a referência de qual etapa cada uma pertence.
const flatQuestions = [];
quizData.etapas.forEach((etapa, etapaIndex) => {
  etapa.perguntas.forEach((pergunta, perguntaIndex) => {
    flatQuestions.push({
      ...pergunta,
      etapaId: etapa.id,
      etapaNome: etapa.nome,
      etapaInstrucao: etapa.instrucao,
      etapaIndex,
      perguntaIndexNaEtapa: perguntaIndex,
    });
  });
});

function gerarPin() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

// ---------- Estado do jogo (uma única sala, um único evento) ----------
const state = {
  pin: gerarPin(),
  status: 'lobby', // lobby | question | judging | reveal | leaderboard | end
  currentIndex: -1,
  timerEndsAt: null,
  timer: null,
  players: new Map(), // id -> { name, score, ws, answered }
  currentAnswers: new Map(), // playerId -> { value, correct, pontos, at }
};

function currentQuestion() {
  return state.currentIndex >= 0 && state.currentIndex < flatQuestions.length
    ? flatQuestions[state.currentIndex]
    : null;
}

function publicPlayerList() {
  return [...state.players.entries()].map(([id, p]) => ({
    id,
    name: p.name,
    score: p.score,
    connected: p.ws && p.ws.readyState === p.ws.OPEN,
  }));
}

function leaderboard() {
  return publicPlayerList().sort((a, b) => b.score - a.score);
}

function normalize(str) {
  return String(str || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, ''); // remove acentos
}

// ---------- Broadcast helpers ----------
function send(ws, msg) {
  if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

function broadcastPlayers(msg) {
  for (const p of state.players.values()) send(p.ws, msg);
}

function broadcastHosts(msg) {
  for (const ws of hostSockets) send(ws, msg);
}

function broadcastAll(msg) {
  broadcastPlayers(msg);
  broadcastHosts(msg);
}

const hostSockets = new Set();

function sanitizeQuestionForPlayers(q) {
  if (!q) return null;
  const base = {
    id: q.id,
    tipo: q.tipo,
    enunciado: q.enunciado,
    imagem: q.imagem || null,
    video: q.video || null,
    etapaNome: q.etapaNome,
    desafio: q.desafio || null,
    tempoSegundos: q.tempoSegundos,
    index: state.currentIndex,
    total: flatQuestions.length,
  };
  if (q.tipo === 'escolha' || q.tipo === 'escolha_foto') {
    base.opcoes = q.opcoes;
    if (q.opcoesTipo) base.opcoesTipo = q.opcoesTipo;
  }
  return base;
}

function sanitizeQuestionForHost(q) {
  return { ...q, index: state.currentIndex, total: flatQuestions.length };
}

function sendLobbyState(ws) {
  send(ws, {
    type: 'state:lobby',
    pin: state.pin,
    titulo: quizData.titulo,
    players: publicPlayerList(),
  });
}

function broadcastLobby() {
  broadcastAll({
    type: 'state:lobby',
    pin: state.pin,
    titulo: quizData.titulo,
    players: publicPlayerList(),
  });
}

// ---------- Fluxo do jogo ----------
function startGame() {
  if (state.players.size === 0) return;
  state.currentIndex = -1;
  goToNextQuestion();
}

function goToNextQuestion() {
  clearTimeout(state.timer);
  state.currentIndex += 1;
  const q = currentQuestion();
  if (!q) {
    endGame();
    return;
  }
  state.status = 'question';
  state.currentAnswers = new Map();
  for (const p of state.players.values()) p.answered = false;
  state.timerEndsAt = Date.now() + (q.tempoSegundos || 20) * 1000;

  broadcastPlayers({ type: 'state:question', pergunta: sanitizeQuestionForPlayers(q), timerEndsAt: state.timerEndsAt });
  broadcastHosts({
    type: 'state:question',
    pergunta: sanitizeQuestionForHost(q),
    timerEndsAt: state.timerEndsAt,
    answeredCount: 0,
    totalPlayers: state.players.size,
  });

  state.timer = setTimeout(() => {
    forceReveal();
  }, (q.tempoSegundos || 20) * 1000 + 300);
}

function registerAnswer(playerId, value) {
  const q = currentQuestion();
  if (!q || state.status !== 'question') return;
  const player = state.players.get(playerId);
  if (!player || player.answered) return;
  player.answered = true;
  state.currentAnswers.set(playerId, { value, at: Date.now() });
  send(player.ws, { type: 'state:submitted' });

  const answeredCount = [...state.players.values()].filter((p) => p.answered).length;
  broadcastHosts({ type: 'answer:progress', answeredCount, totalPlayers: state.players.size });

  if (answeredCount >= state.players.size) forceReveal();
}

function forceReveal() {
  clearTimeout(state.timer);
  const q = currentQuestion();
  if (!q) return;

  if (q.tipo === 'video_aberta') {
    // Etapa 3: precisa de julgamento manual do host, não calcula pontos automaticamente
    state.status = 'judging';
    const respostas = [...state.players.entries()].map(([id, p]) => {
      const a = state.currentAnswers.get(id);
      return { playerId: id, name: p.name, value: a ? a.value : null, answered: !!a };
    });
    broadcastHosts({ type: 'state:judging', pergunta: sanitizeQuestionForHost(q), respostas });
    broadcastPlayers({ type: 'state:waitingJudging' });
    return;
  }

  computeAutoResults(q);
}

function computeAutoResults(q) {
  for (const [playerId, ans] of state.currentAnswers.entries()) {
    const player = state.players.get(playerId);
    if (!player) continue;
    let correct = false;
    if (q.tipo === 'texto') {
      const aceitas = (q.respostasAceitas || []).map(normalize);
      correct = aceitas.includes(normalize(ans.value));
    } else if (q.tipo === 'escolha' || q.tipo === 'escolha_foto') {
      correct = Number(ans.value) === q.respostaCorreta;
    }
    const pontosGanhos = correct ? q.pontos : 0;
    ans.correct = correct;
    ans.pontos = pontosGanhos;
    player.score += pontosGanhos;
  }
  revealResults(q);
}

function applyManualJudging(judgments) {
  // judgments: [{ playerId, correct }]
  const q = currentQuestion();
  if (!q) return;
  for (const { playerId, correct } of judgments) {
    const player = state.players.get(playerId);
    if (!player) continue;
    const ans = state.currentAnswers.get(playerId) || {};
    const pontosGanhos = correct ? q.pontos : 0;
    ans.correct = correct;
    ans.pontos = pontosGanhos;
    state.currentAnswers.set(playerId, ans);
    player.score += pontosGanhos;
  }
  revealResults(q);
}

function revealResults(q) {
  state.status = 'reveal';
  const board = leaderboard();

  // NOVO: Calcula as estatísticas de resposta (porcentagens) apenas para múltipla escolha
  let estatisticas = null;
  if (q.tipo === 'escolha' || q.tipo === 'escolha_foto') {
    const contagem = {};
    if (q.opcoes) {
      q.opcoes.forEach((_, i) => contagem[i] = 0);
    }
    
    let totalRespondido = 0;
    for (const ans of state.currentAnswers.values()) {
      if (ans.value !== undefined && ans.value !== null) {
        contagem[ans.value] = (contagem[ans.value] || 0) + 1;
        totalRespondido++;
      }
    }

    estatisticas = {};
    for (const key in contagem) {
      estatisticas[key] = totalRespondido === 0 ? 0 : Math.round((contagem[key] / totalRespondido) * 100);
    }
  }

  for (const [playerId, player] of state.players.entries()) {
    const ans = state.currentAnswers.get(playerId);
    send(player.ws, {
      type: 'state:reveal',
      correct: ans ? !!ans.correct : false,
      answered: !!ans,
      pontosGanhos: ans ? ans.pontos || 0 : 0,
      scoreTotal: player.score,
      posicao: board.findIndex((b) => b.id === playerId) + 1,
    });
  }

  broadcastHosts({
    type: 'state:reveal',
    pergunta: sanitizeQuestionForHost(q),
    leaderboard: board,
    estatisticas: estatisticas, // NOVO: Enviando as estatísticas para o telão
  });
}

function showLeaderboard() {
  state.status = 'leaderboard';
  broadcastAll({ type: 'state:leaderboard', leaderboard: leaderboard(), etapaAtual: currentQuestion()?.etapaNome });
}

function endGame() {
  state.status = 'end';
  const board = leaderboard();
  broadcastAll({ type: 'state:end', leaderboard: board });
}

function restartGame() {
  clearTimeout(state.timer);
  state.status = 'lobby';
  state.currentIndex = -1;
  state.currentAnswers = new Map();
  state.pin = gerarPin();
  for (const p of state.players.values()) {
    p.score = 0;
    p.answered = false;
  }
  broadcastLobby();
}

// ---------- Servidor HTTP ----------
const app = express();
app.use(express.static(path.join(__dirname, 'public')));
app.get('/api/quiz-meta', (req, res) => {
  res.json({ titulo: quizData.titulo, totalPerguntas: flatQuestions.length, etapas: quizData.etapas.map((e) => e.nome) });
});

const server = app.listen(PORT, () => {
  console.log('');
  console.log('========================================');
  console.log('  Quiz Pais Tech Setic 2026');
  console.log('  Servidor rodando em http://localhost:' + PORT);
  console.log('  Tela do host (telão):  http://localhost:' + PORT + '/host.html');
  console.log('  Entrada dos jogadores: http://localhost:' + PORT + '/');
  console.log('========================================');
  console.log('');
});

// ---------- WebSocket ----------
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  ws.role = null;
  ws.playerId = null;

  // Assim que conecta, informa o PIN atual e o status do jogo (útil para a
  // tela do jogador mostrar o código antes mesmo de digitar o nome).
  send(ws, { type: 'connected', pin: state.pin, titulo: quizData.titulo, status: state.status });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    switch (msg.type) {
      case 'host:hello': {
        ws.role = 'host';
        hostSockets.add(ws);
        sendLobbyState(ws);
        if (state.status === 'question') {
          const q = currentQuestion();
          send(ws, {
            type: 'state:question',
            pergunta: sanitizeQuestionForHost(q),
            timerEndsAt: state.timerEndsAt,
            answeredCount: [...state.players.values()].filter((p) => p.answered).length,
            totalPlayers: state.players.size,
          });
        }
        break;
      }

      case 'player:join': {
        const name = String(msg.name || '').trim().slice(0, 24);
        if (!name) {
          send(ws, { type: 'error', message: 'Digite um nome válido.' });
          return;
        }
        const id = 'p_' + Math.random().toString(36).slice(2, 10);
        state.players.set(id, { name, score: 0, ws, answered: false });
        ws.role = 'player';
        ws.playerId = id;
        send(ws, { type: 'joined', playerId: id, name });
        sendLobbyState(ws);
        broadcastLobby();
        break;
      }

      case 'player:rejoin': {
        // Reconexão (troca de rede/rotação de tela) usando o playerId salvo no navegador
        const existing = state.players.get(msg.playerId);
        if (existing) {
          existing.ws = ws;
          ws.role = 'player';
          ws.playerId = msg.playerId;
          send(ws, { type: 'joined', playerId: msg.playerId, name: existing.name });
          if (state.status === 'question') {
            const q = currentQuestion();
            send(ws, { type: 'state:question', pergunta: sanitizeQuestionForPlayers(q), timerEndsAt: state.timerEndsAt });
          } else if (state.status === 'lobby') {
            sendLobbyState(ws);
          }
        } else {
          send(ws, { type: 'error', message: 'Sessão não encontrada, entre novamente.' });
        }
        break;
      }

      case 'player:answer': {
        if (ws.playerId) registerAnswer(ws.playerId, msg.value);
        break;
      }

      case 'host:start': {
        startGame();
        break;
      }

      case 'host:next': {
        if (state.status === 'leaderboard' || state.status === 'reveal' || state.status === 'lobby') {
          goToNextQuestion();
        }
        break;
      }

      case 'host:reveal': {
        if (state.status === 'question') forceReveal();
        break;
      }

      case 'host:judge': {
        if (state.status === 'judging' && Array.isArray(msg.judgments)) {
          applyManualJudging(msg.judgments);
        }
        break;
      }

      case 'host:showLeaderboard': {
        if (state.status === 'reveal') showLeaderboard();
        break;
      }

      case 'host:end': {
        endGame();
        break;
      }

      case 'host:restart': {
        restartGame();
        break;
      }

      default:
        break;
    }
  });

  ws.on('close', () => {
    if (ws.role === 'host') hostSockets.delete(ws);
    if (ws.role === 'player' && ws.playerId) {
      const p = state.players.get(ws.playerId);
      if (p) broadcastLobby();
    }
  });
});
