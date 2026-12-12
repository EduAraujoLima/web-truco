/* Truco Mineiro — cliente */
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };

  // ---------- Identidade ----------
  const store = {
    get: (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* modo privado */ } },
  };
  let myId = store.get('truco.id');
  if (!myId || !/^[a-zA-Z0-9_-]{8,64}$/.test(myId)) {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    myId = 'p' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    store.set('truco.id', myId);
  }
  const nameInput = $('#nome');
  nameInput.value = store.get('truco.nome', '');
  const myName = () => nameInput.value.trim();

  // ---------- Cartas ----------
  const SUIT = { paus: '♣︎', copas: '♥︎', espadas: '♠︎', ouros: '♦︎' };
  const SUIT_NAME = { paus: 'paus', copas: 'copas', espadas: 'espadas', ouros: 'ouros' };
  const RANK_NAME = { A: 'Ás', K: 'Rei', J: 'Valete', Q: 'Dama' };
  const MANILHAS = [
    { rank: '4', suit: 'paus', manilha: 'Zap' },
    { rank: '7', suit: 'copas', manilha: 'Copas' },
    { rank: 'A', suit: 'espadas', manilha: 'Espadilha' },
    { rank: '7', suit: 'ouros', manilha: 'Pica-fumo' },
  ];

  function cardEl(card, extra = '') {
    if (!card || card.back) {
      const back = el('div', `carta costas ${extra}`);
      back.setAttribute('aria-label', 'Carta virada');
      return back;
    }
    const red = card.suit === 'copas' || card.suit === 'ouros';
    const c = el('div', `carta ${red ? 'vermelha' : ''} ${card.manilha ? 'e-manilha' : ''} ${extra}`);
    const label = `${RANK_NAME[card.rank] || card.rank} de ${SUIT_NAME[card.suit]}${card.manilha ? `, ${card.manilha}` : ''}`;
    c.setAttribute('aria-label', label);
    c.setAttribute('role', 'img');
    for (const pos of ['', 'baixo']) {
      const k = el('span', `canto ${pos}`);
      k.append(el('b', '', card.rank), el('i', '', SUIT[card.suit]));
      c.append(k);
    }
    c.append(el('span', 'naipe', SUIT[card.suit]));
    if (card.manilha) c.append(el('span', 'manilha', card.manilha));
    return c;
  }

  // Leque das manilhas na tela inicial
  (() => {
    const leque = $('.leque');
    const angles = [-21, -7, 7, 21];
    MANILHAS.forEach((m, i) => {
      const c = cardEl(m);
      c.style.transform = `translateX(-50%) rotate(${angles[i]}deg)`;
      c.style.animationDelay = `${i * 80}ms`;
      leque.append(c);
    });
    const r = $('#regras-manilhas');
    MANILHAS.forEach((m) => r.append(cardEl(m)));
  })();

  // ---------- Som e vibração ----------
  let soundOn = store.get('truco.som', '1') === '1';
  let audio = null;
  function tone(freq, dur, type = 'triangle', gain = 0.12, delay = 0) {
    if (!soundOn) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      const t = audio.currentTime + delay;
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.type = type;
      o.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(gain, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(audio.destination);
      o.start(t);
      o.stop(t + dur);
    } catch { /* sem áudio */ }
  }
  const sfx = {
    card: () => tone(180, 0.08, 'square', 0.05),
    turn: () => { tone(660, 0.09); tone(880, 0.12, 'triangle', 0.1, 0.09); },
    truco: () => { tone(220, 0.18, 'sawtooth', 0.08); tone(330, 0.25, 'sawtooth', 0.08, 0.15); },
    win: () => [523, 659, 784].forEach((f, i) => tone(f, 0.18, 'triangle', 0.1, i * 0.12)),
  };
  const buzz = (p) => { if (navigator.vibrate) try { navigator.vibrate(p); } catch { /* ignora */ } };
  document.addEventListener('pointerdown', () => {
    if (soundOn && !audio) try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* ignora */ }
  }, { once: true });

  // ---------- Aviso ----------
  let avisoTimer;
  function aviso(msg, ms = 2600) {
    const a = $('#aviso');
    a.textContent = msg;
    a.classList.add('on');
    clearTimeout(avisoTimer);
    avisoTimer = setTimeout(() => a.classList.remove('on'), ms);
  }

  // ---------- Conexão ----------
  const socket = io({ transports: ['websocket', 'polling'] });
  let state = null;
  let joinedOnce = false;

  // Só manda ações depois que o servidor reconheceu quem é este jogador.
  let markReady;
  let ready = new Promise((r) => { markReady = r; });
  const resetReady = () => { ready = new Promise((r) => { markReady = r; }); };

  async function send(event, data = {}) {
    const ok = await Promise.race([ready.then(() => true), new Promise((r) => setTimeout(() => r(false), 10000))]);
    if (!ok) { aviso('Sem conexão com o servidor. Tentando de novo…'); return false; }
    return new Promise((resolve) => {
      socket.timeout(8000).emit(event, data, (err, res) => {
        if (err) { aviso('Sem resposta do servidor. Verifique a conexão.'); return resolve(false); }
        if (!res.ok) { aviso(res.error); return resolve(false); }
        resolve(true);
      });
    });
  }

  socket.on('connect', () => {
    $('#conexao').hidden = true;
    socket.emit('ola', { id: myId, name: myName() }, (res) => {
      if (!res || !res.ok) return;
      markReady();
      if (!res.room) {
        state = null;
        render();
        const code = new URLSearchParams(location.search).get('sala');
        if (code && !joinedOnce) {
          $('#codigo').value = code.toUpperCase().slice(0, 4);
          if (myName()) entrar(code);
          else { nameInput.focus(); aviso('Coloque seu nome e toque em Entrar.'); }
        }
      }
    });
  });
  socket.on('disconnect', () => { $('#conexao').hidden = false; resetReady(); });
  socket.on('substituido', () => {
    aviso('Você abriu a mesa em outra aba ou aparelho.', 6000);
  });
  socket.on('estado', (s) => {
    const prev = state;
    state = s;
    joinedOnce = true;
    if (s.chat) { chatLog.length = 0; chatLog.push(...s.chat); renderChatLog(); }
    syncUrl();
    render(prev);
    if (s.events && s.events.length) playEvents(s.events, prev);
  });
  socket.on('chat', (msg) => {
    chatLog.push(msg);
    if (chatLog.length > 30) chatLog.shift();
    renderChatLog();
    if (msg.seat !== null && msg.seat !== undefined && state && state.game) balao(msg.seat, msg.text, false);
    else if (state && !state.game) aviso(`${msg.name}: ${msg.text}`);
    if ($('#folha-chat').hidden) $('#chat-btn').textContent = '💬•';
  });

  function syncUrl() {
    const code = state && state.room ? state.room.code : null;
    const url = new URL(location.href);
    if (code) url.searchParams.set('sala', code);
    else url.searchParams.delete('sala');
    if (url.href !== location.href) history.replaceState(null, '', url);
  }

  // ---------- Início ----------
  function needName() {
    const n = myName();
    if (!n) { nameInput.focus(); aviso('Primeiro, diga seu nome.'); return null; }
    store.set('truco.nome', n);
    return n;
  }
  $('#form-nome').addEventListener('submit', (e) => { e.preventDefault(); nameInput.blur(); });
  document.querySelectorAll('[data-criar]').forEach((b) => b.addEventListener('click', async () => {
    const name = needName();
    if (!name) return;
    b.disabled = true;
    await send('criar', { name, mode: Number(b.dataset.criar) });
    b.disabled = false;
  }));
  async function entrar(code) {
    const name = needName();
    if (!name) return;
    code = String(code || '').trim().toUpperCase();
    if (code.length !== 4) return aviso('O código tem 4 letras.');
    await send('entrar', { name, code });
  }
  $('#form-entrar').addEventListener('submit', (e) => { e.preventDefault(); entrar($('#codigo').value); });
  $('#codigo').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, ''); });

  // ---------- Folhas ----------
  const sheets = ['#folha-resposta', '#folha-dez', '#folha-chat', '#folha-menu', '#folha-regras'];
  function openSheet(id) {
    sheets.forEach((s) => { $(s).hidden = s !== id; });
    $('#veu').hidden = false;
  }
  function closeSheets(except) {
    sheets.forEach((s) => { if (s !== except) $(s).hidden = true; });
    $('#veu').hidden = !except || $(except).hidden;
  }
  $('#veu').addEventListener('click', () => {
    // Resposta de truco e mão de dez não fecham tocando fora: precisam de decisão.
    if (!$('#folha-resposta').hidden || !$('#folha-dez').hidden) return;
    closeSheets();
  });
  $('#ver-regras').addEventListener('click', () => openSheet('#folha-regras'));
  $('#menu-regras').addEventListener('click', () => openSheet('#folha-regras'));
  $('#fechar-regras').addEventListener('click', () => { closeSheets(); render(); });

  // ---------- Sala ----------
  async function share() {
    if (!state || !state.room) return;
    const url = `${location.origin}${location.pathname}?sala=${state.room.code}`;
    const text = `Bora um truco mineiro? Mesa ${state.room.code}`;
    if (navigator.share) {
      try { await navigator.share({ title: 'Truco Mineiro', text, url }); return; } catch { /* cancelado */ }
    }
    try {
      await navigator.clipboard.writeText(`${text}: ${url}`);
      aviso('Link copiado. É só colar no grupo.');
    } catch {
      aviso(`Código da mesa: ${state.room.code}`);
    }
  }
  $('#compartilhar').addEventListener('click', share);
  $('#menu-convidar').addEventListener('click', () => { closeSheets(); share(); });
  async function sair() {
    closeSheets();
    if (!confirm('Sair da mesa?')) return;
    await send('sair');
    state = null;
    syncUrl();
    render();
  }
  $('#sair-sala').addEventListener('click', sair);
  $('#menu-sair').addEventListener('click', sair);
  $('#fim-sair').addEventListener('click', sair);
  $('#iniciar').addEventListener('click', () => send('iniciar'));
  $('#fim-revanche').addEventListener('click', () => send('iniciar'));
  $('#fim-sala').addEventListener('click', () => send('voltarSala'));

  const relOf = (seat) => {
    const n = state.room.mode;
    const base = state.you.seat ?? 0;
    return (seat - base + n) % n;
  };
  const teamOf = (seat) => seat % 2;
  const myTeam = () => (state.you.seat === null ? 0 : teamOf(state.you.seat));

  function renderSala() {
    const { room, you } = state;
    $('#sala-codigo').textContent = room.code;
    const box = $('#lugares');
    box.replaceChildren();
    box.classList.toggle('dois', room.mode === 2);
    const areas = room.mode === 4 ? ['baixo', 'dir', 'topo', 'esq'] : ['baixo', 'topo'];
    const meio = el('div', 'meio', room.mode === 4 ? 'Parceiro senta na sua frente' : 'Mano a mano');
    box.append(meio);
    const host = you.host;
    room.seats.forEach((s, seat) => {
      const d = el('div', 'lugar');
      d.style.gridArea = areas[relOf(seat)];
      const nos = teamOf(seat) === myTeam();
      if (nos && room.mode === 4) d.classList.add('nos');
      if (seat === you.seat) d.classList.add('eu');
      if (s) {
        d.append(el('span', 'quem', seat === you.seat ? `${s.name} (você)` : s.name));
        d.append(el('span', 'dupla', room.mode === 4 ? (nos ? 'Sua dupla' : 'Dupla adversária') : (seat === you.seat ? 'Você' : 'Adversário')));
        if (!s.connected) d.append(el('span', 'off', 'desconectado'));
        if (s.bot && host) {
          const b = el('button', 'btn btn-fraco', 'Tirar bot');
          b.addEventListener('click', () => send('bot', { seat, add: false }));
          d.append(b);
        }
      } else {
        d.append(el('span', 'dupla', room.mode === 4 ? (nos ? 'Lugar da sua dupla' : 'Lugar adversário') : 'Lugar vazio'));
        const sentar = el('button', 'btn btn-azul', 'Sentar aqui');
        sentar.addEventListener('click', () => send('sentar', { seat }));
        d.append(sentar);
        if (host) {
          const b = el('button', 'btn btn-fraco', 'Chamar bot');
          b.addEventListener('click', () => send('bot', { seat, add: true }));
          d.append(b);
        }
      }
      box.append(d);
    });
    const missing = room.seats.filter((s) => !s).length;
    const hostSeat = room.seats.find((s) => s && s.id === room.hostId);
    const hostName = hostSeat ? hostSeat.name : 'quem criou a mesa';
    $('#iniciar').hidden = !host;
    $('#iniciar').disabled = missing > 0;
    let dica;
    if (missing) dica = `Falta${missing > 1 ? 'm' : ''} ${missing} jogador${missing > 1 ? 'es' : ''}. Mande o código pra turma${host ? ' ou chame bots' : ''}.`;
    else dica = host ? 'Mesa completa. Pode começar!' : `Mesa completa. Esperando ${hostName} começar.`;
    if (room.spectators.length) dica += ` Assistindo: ${room.spectators.join(', ')}.`;
    $('#sala-dica').textContent = dica;
  }

  // ---------- Jogo ----------
  let selected = null;
  let handKey = '';
  let lastDeadline = 0;
  let lastScores = [0, 0];
  let shownPlays = new Set();
  let timerTotal = 1;
  let myTurnKey = '';

  const seatName = (seat) => (state.room.seats[seat] ? state.room.seats[seat].name : '—');
  const teamLabel = (team) => {
    if (state.room.mode === 2) {
      const seat = team; // no mano a mano, dupla = lugar
      return seat === state.you.seat ? 'Você' : seatName(seat);
    }
    return team === myTeam() ? 'Nós' : 'Eles';
  };

  function palitos(box, n, prev) {
    box.replaceChildren();
    const shown = Math.min(n, 12);
    for (let i = 0; i < shown; i++) {
      const p = el('i');
      if (i >= prev) p.classList.add('novo');
      box.append(p);
    }
  }

  function renderJogo(prev) {
    const g = state.game;
    const { room, you } = state;
    const n = room.mode;
    $('#mesa').classList.toggle('dois', n === 2);
    const mt = myTeam();

    // Placar
    const ours = g.scores[mt];
    const theirs = g.scores[1 - mt];
    const prevOurs = lastScores[mt];
    const prevTheirs = lastScores[1 - mt];
    $('#pts-nos').textContent = Math.min(ours, 12);
    $('#pts-eles').textContent = Math.min(theirs, 12);
    palitos($('#pal-nos'), ours, prevOurs);
    palitos($('#pal-eles'), theirs, prevTheirs);
    lastScores = g.scores.slice();
    if (n === 2) {
      $('.time.nos .time-nome').textContent = you.seat === null ? seatName(0) : 'Você';
      $('.time.eles .time-nome').textContent = seatName(you.seat === null ? 1 : 1 - you.seat);
    } else {
      $('.time.nos .time-nome').textContent = 'Nós';
      $('.time.eles .time-nome').textContent = 'Eles';
    }

    const vale = $('#vale');
    const special = g.special === 'dez' ? 'Mão de dez' : g.special === 'ferro' ? 'Ferro' : 'Vale';
    $('#vale-rotulo').textContent = special;
    $('#vale-valor').textContent = g.value ?? 2;
    vale.classList.toggle('especial', !!g.special);
    if (prev && prev.game && prev.game.value !== g.value && g.value > 2) {
      vale.classList.remove('subiu');
      void vale.offsetWidth;
      vale.classList.add('subiu');
    }

    // Assentos dos outros
    document.querySelectorAll('#mesa .assento').forEach((a) => {
      a.replaceChildren();
      a.className = 'assento';
      a.dataset.seat = '';
    });
    for (let seat = 0; seat < n; seat++) {
      const rel = relOf(seat);
      if (rel === 0) continue;
      const slot = n === 2 ? 2 : rel; // no mano a mano o adversário fica em cima
      const a = $(`#mesa .assento[data-rel="${slot}"]`);
      if (!a) continue;
      a.dataset.seat = seat;
      const s = room.seats[seat];
      if (teamOf(seat) === mt && n === 4) a.classList.add('parceiro');
      if (s && !s.connected) a.classList.add('off');
      if (g.pending.seats.includes(seat)) a.classList.add('vez');
      const av = el('div', 'avatar', (s ? s.name : '?').trim().charAt(0).toUpperCase());
      if (g.dealer === seat) av.append(el('span', 'dealer', 'pé'));
      a.append(av);
      a.append(el('div', 'nome', s ? s.name : '—'));
      const tag = !s ? '' : !s.connected ? 'caiu' : (teamOf(seat) === mt && n === 4 ? 'parceiro' : '');
      if (tag) a.append(el('div', 'tag', tag));
      const backs = el('div', 'costas-mao');
      for (let i = 0; i < (g.counts ? g.counts[seat] : 0); i++) backs.append(cardEl(null, 'mini'));
      a.append(backs);
      if (state.timeLeft !== null && g.pending.seats[0] === seat) {
        const bar = el('div', 'barra');
        bar.append(el('i'));
        a.append(bar);
      }
    }

    // Centro da mesa
    const centro = $('#centro');
    centro.replaceChildren();
    let plays = g.trick || [];
    let winner = null;
    let trickNo = (g.tricks || []).length;
    if (!plays.length && g.lastTrick) {
      plays = g.lastTrick.plays;
      winner = g.lastTrick.winnerSeat;
      trickNo -= 1;
    }
    const shownNow = new Set();
    plays.forEach((p) => {
      const j = el('div', 'jogada');
      j.dataset.rel = relOf(p.seat);
      if (winner === p.seat) j.classList.add('ganhou');
      const c = cardEl(p.hidden ? null : p.card);
      const k = `${g.handNumber}-${trickNo}-${p.seat}`;
      shownNow.add(k);
      if (shownPlays.has(k)) c.style.animation = 'none';
      j.append(c);
      centro.append(j);
    });
    shownPlays = shownNow;

    // Vazas
    const vz = $('#vazas');
    vz.replaceChildren();
    for (let i = 0; i < 3; i++) {
      const r = g.tricks ? g.tricks[i] : undefined;
      const dot = el('i');
      if (r === null) { dot.className = 'empate'; dot.title = 'Empatou'; }
      else if (r !== undefined) { dot.className = r === mt ? 'nos' : 'eles'; dot.title = r === mt ? 'Nossa' : 'Deles'; }
      vz.append(dot);
    }

    // Minha mão
    const mao = $('#minha-mao');
    const a = g.actions || {};
    const key = `${g.handNumber}:${(g.hand || []).map((c) => (c.back ? 'x' : c.rank + c.suit)).join(',')}`;
    if (key !== handKey) { selected = null; handKey = key; }
    if (!a.play) selected = null;
    mao.replaceChildren();
    mao.classList.toggle('pode', !!a.play);
    mao.classList.toggle('esperando', !a.play);
    if (you.seat === null) {
      for (let i = 0; i < (g.counts ? g.counts[0] : 0); i++) mao.append(cardEl(null));
    }
    (g.hand || []).forEach((card, i) => {
      const c = cardEl(card);
      c.tabIndex = a.play ? 0 : -1;
      if (selected === i) c.classList.add('sel');
      const choose = () => onCard(i);
      c.addEventListener('click', choose);
      c.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); } });
      mao.append(c);
    });
    $('#meu-nome').textContent = you.seat === null ? `Assistindo · ${seatName(0)}` : `${seatName(you.seat)}${g.dealer === you.seat ? ' · pé' : ''}`;

    // Ações
    const bt = $('#btn-truco');
    bt.hidden = !a.truco;
    if (a.truco) bt.textContent = `${a.truco.name}!`;
    $('#lbl-encoberta').hidden = !a.hide;
    if (!a.hide) $('#chk-encoberta').checked = false;
    $('#status').textContent = statusText();

    // Timer
    const timer = $('#timer');
    const mine = you.seat !== null && g.pending.seats.includes(you.seat);
    timer.classList.toggle('ativo', state.timeLeft !== null && mine);
    if (state.timeLeft !== null) {
      const deadline = Date.now() + state.timeLeft;
      const fresh = Math.abs(deadline - lastDeadline) > 600;
      lastDeadline = deadline;
      if (fresh) timerTotal = Math.max(1, state.timeLeft);
      const bars = [...document.querySelectorAll('#mesa .barra i')];
      if (mine) bars.push($('#timer i'));
      bars.forEach((b) => {
        const left = Math.max(0, deadline - Date.now());
        b.style.transition = 'none';
        b.style.transform = `scaleX(${fresh ? 1 : left / timerTotal})`;
        void b.offsetWidth;
        b.style.transition = `transform ${left}ms linear`;
        b.style.transform = 'scaleX(0)';
      });
    } else lastDeadline = 0;

    // Folhas de decisão
    if (a.respond) showResposta(g, a.respond);
    else if (!$('#folha-resposta').hidden) closeSheets();
    if (a.decide) showDez(g);
    else if (!$('#folha-dez').hidden) closeSheets();

    // Avisos de vez
    const turnKey = mine ? `${g.handNumber}-${(g.tricks || []).length}-${g.pending.kind}-${(g.trick || []).length}` : '';
    if (mine && turnKey !== myTurnKey) { sfx.turn(); buzz(40); }
    myTurnKey = turnKey;

    // Fim de jogo
    renderFim(g);
  }

  function statusText() {
    const g = state.game;
    const you = state.you;
    const mt = myTeam();
    if (g.phase === 'fimDaMao' && g.result) {
      const r = g.result;
      if (r.team === null) return 'Empatou tudo. Ninguém marca.';
      const who = teamLabel(r.team);
      const verb = who === 'Nós' ? 'levamos' : who === 'Eles' ? 'levam' : 'leva';
      const ran = r.reason.startsWith('correu') ? ' Correram!' : '';
      return `${who} ${verb} ${r.points} ponto${r.points > 1 ? 's' : ''}.${ran}`;
    }
    if (g.phase === 'fimDeJogo') return 'Fim de partida';
    if (g.phase === 'decisao') {
      return g.dezTeam === mt && you.seat !== null ? 'Mão de dez: decidam se jogam.' : 'Mão de dez: eles estão decidindo…';
    }
    if (g.truco) {
      const caller = seatName(g.truco.callerSeat);
      if (you.seat !== null && teamOf(g.truco.callerSeat) === mt) return `${g.truco.name}! Esperando a resposta…`;
      return `${caller} pediu ${g.truco.name.toLowerCase()}.`;
    }
    if (you.seat !== null && g.turn === you.seat) {
      if (g.special === 'ferro') return 'Sua vez. Mão de ferro: escolha no escuro.';
      return selected !== null ? 'Toque de novo para jogar' : 'Sua vez';
    }
    return `Vez de ${seatName(g.turn)}`;
  }

  async function onCard(i) {
    const g = state.game;
    if (!g || !g.actions || !g.actions.play) {
      if (g && g.phase === 'jogando') aviso(g.truco ? 'Esperando a resposta do truco.' : `Calma, é a vez de ${seatName(g.turn)}.`, 1600);
      return;
    }
    if (selected !== i) {
      selected = i;
      buzz(10);
      render();
      return;
    }
    const hidden = $('#chk-encoberta').checked;
    selected = null;
    sfx.card();
    const ok = await send('acao', { type: 'jogar', index: i, hidden });
    if (ok) $('#chk-encoberta').checked = false;
  }

  $('#btn-truco').addEventListener('click', () => send('acao', { type: 'truco' }));

  function showResposta(g, respond) {
    const t = g.truco;
    $('#resp-titulo').textContent = `${t.name}!`;
    const callers = state.room.mode === 4 ? 'eles levam' : `${seatName(t.callerSeat)} leva`;
    $('#resp-texto').textContent =
      `${seatName(t.callerSeat)} pediu ${t.name.toLowerCase()}. Aceitando, a mão passa a valer ${t.proposed}. Correndo, ${callers} ${g.value}.` +
      (state.room.mode === 4 ? ' Você ou seu parceiro podem responder.' : '');
    const cards = $('#resp-cartas');
    cards.replaceChildren(...(g.hand || []).map((c) => cardEl(c)));
    const up = $('#resp-aumentar');
    up.hidden = !respond.raise;
    if (respond.raise) up.textContent = `${respond.raise.name}! (vale ${respond.raise.value})`;
    if ($('#folha-resposta').hidden) openSheet('#folha-resposta');
  }
  const responder = (answer) => async () => {
    closeSheets();
    const ok = await send('acao', { type: 'responder', answer });
    if (!ok) render();
  };
  $('#resp-aceitar').addEventListener('click', responder('aceitar'));
  $('#resp-correr').addEventListener('click', responder('correr'));
  $('#resp-aumentar').addEventListener('click', responder('aumentar'));

  function showDez(g) {
    $('#dez-minhas').replaceChildren(...(g.hand || []).map((c) => cardEl(c)));
    const pc = g.partnerCards;
    $('#dez-parceiro-box').hidden = !pc;
    if (pc) $('#dez-parceiro').replaceChildren(...pc.map((c) => cardEl(c)));
    const opp = state.room.mode === 4 ? 'eles' : seatName(1 - state.you.seat);
    $('#dez-texto').textContent = `Vocês decidem: jogar valendo 4 ou correr e dar 2 pontos pra ${opp}. Nesta mão não tem truco.`;
    if (state.room.mode === 2) $('#dez-texto').textContent = `Você decide: jogar valendo 4 ou correr e dar 2 pontos pra ${opp}. Nesta mão não tem truco.`;
    if ($('#folha-dez').hidden) openSheet('#folha-dez');
  }
  const decidir = (play) => async () => {
    closeSheets();
    const ok = await send('acao', { type: 'decidir', play });
    if (!ok) render();
  };
  $('#dez-jogar').addEventListener('click', decidir(true));
  $('#dez-correr').addEventListener('click', decidir(false));

  function renderFim(g) {
    const fim = $('#fim');
    if (g.phase !== 'fimDeJogo') { fim.hidden = true; return; }
    const show = fim.hidden;
    fim.hidden = false;
    const mt = myTeam();
    const n = state.room.mode;
    let title;
    if (state.you.seat === null) title = n === 4 ? `Dupla de ${seatName(g.winner)} e ${seatName(g.winner + 2)} ganhou` : `${seatName(g.winner)} ganhou`;
    else if (g.winner === mt) title = n === 4 ? 'Nós ganhamos!' : 'Você ganhou!';
    else title = n === 4 ? 'Eles ganharam' : `${seatName(g.winner)} ganhou`;
    $('#fim-titulo').textContent = title;
    $('#fim-placar').textContent = `${Math.min(g.scores[mt], 12)} a ${Math.min(g.scores[1 - mt], 12)}`;
    $('#fim-host').hidden = !state.you.host;
    $('#fim-espera').hidden = state.you.host;
    if (show) {
      closeSheets();
      if (g.winner === mt && state.you.seat !== null) sfx.win();
    }
  }

  // ---------- Eventos animados ----------
  function seatBox(seat) {
    if (seat === (state.you.seat ?? 0)) return $('.eu');
    return document.querySelector(`#mesa .assento[data-seat="${seat}"]`);
  }
  function balao(seat, text, grito) {
    const box = seatBox(seat);
    if (!box) return;
    box.querySelectorAll('.balao').forEach((b) => b.remove());
    const b = el('div', `balao ${grito ? 'grito' : ''}`, text);
    box.append(b);
    setTimeout(() => b.remove(), 3000);
  }
  function faixa(text) {
    const f = $('#faixa');
    f.hidden = true;
    void f.offsetWidth;
    f.textContent = text;
    f.hidden = false;
    clearTimeout(faixa.t);
    faixa.t = setTimeout(() => { f.hidden = true; }, 1400);
  }

  function playEvents(events) {
    if (!state.game) return;
    const mt = myTeam();
    for (const e of events) {
      if (e.type === 'shout') {
        balao(e.seat, e.text, true);
        if (e.big) {
          faixa(e.text.toUpperCase());
          sfx.truco();
          if (teamOf(e.seat) !== mt) buzz([60, 40, 120]);
        }
      } else if (e.type === 'play') {
        if (e.seat !== state.you.seat) sfx.card();
      } else if (e.type === 'auto') {
        if (e.seat === state.you.seat) aviso('Seu tempo acabou: jogamos por você.');
        else aviso(`${seatName(e.seat)} demorou. Jogada automática.`, 1800);
      } else if (e.type === 'deal') {
        if (e.special === 'dez') faixa('MÃO DE DEZ');
        if (e.special === 'ferro') faixa('MÃO DE FERRO');
      } else if (e.type === 'hand' && e.team !== null) {
        if (e.team === mt) tone(784, 0.15, 'triangle', 0.08);
      }
    }
  }

  // ---------- Chat ----------
  const chatLog = [];
  const FRASES = ['Truco nele!', 'Desce que é pequeno', 'Tá fraco, hein?', 'Uai, sô!', 'Bora, parceiro!', 'Corre não!', 'Que zap, que nada', 'Boa!', 'Vixe…', '😂', '🔥', '🫣'];
  const frasesBox = $('#frases');
  FRASES.forEach((f) => {
    const b = el('button', '', f);
    b.type = 'button';
    b.addEventListener('click', () => { send('chat', { text: f }); closeSheets(); });
    frasesBox.append(b);
  });
  function renderChatLog() {
    const ol = $('#chat-log');
    ol.replaceChildren(...chatLog.slice(-20).map((m) => {
      const li = el('li');
      li.append(el('b', '', `${m.name}: `), document.createTextNode(m.text));
      return li;
    }));
    ol.scrollTop = ol.scrollHeight;
  }
  $('#chat-btn').addEventListener('click', () => {
    $('#chat-btn').textContent = '💬';
    openSheet('#folha-chat');
    renderChatLog();
  });
  $('#form-chat').addEventListener('submit', (e) => {
    e.preventDefault();
    const t = $('#chat-texto').value.trim();
    if (!t) return;
    send('chat', { text: t });
    $('#chat-texto').value = '';
    closeSheets();
  });

  // ---------- Menu ----------
  function renderSom() { $('#menu-som').textContent = `Som: ${soundOn ? 'ligado' : 'desligado'}`; }
  renderSom();
  $('#menu-btn').addEventListener('click', () => {
    $('#menu-codigo').textContent = state && state.room ? state.room.code : '';
    openSheet('#folha-menu');
  });
  $('#menu-som').addEventListener('click', () => {
    soundOn = !soundOn;
    store.set('truco.som', soundOn ? '1' : '0');
    renderSom();
  });

  // ---------- Tela acesa durante o jogo ----------
  let wakeLock = null;
  async function keepAwake(on) {
    try {
      if (on && !wakeLock && 'wakeLock' in navigator && document.visibilityState === 'visible') {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      } else if (!on && wakeLock) {
        await wakeLock.release();
        wakeLock = null;
      }
    } catch { /* não suportado */ }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (state && state.game) keepAwake(true);
      if (!socket.connected) socket.connect();
    }
  });

  // ---------- Render geral ----------
  function render(prev) {
    const screen = !state || !state.room ? 'inicio' : state.game ? 'jogo' : 'sala';
    $('#tela-inicio').hidden = screen !== 'inicio';
    $('#tela-sala').hidden = screen !== 'sala';
    $('#tela-jogo').hidden = screen !== 'jogo';
    if (screen !== 'jogo') {
      $('#fim').hidden = true;
      if (!$('#folha-resposta').hidden || !$('#folha-dez').hidden) closeSheets();
      lastScores = [0, 0];
    }
    keepAwake(screen === 'jogo');
    if (screen === 'sala') renderSala();
    if (screen === 'jogo') renderJogo(prev);
  }

  render();
})();
