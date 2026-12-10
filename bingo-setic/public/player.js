(function () {
  const screens = {
    join: document.getElementById('screen-join'),
    card: document.getElementById('screen-card'),
  };
  const el = (id) => document.getElementById(id);

  let ws;
  let myPlayerId = localStorage.getItem('bingoPlayerId');
  let cartela = [];
  let sorteadas = [];
  let bingoMostrado = false;

  function showScreen(name) {
    Object.entries(screens).forEach(([key, s]) => s.classList.toggle('active', key === name));
  }

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws`);
    ws.addEventListener('open', () => {
      if (myPlayerId) ws.send(JSON.stringify({ type: 'player:rejoin', playerId: myPlayerId }));
    });
    ws.addEventListener('message', (evt) => handleMessage(JSON.parse(evt.data)));
    ws.addEventListener('close', () => setTimeout(connect, 1500));
  }

  // Sinal de vida a cada 25s: evita que a conexão caia por inatividade
  setInterval(() => {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'ping' }));
  }, 25000);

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
        if (salva && salva.playerId === myPlayerId) {
          ws.send(JSON.stringify({ type: 'player:restore', ...salva }));
        } else {
          handleMessage({ type: 'error', message: 'Sessão não encontrada, entre novamente.' });
        }
        break;
      }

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
        if (msg.tenho && navigator.vibrate) navigator.vibrate(msg.bingo ? [200, 80, 200, 80, 400] : 120);
        break;

      default:
        break;
    }
  }

  function aplicarEstado(s, palavraNova) {
    myPlayerId = s.playerId;
    localStorage.setItem('bingoPlayerId', myPlayerId);
    localStorage.setItem('bingoCartela', JSON.stringify({ playerId: s.playerId, name: s.name, cartela: s.cartela, cartelaNum: s.cartelaNum }));
    cartela = s.cartela;
    sorteadas = s.sorteadas;

    el('card-num').textContent = 'CARTELA ' + String(s.cartelaNum).padStart(2, '0');
    el('card-name').textContent = s.name;
    el('card-total').textContent = cartela.length;

    renderGrid(palavraNova);

    const qtd = cartela.filter((p) => sorteadas.includes(p)).length;
    el('card-count').textContent = qtd;

    // Painel da última palavra
    const box = el('last-draw');
    if (s.ultima) {
      el('last-word').textContent = s.ultima;
      const tenho = cartela.includes(s.ultima);
      box.classList.toggle('hit', tenho);
      el('last-label').textContent = tenho ? 'você tem essa! ✓' : `última palavra (${sorteadas.length}ª)`;
    } else {
      box.classList.remove('hit');
      el('last-word').textContent = '···';
      el('last-label').textContent = s.status === 'lobby' ? 'aguardando o mestre começar' : 'olha pro telão!';
    }

    // Linha de status / vencedores
    const status = el('status-line');
    status.classList.remove('win');
    if (s.bingo) {
      status.textContent = 'BINGO! Você completou a cartela.';
      status.classList.add('win');
    } else if (s.vencedores && s.vencedores.length) {
      status.textContent = 'Já bateu: ' + s.vencedores.join(', ');
    } else if (s.status !== 'lobby') {
      const falta = cartela.length - qtd;
      status.textContent = falta === 1 ? 'Falta só 1 palavra!' : `Faltam ${falta} palavras`;
    } else {
      status.textContent = 'Sua cartela está pronta. Boa sorte!';
    }

    if (s.bingo && !bingoMostrado) {
      bingoMostrado = true;
      el('bingo-overlay').classList.add('show');
    }
    if (!s.bingo) bingoMostrado = false;
  }

  // ---------- Roleta no celular ----------
  // O celular não sabe qual palavra saiu: ele só gira pelas palavras que
  // ainda faltam, desacelerando, até o servidor mandar o resultado.
  let roletaTimers = [];

  function girarRoleta(restantes, duracaoMs) {
    pararRoleta();
    const box = el('last-draw');
    box.classList.remove('hit', 'landed');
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
    void w.offsetWidth; // reinicia a animação
    w.classList.add('tick');
    // a célula da cartela com essa palavra pisca quando a roleta passa por ela
    document.querySelectorAll('.cell.flash').forEach((c) => c.classList.remove('flash'));
    const cell = [...document.querySelectorAll('.cell')].find((c) => c.dataset.palavra === palavra);
    if (cell) cell.classList.add('flash');
  }

  function pararRoleta() {
    roletaTimers.forEach(clearTimeout);
    roletaTimers = [];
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

  function renderGrid(palavraNova) {
    const grid = el('bingo-grid');
    grid.innerHTML = '';
    cartela.forEach((p) => {
      const cell = document.createElement('div');
      cell.className = 'cell';
      cell.dataset.palavra = p;
      const txt = document.createElement('span');
      txt.className = 'txt';
      txt.textContent = p;
      cell.appendChild(txt);
      if (sorteadas.includes(p)) {
        if (p === palavraNova) {
          // entra sem risco e anima o risco logo em seguida
          cell.classList.add('just-marked');
          requestAnimationFrame(() => requestAnimationFrame(() => cell.classList.add('marked')));
        } else {
          cell.classList.add('marked');
        }
      }
      grid.appendChild(cell);
    });
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  el('join-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = el('name-input').value.trim();
    if (!name) return;
    el('join-error').textContent = '';
    ws.send(JSON.stringify({ type: 'player:join', name }));
  });

  el('bingo-close').addEventListener('click', () => el('bingo-overlay').classList.remove('show'));

  connect();
})();
