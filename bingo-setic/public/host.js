(function () {
  const el = (id) => document.getElementById(id);
  const screens = { lobby: el('screen-lobby'), game: el('screen-game') };
  const buttons = {
    start: el('btn-start'),
    draw: el('btn-draw'),
    undo: el('btn-undo'),
    newcards: el('btn-newcards'),
    restart: el('btn-restart'),
    recover: el('btn-recover'),
    newgame: el('btn-newgame'),
    kickall: el('btn-kickall'),
    showbingo: el('btn-showbingo'),
  };
  let pedidosVistos = ''; // ids dos pedidos de BINGO já anunciados (para tocar a fanfarra só nos novos)
  let resultadoMostrado = null;
  let palavraArmada = null; // palavra clicada uma vez no quadro, esperando o 2º clique
  let armadaTimer = null;

  let ws;
  let st = null; // último host:state
  let sorteando = false;
  let qrUrl = null;

  function showScreen(name) {
    Object.entries(screens).forEach(([k, s]) => s.classList.toggle('active', k === name));
  }
  function setButtons(visible) {
    Object.entries(buttons).forEach(([k, b]) => b.classList.toggle('show', visible.includes(k)));
  }
  function sendMsg(msg) {
    if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  }

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws`);
    ws.addEventListener('open', () => sendMsg({ type: 'host:hello' }));
    ws.addEventListener('message', (evt) => handleMessage(JSON.parse(evt.data)));
    ws.addEventListener('close', () => setTimeout(connect, 1500));
  }

  // Sinal de vida a cada 25s
  setInterval(() => sendMsg({ type: 'ping' }), 25000);

  // Guarda as palavras sorteadas no navegador do telão, para recuperar o jogo
  // caso o servidor reinicie no meio da partida.
  function lerJogoSalvo() {
    try { return JSON.parse(localStorage.getItem('bingoJogo') || 'null'); } catch { return null; }
  }
  function salvarJogo() {
    if (!st) return;
    if ((st.status === 'playing' || st.status === 'drawing') && st.sorteadas.length) {
      localStorage.setItem('bingoJogo', JSON.stringify({ sorteadas: st.sorteadas, partida: st.partida }));
    }
  }
  function limparJogoSalvo() {
    localStorage.removeItem('bingoJogo');
  }

  function handleMessage(msg) {
    switch (msg.type) {
      case 'host:state':
        st = msg;
        salvarJogo();
        render();
        break;
      case 'draw:start':
        animarSorteio(msg.palavra, msg.restantes, msg.duracaoMs);
        break;
      case 'evento':
        mostrarFaixa(msg.emoji, msg.texto);
        break;
      case 'draw:result':
        if (msg.palavra !== null) sorteando = false;
        break;
      default:
        break;
    }
  }

  // ---------- Render geral ----------
  function render() {
    document.title = 'Telão — ' + (st.titulo || 'Bingo');
    if (st.status === 'lobby') {
      renderLobby();
      showScreen('lobby');
      const salvo = lerJogoSalvo();
      const podeRecuperar = salvo && salvo.sorteadas && salvo.sorteadas.length && !st.sorteadas.length;
      buttons.recover.textContent = podeRecuperar ? `Recuperar jogo (${salvo.sorteadas.length} palavras)` : 'Recuperar jogo';
      setButtons([
        ...(st.players.length ? ['start'] : []),
        'newcards',
        ...(podeRecuperar ? ['recover'] : []),
        ...(st.players.length ? ['kickall'] : []),
      ]);
      fecharResultado();
      resetReel();
      return;
    }
    renderGame();
    showScreen('game');
    if (st.status === 'ended') {
      setButtons([
        'showbingo',
        // nova partida só com um vencedor definido e com a cartela conferida
        ...(st.resultado && st.resultado.tipo === 'vencedor' && st.resultado.vencedor.confere ? ['newgame'] : []),
        'undo',
        'kickall',
      ]);
      renderResultado();
      return;
    }
    fecharResultado();
    setButtons(['draw', 'undo', 'restart', 'kickall']);
    const acabou = st.restantes === 0;
    buttons.draw.disabled = sorteando || st.status === 'drawing' || acabou;
    buttons.draw.textContent = acabou ? 'Todas sorteadas' : 'Sortear palavra';
    buttons.undo.disabled = sorteando || st.sorteadas.length === 0;
  }

  function renderLobby() {
    el('lobby-title').textContent = st.titulo || 'Bingo Setic';
    el('lobby-subtitle').textContent = st.subtitulo || '';
    const anteriores = (st.campeoes || []).map((c) => `partida ${c.partida}: ${c.name}`).join('  ·  ');
    el('lobby-partida').textContent =
      st.partida > 1 ? `PARTIDA ${st.partida}` + (anteriores ? `   //   já bateram: ${anteriores}` : '') : '';
    el('pin-value').textContent = st.pin;
    el('players-count').textContent = st.players.length;
    el('players-max').textContent = st.maxJogadores;

    const url = `${location.origin}/`;
    el('join-url').textContent = url.replace(/^https?:\/\//, '');
    if (qrUrl !== url && window.QRCode) {
      qrUrl = url;
      const holder = el('qrcode');
      holder.innerHTML = '';
      QRCode.toCanvas(url, { width: 190, margin: 1 }, (err, canvas) => {
        if (!err) holder.appendChild(canvas);
      });
    }

    const list = el('players-list');
    list.innerHTML = '';
    [...st.players].sort((a, b) => a.cartelaNum - b.cartelaNum).forEach((p) => {
      const chip = document.createElement('div');
      chip.className = 'player-chip' + (p.connected ? '' : ' off');
      chip.textContent = p.name;
      list.appendChild(chip);
    });
  }

  function renderGame() {
    el('game-title').textContent = (st.titulo || 'Bingo').toUpperCase() + (st.partida > 1 ? ` · PARTIDA ${st.partida}` : '');
    const normais = st.sorteadas.filter((w) => w !== st.palavraAnimal);
    el('drawn-count').textContent = normais.length;
    el('words-total').textContent = st.palavras.length;

    const ultima = st.sorteadas[st.sorteadas.length - 1];
    const board = el('board');
    board.innerHTML = '';
    const podeEscolher = st.status === 'playing' && !sorteando;
    st.palavras.forEach((p) => {
      const d = document.createElement('div');
      d.className = 'board-word';
      if (st.sorteadas.includes(p)) d.classList.add(p === ultima ? 'last' : 'drawn');
      d.textContent = p;
      if (podeEscolher && !st.sorteadas.includes(p)) tornarEscolhivel(d, p, p);
      board.appendChild(d);
    });
    // palavra secreta: aparece no quadro só quando está valendo na roleta
    if (st.animalNaRoleta || ultima === st.palavraAnimal) {
      const d = document.createElement('div');
      d.className = 'board-word faz' + (ultima === st.palavraAnimal ? ' last' : '');
      d.textContent = ultima === st.palavraAnimal ? '🐾 ' + st.palavraAnimal : '🐾 ???';
      d.title = 'Palavra secreta: só entra na roleta quando tem animal em alguma cartela';
      if (podeEscolher && st.animalNaRoleta) tornarEscolhivel(d, st.palavraAnimal, '🐾 ???');
      board.appendChild(d);
    }

    // acontecimentos
    const feed = el('feed');
    feed.innerHTML = '';
    (st.eventos || []).slice(0, 6).forEach((e) => {
      const row = document.createElement('div');
      row.className = 'feed-row';
      row.innerHTML = '<span class="feed-emoji"></span><span class="feed-txt"></span>';
      row.querySelector('.feed-emoji').textContent = e.emoji;
      row.querySelector('.feed-txt').textContent = e.texto;
      feed.appendChild(row);
    });
    el('feed-panel').style.display = st.eventos && st.eventos.length ? '' : 'none';

    // Se não está animando, mostra a última palavra parada no rolo
    if (!sorteando) {
      if (ultima) {
        setReelStatic(ultima === st.palavraAnimal ? '🐾 ' + ultima : ultima, true);
        el('draw-label').textContent = ultima === st.palavraAnimal ? 'palavra secreta! os animais foram embora' : 'palavra sorteada';
        el('draw-number').textContent = `${st.sorteadas.length}ª rodada`;
      } else {
        resetReel();
      }
    }

    const total = st.palavrasPorCartela;
    const rank = el('ranking');
    rank.innerHTML = '';
    st.players.slice(0, 12).forEach((p) => {
      const row = document.createElement('div');
      const venceu = p.venceu;
      row.className = 'rank-row' + (p.venceu ? ' win' : '');
      row.innerHTML = `
        <span class="rank-num">#${String(p.cartelaNum).padStart(2, '0')}</span>
        <span class="rank-name"></span>
        <span class="rank-tags"></span>
        <span class="rank-bar"><span style="width:${(p.marcadas / total) * 100}%"></span></span>
        <span class="rank-score">${venceu ? 'BINGO' : p.marcadas + '/' + total}</span>`;
      row.querySelector('.rank-name').textContent = p.name;
      row.querySelector('.rank-tags').textContent = (p.poder === 'pendente' && !p.venceu ? '⭐' : '') + (p.animais || []).join('');
      if (p.erradas) {
        // marcou palavra que ainda não saiu: o telão mostra, mas não conta
        const aviso = document.createElement('span');
        aviso.className = 'rank-erradas mono';
        aviso.textContent = `⚠ ${p.erradas} errada${p.erradas > 1 ? 's' : ''}`;
        aviso.title = 'Palavras marcadas pelo jogador que ainda não saíram';
        row.querySelector('.rank-tags').after(aviso);
      }
      rank.appendChild(row);
    });
    if (!st.players.length) rank.innerHTML = '<div class="muted">Ninguém entrou ainda.</div>';

    el('winners').textContent = st.resultado
      ? 'BINGO: ' + st.resultado.pedidos.map((v) => `${v.name} (${v.confere ? 'confere' : 'não confere'})`).join(' · ')
      : '';
  }

  // ---------- Escolher a palavra no quadro ----------
  // 1º clique marca a palavra, 2º clique (em até 4s) sorteia ela
  function tornarEscolhivel(d, palavra, rotulo) {
    d.classList.add('pick');
    d.title = 'Clique para escolher esta palavra';
    if (palavraArmada === palavra) {
      d.classList.add('armed');
      d.textContent = `▶ ${rotulo}?`;
      d.title = 'Clique de novo para sortear esta palavra';
    }
    d.addEventListener('click', () => {
      if (sorteando || buttons.draw.disabled) return;
      ctx();
      clearTimeout(armadaTimer);
      if (palavraArmada === palavra) {
        palavraArmada = null;
        buttons.draw.disabled = true;
        sendMsg({ type: 'host:draw', palavra });
        return;
      }
      palavraArmada = palavra;
      armadaTimer = setTimeout(() => {
        palavraArmada = null;
        if (st) render();
      }, 4000);
      render();
    });
  }

  // ---------- Rolo / animação ----------
  function itemHeight() {
    return el('reel').firstElementChild?.getBoundingClientRect().height || 150;
  }

  function resetReel() {
    const w = el('reel-window');
    w.classList.remove('spinning', 'revealed');
    const reel = el('reel');
    reel.style.transition = 'none';
    reel.style.transform = 'translateY(0)';
    reel.innerHTML = '<div class="reel-item">···</div>';
    el('draw-label').textContent = 'aperte SORTEAR (ou espaço) ou escolha uma palavra no quadro';
    el('draw-number').textContent = '';
  }

  function setReelStatic(palavra, revealed) {
    const w = el('reel-window');
    w.classList.toggle('faz', palavra.startsWith('🐾'));
    w.classList.remove('spinning');
    w.classList.toggle('revealed', revealed);
    const reel = el('reel');
    reel.style.transition = 'none';
    reel.style.transform = 'translateY(0)';
    reel.innerHTML = '';
    const it = document.createElement('div');
    it.className = 'reel-item final';
    it.textContent = palavra;
    reel.appendChild(it);
    ajustarFonte(it);
  }

  // Diminui a fonte de palavras longas para caberem em uma linha no rolo
  // (precisa ser chamada com o item já dentro do rolo, para poder medir)
  const medidor = document.createElement('canvas').getContext('2d');
  function ajustarFonte(it) {
    const max = Math.min(72, Math.max(32, window.innerWidth * 0.046));
    const cs = getComputedStyle(it);
    const disponivel = it.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    medidor.font = `${cs.fontWeight} ${max}px ${cs.fontFamily}`;
    const largura = medidor.measureText(it.textContent).width;
    const tamanho = largura > disponivel ? Math.max(20, max * (disponivel / largura) * 0.94) : max;
    it.style.fontSize = tamanho + 'px';
  }

  function animarSorteio(palavra, restantes, duracaoMs) {
    sorteando = true;
    palavraArmada = null;
    clearTimeout(armadaTimer);
    if (st) render();
    el('draw-label').textContent = 'sorteando...';
    el('draw-number').textContent = '';

    // Monta a sequência: várias palavras aleatórias e a palavra final por último
    const pool = restantes.length > 1 ? restantes.filter((p) => p !== palavra) : [palavra];
    const qtd = Math.max(28, Math.round(duracaoMs / 110));
    const seq = [];
    let anterior = null;
    for (let i = 0; i < qtd; i++) {
      let p;
      do { p = pool[Math.floor(Math.random() * pool.length)]; } while (pool.length > 1 && p === anterior);
      seq.push(p);
      anterior = p;
    }
    seq.push(palavra);

    const w = el('reel-window');
    const reel = el('reel');
    const ehAnimal = st && palavra === st.palavraAnimal;
    w.classList.toggle('faz', ehAnimal);
    w.classList.remove('revealed');
    w.classList.add('spinning');
    reel.style.transition = 'none';
    reel.style.transform = 'translateY(0)';
    reel.innerHTML = '';
    seq.forEach((p, i) => {
      const it = document.createElement('div');
      it.className = 'reel-item' + (i === seq.length - 1 ? ' final' : '');
      it.textContent = st && p === st.palavraAnimal ? '🐾 ' + p : p;
      reel.appendChild(it);
      ajustarFonte(it);
    });

    const h = itemHeight();
    const dur = Math.max(1200, duracaoMs - 250);
    reel.getBoundingClientRect(); // força layout antes de animar
    reel.style.transition = `transform ${dur}ms cubic-bezier(0.12, 0.72, 0.12, 1)`;
    reel.style.transform = `translateY(${-(seq.length - 1) * h}px)`;

    ticks(dur);
    setTimeout(() => {
      w.classList.remove('spinning');
      w.classList.add('revealed');
      el('draw-label').textContent = ehAnimal ? 'palavra secreta! os animais foram embora' : 'palavra sorteada';
      ding();
    }, dur);
  }

  // ---------- Sons (Web Audio, sem arquivos) ----------
  let audioCtx = null;
  function ctx() {
    if (!audioCtx) {
      try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch { audioCtx = null; }
    }
    return audioCtx;
  }
  function beep(freq, len, vol, when = 0, type = 'square') {
    const c = ctx();
    if (!c) return;
    const t = c.currentTime + when;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g).connect(c.destination);
    o.start(t);
    o.stop(t + len + 0.02);
  }
  function ticks(dur) {
    // cliques que vão desacelerando junto com o rolo
    let t = 0;
    let gap = 0.05;
    const fim = dur / 1000 - 0.1;
    while (t < fim) {
      beep(900, 0.03, 0.04, t);
      t += gap;
      gap *= 1.09;
    }
  }
  function ding() {
    beep(880, 0.35, 0.12, 0, 'triangle');
    beep(1320, 0.5, 0.1, 0.12, 'triangle');
  }
  function fanfarra() {
    [523, 659, 784, 1047].forEach((f, i) => beep(f, 0.4, 0.12, i * 0.14, 'triangle'));
  }

  // ---------- Faixa de anúncio (poderes) ----------
  let faixaTimer;
  function mostrarFaixa(emoji, texto) {
    const f = el('faixa');
    f.querySelector('.faixa-emoji').textContent = emoji;
    f.querySelector('.faixa-txt').textContent = texto;
    f.classList.remove('show');
    void f.offsetWidth;
    f.classList.add('show');
    beep(660, 0.15, 0.1, 0, 'triangle');
    beep(990, 0.25, 0.1, 0.1, 'triangle');
    clearTimeout(faixaTimer);
    faixaTimer = setTimeout(() => f.classList.remove('show'), 5000);
  }

  // ---------- Fim de partida (pedidos de BINGO) ----------
  // O jogador decide quando é BINGO; aqui o mestre confere cada cartela,
  // cancela bingo falso e, em empate, escolhe quem venceu o desempate.
  function renderResultado() {
    const r = st.resultado;
    if (!r) return fecharResultado();
    const overlay = el('bingo-overlay');
    const empate = r.tipo === 'empate';
    // só redesenha quando os pedidos mudam (não perde o "clique de novo" do botão)
    const conteudo = JSON.stringify([r.tipo, r.desempate && r.vencedor.id, r.pedidos.map((v) => [v.id, v.erradas])]);
    if (conteudo === renderResultado.ultimo && overlay.dataset.partida === String(st.partida)) return;
    renderResultado.ultimo = conteudo;
    overlay.dataset.partida = String(st.partida);
    overlay.classList.toggle('empate', empate);
    el('bingo-burst').textContent = empate ? 'EMPATE!' : 'BINGO!';
    el('bingo-sub').textContent = empate
      ? 'confira as cartelas e escolha quem venceu o desempate'
      : r.desempate
        ? `${r.vencedor.name} venceu o desempate`
        : 'confira a cartela antes de seguir';

    const box = el('pedidos');
    box.innerHTML = '';
    r.pedidos.forEach((v) => {
      const row = document.createElement('div');
      row.className = 'pedido ' + (v.confere ? 'ok' : 'falso');
      row.innerHTML = `
        <div class="pedido-info">
          <div class="pedido-nome"></div>
          <div class="pedido-status mono"></div>
        </div>
        <div class="pedido-acoes"></div>`;
      row.querySelector('.pedido-nome').textContent =
        (r.desempate && r.vencedor.id === v.id ? '🏆 ' : '') + v.name + ` · cartela ${String(v.cartelaNum).padStart(2, '0')}`;
      row.querySelector('.pedido-status').textContent = v.confere
        ? '✓ confere: as 9 palavras marcadas já saíram'
        : `✗ marcou ${v.erradas.length === 1 ? 'palavra que não saiu' : 'palavras que não saíram'}: ${v.erradas.join(', ')}`;
      const acoes = row.querySelector('.pedido-acoes');
      if (empate) {
        const ganhou = document.createElement('button');
        ganhou.type = 'button';
        ganhou.className = 'btn btn-primary show';
        ganhou.textContent = 'Venceu o desempate';
        ganhou.addEventListener('click', () => sendMsg({ type: 'host:tiebreak', id: v.id }));
        acoes.appendChild(ganhou);
      }
      const cancelar = document.createElement('button');
      cancelar.type = 'button';
      cancelar.className = 'btn btn-danger show';
      cancelar.textContent = 'Cancelar bingo';
      comConfirmacao(cancelar, () => sendMsg({ type: 'host:cancelbingo', id: v.id }));
      acoes.appendChild(cancelar);
      box.appendChild(row);
    });

    // anuncia (abre + fanfarra) só quando chega um pedido novo
    const ids = r.pedidos.map((v) => v.id).join(',');
    if (ids !== pedidosVistos) {
      const novo = r.pedidos.length > (pedidosVistos ? pedidosVistos.split(',').length : 0);
      pedidosVistos = ids;
      overlay.classList.add('show');
      if (novo) fanfarra();
    }
  }

  function fecharResultado() {
    pedidosVistos = '';
    renderResultado.ultimo = null;
    el('bingo-overlay').classList.remove('show');
  }

  el('bingo-fechar').addEventListener('click', () => el('bingo-overlay').classList.remove('show'));

  // ---------- Botões ----------
  function comConfirmacao(btn, acao) {
    const original = btn.textContent;
    let armado = false;
    let timer;
    btn.addEventListener('click', () => {
      if (!armado) {
        armado = true;
        btn.textContent = 'Clique de novo pra confirmar';
        btn.classList.add('confirm');
        timer = setTimeout(() => {
          armado = false;
          btn.textContent = original;
          btn.classList.remove('confirm');
        }, 3000);
        return;
      }
      clearTimeout(timer);
      armado = false;
      btn.textContent = original;
      btn.classList.remove('confirm');
      acao();
    });
  }

  buttons.start.addEventListener('click', () => { ctx(); sendMsg({ type: 'host:start' }); });
  buttons.draw.addEventListener('click', () => {
    if (buttons.draw.disabled) return;
    ctx();
    buttons.draw.disabled = true;
    sendMsg({ type: 'host:draw' });
  });
  comConfirmacao(buttons.undo, () => sendMsg({ type: 'host:undo' }));
  comConfirmacao(buttons.kickall, () => {
    limparJogoSalvo();
    sendMsg({ type: 'host:kickall' });
  });
  comConfirmacao(buttons.restart, () => { limparJogoSalvo(); sendMsg({ type: 'host:restart' }); });
  comConfirmacao(buttons.newcards, () => { limparJogoSalvo(); sendMsg({ type: 'host:restart', novasCartelas: true }); });
  buttons.start.addEventListener('click', limparJogoSalvo);
  buttons.recover.addEventListener('click', () => {
    const salvo = lerJogoSalvo();
    if (salvo) sendMsg({ type: 'host:restore', sorteadas: salvo.sorteadas, partida: salvo.partida });
  });
  buttons.showbingo.addEventListener('click', () => el('bingo-overlay').classList.add('show'));
  buttons.newgame.addEventListener('click', () => {
    limparJogoSalvo();
    sendMsg({ type: 'host:newgame' });
  });

  document.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' && e.code !== 'Enter') return;
    if (el('bingo-overlay').classList.contains('show')) {
      el('bingo-overlay').classList.remove('show');
      e.preventDefault();
      return;
    }
    if (screens.game.classList.contains('active') && !buttons.draw.disabled) {
      e.preventDefault();
      buttons.draw.click();
    }
  });

  connect();
})();
