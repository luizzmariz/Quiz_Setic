(function () {
  const screens = {
    join: document.getElementById('screen-join'),
    waiting: document.getElementById('screen-waiting'),
    question: document.getElementById('screen-question'),
    submitted: document.getElementById('screen-submitted'),
    waitingJudge: document.getElementById('screen-waiting-judge'),
    reveal: document.getElementById('screen-reveal'),
    leaderboard: document.getElementById('screen-leaderboard'),
    end: document.getElementById('screen-end'),
  };

  const OPCAO_CORES = ['#ffb020', '#1fd3c4', '#ff6b6b', '#8a7bff'];

  let ws;
  let myPlayerId = localStorage.getItem('quizPlayerId');
  let myName = localStorage.getItem('quizPlayerName');
  let hasAnswered = false;
  let timerInterval = null;

  function showScreen(name) {
    Object.entries(screens).forEach(([key, el]) => el.classList.toggle('active', key === name));
  }

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws`);
    ws.addEventListener('open', () => {
      if (myPlayerId) {
        ws.send(JSON.stringify({ type: 'player:rejoin', playerId: myPlayerId }));
      }
    });
    ws.addEventListener('message', (evt) => handleMessage(JSON.parse(evt.data)));
    ws.addEventListener('close', () => setTimeout(connect, 1500));
  }

  function handleMessage(msg) {
    switch (msg.type) {
      case 'connected':
        document.getElementById('pin-preview').textContent = 'sala ' + msg.pin;
        if (!myPlayerId) showScreen('join');
        break;
      case 'joined':
        myPlayerId = msg.playerId;
        myName = msg.name;
        localStorage.setItem('quizPlayerId', myPlayerId);
        localStorage.setItem('quizPlayerName', myName);
        document.getElementById('waiting-name').textContent = myName;
        showScreen('waiting');
        break;
      case 'error':
        // Se o playerId salvo no navegador não existe mais no servidor
        // (ex: o servidor foi reiniciado para um jogo novo), limpa o dado
        // antigo e volta para a tela de entrada em vez de deixar tudo em branco.
        myPlayerId = null;
        localStorage.removeItem('quizPlayerId');
        localStorage.removeItem('quizPlayerName');
        document.getElementById('join-error').textContent = msg.message;
        showScreen('join');
        break;
      case 'state:lobby':
        if (myPlayerId) showScreen('waiting');
        break;
      case 'state:question':
        hasAnswered = false;
        renderQuestion(msg.pergunta, msg.timerEndsAt);
        showScreen('question');
        break;
      case 'state:submitted':
        showScreen('submitted');
        break;
      case 'state:waitingJudging':
        showScreen('waitingJudge');
        break;
      case 'state:reveal':
        renderReveal(msg);
        showScreen('reveal');
        break;
      case 'state:leaderboard':
        renderLeaderboard(msg.leaderboard);
        showScreen('leaderboard');
        break;
      case 'state:end':
        renderEnd(msg.leaderboard);
        showScreen('end');
        break;
      default:
        break;
    }
  }

  // ---------- Entrar ----------
  document.getElementById('join-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('name-input').value.trim();
    if (!name) return;
    document.getElementById('join-error').textContent = '';
    ws.send(JSON.stringify({ type: 'player:join', name }));
  });

  // ---------- Pergunta ----------
  function renderQuestion(q, timerEndsAt) {
    document.getElementById('pq-etapa').textContent = (q.etapaNome || '').toUpperCase();
    document.getElementById('pq-enunciado').textContent = q.desafio ? `${q.desafio}\n${q.enunciado}` : q.enunciado;

    const opcoesEl = document.getElementById('pq-opcoes');
    const textoForm = document.getElementById('pq-texto-form');
    const textoInput = document.getElementById('pq-texto-input');
    opcoesEl.innerHTML = '';
    textoInput.value = '';

    if (q.opcoesTipo === 'imagem' && q.opcoes) {
      textoForm.classList.remove('show');
      opcoesEl.classList.add('pq-opcoes-imagem');
      q.opcoes.forEach((op, i) => {
        const btn = document.createElement('button');
        btn.className = 'pq-opcao pq-opcao-imagem';
        btn.style.setProperty('--opcao-cor', OPCAO_CORES[i % OPCAO_CORES.length]);
        btn.innerHTML = `<span class="pq-opcao-letra mono">${String.fromCharCode(65 + i)}</span><img src="${op}" alt="Opção ${String.fromCharCode(65 + i)}" />`;
        btn.onclick = () => submitAnswer(i, btn, opcoesEl);
        opcoesEl.appendChild(btn);
      });
    } else if (q.opcoes) {
      textoForm.classList.remove('show');
      opcoesEl.classList.remove('pq-opcoes-imagem');
      q.opcoes.forEach((op, i) => {
        const btn = document.createElement('button');
        btn.className = 'pq-opcao';
        btn.style.background = OPCAO_CORES[i % OPCAO_CORES.length];
        btn.textContent = op;
        btn.onclick = () => submitAnswer(i, btn, opcoesEl);
        opcoesEl.appendChild(btn);
      });
    } else {
      textoForm.classList.add('show');
    }

    startTimer(timerEndsAt);
  }

  document.getElementById('pq-texto-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const val = document.getElementById('pq-texto-input').value.trim();
    if (!val || hasAnswered) return;
    submitAnswer(val, null, null);
  });

  function submitAnswer(value, btnEl, opcoesEl) {
    if (hasAnswered) return;
    hasAnswered = true;
    if (btnEl && opcoesEl) {
      [...opcoesEl.children].forEach((c) => c.disabled = true);
      btnEl.classList.add('chosen');
    }
    ws.send(JSON.stringify({ type: 'player:answer', value }));
  }

  function startTimer(endsAt) {
    clearInterval(timerInterval);
    const el = document.getElementById('pq-timer');
    function tick() {
      const remaining = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
      el.textContent = remaining + 's';
      if (remaining <= 0) clearInterval(timerInterval);
    }
    tick();
    timerInterval = setInterval(tick, 250);
  }

  // ---------- Revelação ----------
  function renderReveal(msg) {
    const icon = document.getElementById('reveal-icon');
    const title = document.getElementById('reveal-title');
    if (!msg.answered) {
      icon.className = 'reveal-icon wrong';
      icon.textContent = '…';
      title.textContent = 'Você não respondeu a tempo';
    } else if (msg.correct) {
      icon.className = 'reveal-icon correct';
      icon.textContent = '✓';
      title.textContent = 'Acertou!';
    } else {
      icon.className = 'reveal-icon wrong';
      icon.textContent = '✕';
      title.textContent = 'Não foi dessa vez';
    }
    document.getElementById('reveal-points').textContent = msg.pontosGanhos > 0 ? `+${msg.pontosGanhos} pontos` : '+0 pontos';
    document.getElementById('reveal-total').textContent = msg.scoreTotal;
    document.getElementById('reveal-rank').textContent = msg.posicao + 'º lugar';
  }

  function renderLeaderboard(board) {
    const idx = board.findIndex((p) => p.id === myPlayerId);
    const el = document.getElementById('lb-my-position');
    if (idx >= 0) {
      el.textContent = `${idx + 1}º lugar — ${board[idx].score} pts`;
    } else {
      el.textContent = '';
    }
  }

  function renderEnd(board) {
    const idx = board.findIndex((p) => p.id === myPlayerId);
    const rankEl = document.getElementById('end-rank');
    const scoreEl = document.getElementById('end-score');
    if (idx >= 0) {
      rankEl.textContent = `${idx + 1}º lugar`;
      scoreEl.textContent = `${board[idx].score} pontos`;
    } else {
      rankEl.textContent = '';
      scoreEl.textContent = '';
    }
  }

  connect();
})();
