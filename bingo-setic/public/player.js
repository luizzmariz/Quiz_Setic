(function () {
  const screens = {
    join: document.getElementById('screen-join'),
    card: document.getElementById('screen-card'),
    kicked: document.getElementById('screen-kicked'),
  };
  const el = (id) => document.getElementById(id);
  const DIAGONAIS = [[0, 4, 8], [2, 4, 6]];

  let ws;
  let myPlayerId = localStorage.getItem('bingoPlayerId');
  let st = null; // último estado recebido
  let resultadoMostrado = null; // chave do último resultado exibido
  let girando = false;
  // marcação: 1º toque arma a palavra, 2º toque (em até 4s) confirma
  let armada = null;
  let armadaTimer = null;

  // estado da janela de poder
  const poderUI = { aberta: false, minimizada: false, acao: null, alvoId: null, enviando: false };

  function showScreen(name) {
    Object.entries(screens).forEach(([key, s]) => s.classList.toggle('active', key === name));
  }
  function sendMsg(msg) {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws`);
    ws.addEventListener('open', () => {
      if (myPlayerId) sendMsg({ type: 'player:rejoin', playerId: myPlayerId });
    });
    ws.addEventListener('message', (evt) => handleMessage(JSON.parse(evt.data)));
    ws.addEventListener('close', () => setTimeout(connect, 1500));
  }

  // Sinal de vida a cada 25s: evita que a conexão caia por inatividade
  setInterval(() => sendMsg({ type: 'ping' }), 25000);

  function lerCartelaSalva() {
    try { return JSON.parse(localStorage.getItem('bingoCartela') || 'null'); } catch { return null; }
  }

  function handleMessage(msg) {
    switch (msg.type) {
      case 'connected':
        el('pin-preview').textContent = 'sala ' + msg.pin;
        if (msg.titulo) el('join-title').innerHTML = escapeHtml(msg.titulo) + '<span class="cursor"></span>';
        if (msg.subtitulo) el('join-subtitle').textContent = msg.subtitulo;
        if (msg.titulo) document.title = msg.titulo;
        if (!myPlayerId) showScreen('join');
        break;

      case 'rejoin:fail': {
        // O servidor reiniciou e não conhece mais este celular: devolve a cartela guardada
        const salva = lerCartelaSalva();
        if (salva && salva.playerId === myPlayerId) sendMsg({ type: 'player:restore', ...salva });
        else handleMessage({ type: 'error', message: 'Sessão não encontrada, entre novamente.' });
        break;
      }

      case 'kicked':
        // o mestre resetou os jogadores: apaga tudo que estava guardado neste celular
        myPlayerId = null;
        st = null;
        localStorage.removeItem('bingoPlayerId');
        localStorage.removeItem('bingoCartela');
        pararRoleta();
        resultadoMostrado = null;
        poderUI.aberta = false;
        poderUI.minimizada = false;
        el('poder-sheet').classList.remove('show');
        el('poder-fab').classList.remove('show');
        el('bingo-overlay').classList.remove('show');
        el('toast').classList.remove('show');
        if (msg.pin) el('pin-preview').textContent = 'sala ' + msg.pin;
        el('name-input').value = '';
        el('join-error').textContent = '';
        showScreen('kicked');
        if (navigator.vibrate) navigator.vibrate(200);
        break;

      case 'error':
        myPlayerId = null;
        localStorage.removeItem('bingoPlayerId');
        localStorage.removeItem('bingoCartela');
        el('join-error').textContent = msg.message;
        showScreen('join');
        break;

      case 'player:state':
        aplicarEstado(msg, null);
        showScreen('card');
        break;

      case 'draw:start':
        girarRoleta(msg.restantes || [], msg.duracaoMs || 4500);
        break;

      case 'draw:result':
        pararRoleta();
        aplicarEstado(msg, msg.palavra);
        popPalavra();
        break;

      case 'poder:aviso':
        poderUI.enviando = false;
        fecharPoder();
        toast(`${msg.emoji} ${msg.texto}`);
        if (navigator.vibrate) navigator.vibrate([80, 60, 80]);
        break;

      case 'poder:erro':
        poderUI.enviando = false;
        poderUI.alvoId = null;
        toast('⚠️ ' + msg.message, true);
        renderPoder();
        break;

      default:
        break;
    }
  }

  // ---------- Estado / cartela ----------
  function palavraValida(w) {
    return st.sorteadas.includes(w) && !st.animais.some((a) => a.palavra === w);
  }
  const marcou = (w) => st.marcadas.includes(w);
  // pode tocar nas palavras? (partida rolando, ou BINGO de outra pessoa na tela)
  function podeMarcar() {
    return st && st.status !== 'lobby' && !(st.resultado && st.resultado.pedi);
  }

  function aplicarEstado(s, palavraNova) {
    const poderAntes = st ? st.poder : null;
    st = s;
    myPlayerId = s.playerId;
    localStorage.setItem('bingoPlayerId', myPlayerId);
    localStorage.setItem(
      'bingoCartela',
      JSON.stringify({ playerId: s.playerId, name: s.name, cartela: s.cartela, cartelaNum: s.cartelaNum, poder: s.poder, animais: s.animais, marcadas: s.marcadas })
    );

    el('card-num').textContent = 'CARTELA ' + String(s.cartelaNum).padStart(2, '0');
    el('card-name').textContent = s.name;
    el('card-total').textContent = s.cartela.length;

    renderGrid(palavraNova);

    const qtd = s.marcadas.length;
    el('card-count').textContent = qtd;

    // Painel da última palavra (não mexe enquanto a roleta está girando)
    if (!girando) {
      const box = el('last-draw');
      box.classList.toggle('faz', !!s.ultimaEhAnimal);
      box.classList.remove('hit');
      if (s.ultima) {
        if (s.ultimaEhAnimal) {
          el('last-word').textContent = '🐾 ' + s.ultima;
          el('last-label').textContent = 'palavra secreta! os animais foram embora';
        } else {
          el('last-word').textContent = s.ultima;
          el('last-label').textContent = `última palavra (${s.sorteadas.length}ª rodada)`;
        }
      } else {
        el('last-word').textContent = '···';
        el('last-label').textContent =
          s.status === 'lobby'
            ? s.partida > 1 ? `partida ${s.partida}: aguardando o mestre começar` : 'aguardando o mestre começar'
            : 'olha pro telão!';
      }
    }

    // Linha de status
    const status = el('status-line');
    status.classList.remove('win', 'warn');
    if (s.resultado) {
      status.textContent = s.resultado.pedi
        ? 'Seu BINGO está com o mestre para conferir.'
        : s.resultado.tipo === 'empate'
          ? `EMPATE entre ${juntarNomes(s.resultado.nomes)}. O mestre vai conferir.`
          : `${s.resultado.nomes[0]} gritou BINGO. O mestre vai conferir.`;
      status.classList.add('win');
    } else if (s.animais.length) {
      const r = Math.min(...s.animais.map((a) => a.rodadas));
      status.textContent = `${s.animais.map((a) => a.emoji).join('')} Tem bicho na sua cartela! Não dá pra marcar essa palavra até ele ir embora (${r === 1 ? 'na próxima rodada' : `em ${r} rodadas`}) ou sair a palavra secreta.`;
      status.classList.add('warn');
    } else if (s.status !== 'lobby') {
      const falta = s.cartela.length - qtd;
      status.textContent =
        qtd === 0
          ? 'Saiu uma palavra sua? Toque nela e confirme para marcar.'
          : falta === 1
            ? 'Falta só 1 palavra! Marcou as 9, é BINGO.'
            : `Faltam ${falta} palavras`;
    } else {
      status.textContent = s.partida > 1 ? `Partida ${s.partida}: sua cartela nova está pronta. Boa sorte!` : 'Sua cartela está pronta. Boa sorte!';
    }

    mostrarResultado(s);

    // Poder
    if (s.poder === 'pendente' && poderAntes !== 'pendente') {
      poderUI.aberta = true;
      poderUI.minimizada = false;
      poderUI.acao = null;
      poderUI.alvoId = null;
      if (navigator.vibrate) navigator.vibrate([100, 50, 100, 50, 200]);
    }
    if (s.poder !== 'pendente') {
      poderUI.aberta = false;
      poderUI.minimizada = false;
    }
    renderPoder();
  }

  function renderGrid(palavraNova) {
    const grid = el('bingo-grid');
    grid.innerHTML = '';
    // diagonal que valeu poder: marcada pelo jogador e conferida
    const diag = DIAGONAIS.find((d) => d.every((i) => marcou(st.cartela[i]) && palavraValida(st.cartela[i])));
    const tocavel = podeMarcar();
    if (armada && (!tocavel || !st.cartela.includes(armada) || st.animais.some((a) => a.palavra === armada))) armada = null;
    st.cartela.forEach((p, i) => {
      const cell = document.createElement('div');
      cell.className = 'cell';
      cell.dataset.palavra = p;
      const animal = st.animais.find((a) => a.palavra === p);
      if (animal) {
        cell.classList.add('animal');
        cell.innerHTML = `<span class="bicho"></span><span class="txt small"></span><span class="badge mono"></span>`;
        cell.querySelector('.bicho').textContent = animal.emoji;
        cell.querySelector('.txt').textContent = p;
        cell.querySelector('.badge').textContent = animal.rodadas;
      } else {
        const txt = document.createElement('span');
        txt.className = 'txt';
        txt.textContent = p;
        cell.appendChild(txt);
        if (marcou(p)) {
          if (p === palavraNova) {
            cell.classList.add('just-marked');
            requestAnimationFrame(() => requestAnimationFrame(() => cell.classList.add('marked')));
          } else {
            cell.classList.add('marked');
          }
        }
        if (tocavel) {
          cell.classList.add('tap');
          cell.setAttribute('role', 'button');
          cell.tabIndex = 0;
          cell.setAttribute('aria-label', marcou(p) ? `Desmarcar ${p}` : `Marcar ${p}`);
          if (armada === p) {
            cell.classList.add('armed');
            const pergunta = document.createElement('span');
            pergunta.className = 'pergunta mono';
            pergunta.textContent = marcou(p) ? 'desmarcar?' : 'marcar?';
            cell.appendChild(pergunta);
          }
          cell.addEventListener('click', () => tocarPalavra(p));
          cell.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              tocarPalavra(p);
            }
          });
        }
      }
      if (diag && diag.includes(i)) cell.classList.add('diag');
      grid.appendChild(cell);
    });
  }

  function tocarPalavra(p) {
    if (!podeMarcar()) return;
    clearTimeout(armadaTimer);
    if (armada === p) {
      // 2º toque: confirma
      armada = null;
      const marcar = !marcou(p);
      // mostra na hora; o servidor manda o estado oficial logo em seguida
      st.marcadas = marcar ? [...st.marcadas, p] : st.marcadas.filter((w) => w !== p);
      renderGrid(marcar ? p : null);
      el('card-count').textContent = st.marcadas.length;
      sendMsg({ type: 'player:marcar', palavra: p, marcar });
      if (navigator.vibrate) navigator.vibrate(40);
      return;
    }
    armada = p;
    armadaTimer = setTimeout(() => {
      armada = null;
      if (st) renderGrid(null);
    }, 4000);
    renderGrid(null);
  }

  // ---------- Fim de partida ----------
  function juntarNomes(nomes) {
    return nomes.length <= 1 ? nomes.join('') : nomes.slice(0, -1).join(', ') + ' e ' + nomes[nomes.length - 1];
  }

  function mostrarResultado(s) {
    const overlay = el('bingo-overlay');
    const r = s.resultado;
    if (!r) {
      overlay.classList.remove('show');
      resultadoMostrado = null;
      return;
    }
    const chave = `${s.partida}|${r.tipo}|${r.nomes.join(',')}|${r.desempate ? 'd' : ''}`;
    if (chave === resultadoMostrado) return;
    resultadoMostrado = chave;

    const outros = r.nomes.filter((n) => n !== s.name);
    if (r.tipo === 'empate') {
      el('fim-titulo').textContent = 'EMPATE!';
      el('fim-texto').textContent = r.pedi
        ? `Você e ${juntarNomes(outros)} completaram a cartela!`
        : `${juntarNomes(r.nomes)} completaram a cartela!`;
      el('fim-sub').textContent = 'O mestre vai conferir as cartelas e desempatar. Olha pro telão!';
    } else if (r.desempate) {
      el('fim-titulo').textContent = 'BINGO!';
      el('fim-texto').textContent = r.euVenci ? 'Você venceu o desempate!' : `${r.nomes[0]} venceu o desempate!`;
      el('fim-sub').textContent = 'Fim da partida. Aguarde o mestre começar a próxima.';
    } else {
      el('fim-titulo').textContent = 'BINGO!';
      el('fim-texto').textContent = r.euVenci ? 'Você gritou BINGO!' : `${r.nomes[0]} gritou BINGO!`;
      el('fim-sub').textContent = r.euVenci ? 'O mestre está conferindo sua cartela.' : 'O mestre vai conferir a cartela.';
    }
    overlay.classList.toggle('vitoria', r.euVenci);
    // espera um instante para a pessoa ver a última palavra sendo riscada
    setTimeout(() => {
      if (resultadoMostrado !== chave) return;
      overlay.classList.add('show');
      if (navigator.vibrate) navigator.vibrate(r.euVenci ? [200, 80, 200, 80, 400] : [150, 80, 150]);
    }, r.pedi ? 400 : 0);
  }

  // ---------- Poder ----------
  function renderPoder() {
    const sheet = el('poder-sheet');
    const fab = el('poder-fab');
    const pendente = st && st.poder === 'pendente';
    sheet.classList.toggle('show', pendente && poderUI.aberta && !poderUI.minimizada);
    fab.classList.toggle('show', pendente && poderUI.minimizada);
    if (!pendente) return;

    el('step-escolha').classList.toggle('active', !poderUI.acao);
    el('step-alvo').classList.toggle('active', !!poderUI.acao);
    if (!poderUI.acao) return;

    el('alvo-titulo').textContent =
      poderUI.acao === 'trocar' ? '🔄 Trocar de cartela com quem?' : '🐔 Transformar a palavra de quem?';
    el('alvo-dica').textContent =
      poderUI.acao === 'trocar'
        ? 'Vocês trocam as cartelas inteiras, com o que já estiver marcado.'
        : 'Uma palavra já marcada dele vira galinha, porco ou vaca por 2 rodadas.';

    const list = el('alvo-list');
    list.innerHTML = '';
    if (!st.alvos.length) {
      list.innerHTML = '<div class="muted alvo-vazio">Nenhum outro jogador disponível agora.</div>';
    }
    // se o alvo escolhido sumiu da lista (bateu, saiu), desmarca
    if (poderUI.alvoId && !st.alvos.some((a) => a.id === poderUI.alvoId)) poderUI.alvoId = null;
    st.alvos.forEach((a) => {
      const bloqueado = poderUI.acao === 'animal' && !a.podeAnimal;
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'alvo-row' + (poderUI.alvoId === a.id ? ' selected' : '');
      row.disabled = bloqueado;
      row.innerHTML = `<span class="alvo-nome"></span><span class="alvo-info mono"></span>`;
      row.querySelector('.alvo-nome').textContent = a.name;
      row.querySelector('.alvo-info').textContent = bloqueado ? 'nada marcado' : `${a.marcadas}/${st.cartela.length}`;
      row.addEventListener('click', () => {
        poderUI.alvoId = a.id;
        renderPoder();
      });
      list.appendChild(row);
    });

    const alvo = st.alvos.find((a) => a.id === poderUI.alvoId);
    const btn = el('poder-confirmar');
    btn.disabled = !alvo || poderUI.enviando;
    btn.textContent = poderUI.enviando
      ? 'Enviando...'
      : !alvo
        ? 'Escolha um jogador'
        : poderUI.acao === 'trocar'
          ? `Trocar com ${alvo.name}`
          : `Transformar ${alvo.name}`;
  }

  function fecharPoder() {
    poderUI.aberta = false;
    poderUI.minimizada = false;
    poderUI.acao = null;
    poderUI.alvoId = null;
    renderPoder();
  }

  document.querySelectorAll('[data-acao]').forEach((b) =>
    b.addEventListener('click', () => {
      poderUI.acao = b.dataset.acao;
      poderUI.alvoId = null;
      renderPoder();
    })
  );
  el('poder-voltar').addEventListener('click', () => {
    poderUI.acao = null;
    poderUI.alvoId = null;
    renderPoder();
  });
  el('poder-depois').addEventListener('click', () => {
    poderUI.minimizada = true;
    renderPoder();
  });
  el('poder-fab').addEventListener('click', () => {
    poderUI.aberta = true;
    poderUI.minimizada = false;
    renderPoder();
  });
  el('poder-confirmar').addEventListener('click', () => {
    if (!poderUI.alvoId || poderUI.enviando) return;
    poderUI.enviando = true;
    renderPoder();
    sendMsg({ type: 'player:poder', acao: poderUI.acao, alvoId: poderUI.alvoId });
    // se nada voltar em alguns segundos, libera o botão de novo
    setTimeout(() => {
      if (poderUI.enviando) {
        poderUI.enviando = false;
        renderPoder();
      }
    }, 5000);
  });

  let toastTimer;
  function toast(texto, erro = false) {
    const t = el('toast');
    t.textContent = texto;
    t.classList.toggle('erro', erro);
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), erro ? 4000 : 6500);
  }
  el('toast').addEventListener('click', () => el('toast').classList.remove('show'));

  // ---------- Roleta no celular ----------
  // O celular não sabe qual palavra saiu: ele só gira pelas palavras que
  // ainda faltam, desacelerando, até o servidor mandar o resultado.
  let roletaTimers = [];

  function girarRoleta(restantes, duracaoMs) {
    pararRoleta();
    girando = true;
    const box = el('last-draw');
    box.classList.remove('hit', 'landed', 'faz');
    box.classList.add('drawing');
    el('last-label').textContent = 'sorteando...';
    if (!restantes.length) return;

    let t = 0;
    let gap = 55;
    let anterior = null;
    const fim = duracaoMs - 150;
    while (t < fim) {
      let p;
      do { p = restantes[Math.floor(Math.random() * restantes.length)]; } while (restantes.length > 1 && p === anterior);
      anterior = p;
      const palavra = p;
      roletaTimers.push(setTimeout(() => mostrarNaRoleta(palavra), t));
      t += gap;
      gap *= 1.07;
    }
  }

  function mostrarNaRoleta(palavra) {
    const w = el('last-word');
    w.textContent = palavra;
    w.classList.remove('tick');
    void w.offsetWidth;
    w.classList.add('tick');
    document.querySelectorAll('.cell.flash').forEach((c) => c.classList.remove('flash'));
    const cell = [...document.querySelectorAll('.cell')].find((c) => c.dataset.palavra === palavra);
    if (cell) cell.classList.add('flash');
  }

  function pararRoleta() {
    roletaTimers.forEach(clearTimeout);
    roletaTimers = [];
    girando = false;
    el('last-draw').classList.remove('drawing');
    el('last-word').classList.remove('tick');
    document.querySelectorAll('.cell.flash').forEach((c) => c.classList.remove('flash'));
  }

  function popPalavra() {
    const box = el('last-draw');
    box.classList.remove('landed');
    void box.offsetWidth;
    box.classList.add('landed');
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  el('join-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = el('name-input').value.trim();
    if (!name) return;
    el('join-error').textContent = '';
    sendMsg({ type: 'player:join', name });
  });

  el('btn-reconectar').addEventListener('click', () => {
    showScreen('join');
    el('name-input').focus();
  });

  el('bingo-close').addEventListener('click', () => el('bingo-overlay').classList.remove('show'));

  connect();
})();
