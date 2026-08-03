(function () {
  const screens = {
    lobby: document.getElementById('screen-lobby'),
    question: document.getElementById('screen-question'),
    judging: document.getElementById('screen-judging'),
    reveal: document.getElementById('screen-reveal'),
    leaderboard: document.getElementById('screen-leaderboard'),
    end: document.getElementById('screen-end'),
  };
  const buttons = {
    start: document.getElementById('btn-start'),
    reveal: document.getElementById('btn-reveal'),
    judgeConfirm: document.getElementById('btn-judge-confirm'),
    leaderboard: document.getElementById('btn-leaderboard'),
    next: document.getElementById('btn-next'),
    end: document.getElementById('btn-end'),
    restart: document.getElementById('btn-restart'),
  };

  const OPCAO_CORES = ['#ffb020', '#1fd3c4', '#ff6b6b', '#8a7bff'];

  let ws;
  let timerInterval = null;
  let judgingState = {}; // playerId -> true/false/undefined

  function showScreen(name) {
    Object.entries(screens).forEach(([key, el]) => el.classList.toggle('active', key === name));
  }

  function setButtons(visible) {
    Object.entries(buttons).forEach(([key, el]) => el.classList.toggle('show', visible.includes(key)));
  }

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws`);
    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({ type: 'host:hello' }));
    });
    ws.addEventListener('message', (evt) => {
      const msg = JSON.parse(evt.data);
      handleMessage(msg);
    });
    ws.addEventListener('close', () => setTimeout(connect, 1500));
  }

  function handleMessage(msg) {
    switch (msg.type) {
      case 'connected':
        break;
      case 'state:lobby':
        renderLobby(msg);
        showScreen('lobby');
        setButtons(msg.players.length ? ['start'] : []);
        break;
      case 'state:question':
        renderQuestion(msg.pergunta, msg.timerEndsAt);
        showScreen('question');
        setButtons(['reveal']);
        updateProgress(msg.answeredCount || 0, msg.totalPlayers || 0);
        break;
      case 'answer:progress':
        updateProgress(msg.answeredCount, msg.totalPlayers);
        break;
      case 'state:judging':
        renderJudging(msg.pergunta, msg.respostas);
        showScreen('judging');
        setButtons(['judgeConfirm']);
        break;
      case 'state:reveal':
        renderReveal(msg.pergunta, msg.leaderboard);
        showScreen('reveal');
        setButtons(['leaderboard', 'next']);
        break;
      case 'state:leaderboard':
        renderLeaderboard(msg.leaderboard);
        showScreen('leaderboard');
        setButtons(['next', 'end']);
        break;
      case 'state:end':
        renderEnd(msg.leaderboard);
        showScreen('end');
        setButtons(['restart']);
        break;
      default:
        break;
    }
  }

  // ---------- Lobby ----------
  function renderLobby(msg) {
    document.getElementById('pin-value').textContent = msg.pin;
    const url = `${location.origin}/`;
    const urlEl = document.getElementById('join-url');
    urlEl.textContent = url.replace(/^https?:\/\//, '');

    const qrHolder = document.getElementById('qrcode');
    qrHolder.innerHTML = '';
    if (window.QRCode) {
      QRCode.toCanvas(url, { width: 170, margin: 1 }, (err, canvas) => {
        if (!err) qrHolder.appendChild(canvas);
      });
    }

    const list = document.getElementById('players-list');
    list.innerHTML = '';
    msg.players.forEach((p) => {
      const chip = document.createElement('div');
      chip.className = 'player-chip';
      chip.textContent = p.name;
      list.appendChild(chip);
    });
    document.getElementById('players-count').textContent = msg.players.length;
  }

  // ---------- Pergunta ----------
  function renderQuestion(q, timerEndsAt) {
    document.getElementById('q-etapa').textContent = (q.etapaNome || '').toUpperCase();
    document.getElementById('q-desafio').textContent = q.desafio || '';
    document.getElementById('q-enunciado').textContent = q.enunciado;

    const img = document.getElementById('q-imagem');
    const video = document.getElementById('q-video');
    const videoFallback = document.getElementById('q-video-fallback');
    img.style.display = 'none';
    video.style.display = 'none';
    videoFallback.textContent = '';

    if (q.imagem) {
      img.src = q.imagem;
      img.style.display = 'block';
    }
    if (q.video) {
      video.src = q.video;
      video.style.display = 'block';
      video.currentTime = 0;
      videoFallback.textContent = q.label ? q.label : '';
      video.onerror = () => {
        video.style.display = 'none';
        videoFallback.textContent = 'Vídeo não encontrado. Adicione o arquivo em ' + q.video + ' (' + (q.label || '') + ')';
      };
      video.play().catch(() => {});
    }

    const opcoesEl = document.getElementById('q-opcoes');
    opcoesEl.innerHTML = '';
    opcoesEl.classList.toggle('q-opcoes-imagem', q.opcoesTipo === 'imagem');
    if (q.opcoesTipo === 'imagem' && q.opcoes) {
      q.opcoes.forEach((op, i) => {
        const card = document.createElement('div');
        card.className = 'opcao-card opcao-card-imagem';
        card.style.setProperty('--opcao-cor', OPCAO_CORES[i % OPCAO_CORES.length]);
        const letra = document.createElement('div');
        letra.className = 'opcao-letra mono';
        letra.textContent = String.fromCharCode(65 + i);
        const img = document.createElement('img');
        img.className = 'opcao-imagem';
        img.src = op;
        img.alt = `Opção ${String.fromCharCode(65 + i)}`;
        card.appendChild(letra);
        card.appendChild(img);
        opcoesEl.appendChild(card);
      });
    } else if (q.opcoes) {
      q.opcoes.forEach((op, i) => {
        const card = document.createElement('div');
        card.className = 'opcao-card';
        const shape = document.createElement('div');
        shape.className = 'opcao-shape';
        shape.style.background = OPCAO_CORES[i % OPCAO_CORES.length];
        card.appendChild(shape);
        const txt = document.createElement('span');
        txt.textContent = op;
        card.appendChild(txt);
        opcoesEl.appendChild(card);
      });
    } else if (q.tipo === 'texto' || q.tipo === 'video_aberta') {
      const hint = document.createElement('div');
      hint.className = 'q-desafio mono';
      hint.textContent = 'resposta livre — digitada no celular';
      opcoesEl.appendChild(hint);
    }

    startTimer(timerEndsAt, q.tempoSegundos);
  }

  function startTimer(endsAt, totalSeconds) {
    clearInterval(timerInterval);
    const fill = document.getElementById('q-timer-fill');
    const num = document.getElementById('q-timer-num');
    const total = totalSeconds || 20;
    function tick() {
      const remainingMs = endsAt - Date.now();
      const remaining = Math.max(0, Math.ceil(remainingMs / 1000));
      num.textContent = remaining + 's';
      fill.style.transform = `scaleX(${Math.max(0, remainingMs / (total * 1000))})`;
      if (remainingMs <= 0) clearInterval(timerInterval);
    }
    tick();
    timerInterval = setInterval(tick, 200);
  }

  function updateProgress(answered, total) {
    document.getElementById('q-answered-progress').textContent = `${answered} / ${total} responderam`;
  }

  // ---------- Julgamento ----------
  function renderJudging(q, respostas) {
    clearInterval(timerInterval);
    judgingState = {};
    document.getElementById('j-enunciado').textContent = q.enunciado;
    document.getElementById('j-video-label').textContent = q.label || '';
    const list = document.getElementById('j-list');
    list.innerHTML = '';
    respostas.forEach((r) => {
      const row = document.createElement('div');
      row.className = 'judge-row';

      const name = document.createElement('div');
      name.className = 'judge-name';
      name.textContent = r.name;
      row.appendChild(name);

      const answer = document.createElement('div');
      answer.className = 'judge-answer' + (r.answered ? '' : ' empty');
      answer.textContent = r.answered ? `"${r.value}"` : 'não respondeu';
      row.appendChild(answer);

      const btnOk = document.createElement('button');
      btnOk.className = 'judge-btn correct';
      btnOk.textContent = 'Acertou';
      const btnNo = document.createElement('button');
      btnNo.className = 'judge-btn wrong';
      btnNo.textContent = 'Errou';

      btnOk.onclick = () => {
        judgingState[r.playerId] = true;
        btnOk.classList.add('active');
        btnNo.classList.remove('active');
      };
      btnNo.onclick = () => {
        judgingState[r.playerId] = false;
        btnNo.classList.add('active');
        btnOk.classList.remove('active');
      };

      row.appendChild(btnOk);
      row.appendChild(btnNo);
      list.appendChild(row);
    });
  }

  // ---------- Revelação ----------
  function renderReveal(q, board) {
    document.getElementById('r-enunciado').textContent = q.enunciado;
    let statsText = '';
    if (q.tipo === 'texto') statsText = `Respostas aceitas: ${q.respostasAceitas.join(', ')}`;
    else if (q.opcoesTipo === 'imagem') statsText = `Resposta certa: opção ${String.fromCharCode(65 + q.respostaCorreta)}`;
    else if (q.tipo === 'escolha' || q.tipo === 'escolha_foto') statsText = `Resposta certa: ${q.opcoes[q.respostaCorreta]}`;
    document.getElementById('r-stats').textContent = statsText;

    const solucaoEl = document.getElementById('r-solucao');
    solucaoEl.innerHTML = '';
    if (q.imagemSolucao) {
      const img = document.createElement('img');
      img.src = q.imagemSolucao;
      img.alt = 'Imagem com a solução';
      img.className = 'r-solucao-imagem';
      solucaoEl.appendChild(img);
    }

    renderBoard(document.getElementById('r-board'), board.slice(0, 6));
  }

  function renderLeaderboard(board) {
    renderBoard(document.getElementById('lb-board'), board);
  }

  function renderBoard(container, board) {
    container.innerHTML = '';
    board.forEach((p, i) => {
      const row = document.createElement('div');
      row.className = 'board-row';
      row.innerHTML = `<div class="board-rank">${i + 1}º</div><div class="board-name">${p.name}</div><div class="board-score">${p.score} pts</div>`;
      container.appendChild(row);
    });
  }

  // ---------- Fim ----------
  function renderEnd(board) {
    const podium = document.getElementById('podium');
    podium.innerHTML = '';
    const order = [1, 0, 2]; // 2º, 1º, 3º para efeito de pódio
    const classes = ['second', 'first', 'third'];
    order.forEach((idx, i) => {
      const p = board[idx];
      if (!p) return;
      const col = document.createElement('div');
      col.className = `podium-col ${classes[i]}`;
      col.innerHTML = `<div class="podium-name">${p.name}</div><div class="podium-score">${p.score} pts</div><div class="podium-bar">${idx + 1}º</div>`;
      podium.appendChild(col);
    });
    renderBoard(document.getElementById('end-rest'), board.slice(3));
  }

  // ---------- Controles ----------
  buttons.start.onclick = () => ws.send(JSON.stringify({ type: 'host:start' }));
  buttons.reveal.onclick = () => ws.send(JSON.stringify({ type: 'host:reveal' }));
  buttons.judgeConfirm.onclick = () => {
    const judgments = Object.entries(judgingState).map(([playerId, correct]) => ({ playerId, correct }));
    ws.send(JSON.stringify({ type: 'host:judge', judgments }));
  };
  buttons.leaderboard.onclick = () => ws.send(JSON.stringify({ type: 'host:showLeaderboard' }));
  buttons.next.onclick = () => ws.send(JSON.stringify({ type: 'host:next' }));
  buttons.end.onclick = () => ws.send(JSON.stringify({ type: 'host:end' }));
  buttons.restart.onclick = () => {
    if (confirm('Reiniciar o jogo do zero? Todos os pontos serão apagados.')) {
      ws.send(JSON.stringify({ type: 'host:restart' }));
    }
  };

  connect();
})();
