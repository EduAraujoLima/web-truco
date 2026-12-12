'use strict';

const { TrucoGame, GameError } = require('./engine');
const bot = require('./bot');

const BOT_NAMES = ['Tião', 'Zé do Brejo', 'Dona Cida', 'Toninho', 'Lurdinha', 'Geraldo', 'Bené', 'Nhô Quim'];
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

const TIMING = {
  botMs: 900,
  afterTrickMs: 1700,
  nextHandMs: 3800,
  turnMs: 40000, // tempo para um jogador conectado agir antes do automático
  offlineMs: 8000, // tempo de tolerância para quem caiu
};

class RoomError extends Error {}

function cleanName(name) {
  const s = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 16);
  return s || 'Jogador';
}

class Room {
  constructor(code, mode, emit, timing = TIMING) {
    this.code = code;
    this.mode = mode;
    this.emit = emit; // (playerId, payload) => void
    this.timing = timing;
    this.members = new Map(); // playerId -> { id, name, connected, seat }
    this.seats = Array(mode).fill(null); // { id?, name, bot }
    this.hostId = null;
    this.game = null;
    this.timer = null;
    this.deadline = null;
    this.chat = [];
    this.lastActive = Date.now();
    this.botCounter = Math.floor(Math.random() * BOT_NAMES.length);
  }

  get started() {
    return !!this.game;
  }

  humans() {
    return [...this.members.values()];
  }

  join(id, name) {
    let m = this.members.get(id);
    if (!m) {
      m = { id, name: cleanName(name), connected: true, seat: null };
      this.members.set(id, m);
      if (!this.hostId) this.hostId = id;
      if (!this.started) {
        const free = this.seats.findIndex((s) => s === null);
        if (free >= 0) this.sit(id, free);
      }
    } else {
      m.connected = true;
      if (name) m.name = cleanName(name);
      if (m.seat !== null && this.seats[m.seat]) this.seats[m.seat].name = m.name;
    }
    this.lastActive = Date.now();
    this.schedule();
    return m;
  }

  setConnected(id, connected) {
    const m = this.members.get(id);
    if (!m) return;
    m.connected = connected;
    this.lastActive = Date.now();
    if (!connected && this.hostId === id) this.passHost();
    this.schedule();
    this.broadcast();
  }

  passHost() {
    const next = this.humans().find((m) => m.connected && m.id !== this.hostId);
    if (next) this.hostId = next.id;
  }

  leave(id) {
    const m = this.members.get(id);
    if (!m) return;
    if (m.seat !== null) {
      if (this.started) {
        // Durante a partida um bot assume o lugar de quem saiu.
        this.seats[m.seat] = { name: `${this.nextBotName()} (bot)`, bot: true };
      } else {
        this.seats[m.seat] = null;
      }
    }
    this.members.delete(id);
    if (this.hostId === id) {
      this.hostId = null;
      const next = this.humans().find((x) => x.connected) || this.humans()[0];
      if (next) this.hostId = next.id;
    }
    this.schedule();
    this.broadcast();
  }

  nextBotName() {
    const used = new Set(this.seats.filter(Boolean).map((s) => s.name.replace(' (bot)', '')));
    for (let k = 0; k < BOT_NAMES.length; k++) {
      const n = BOT_NAMES[(this.botCounter + k) % BOT_NAMES.length];
      if (!used.has(n)) {
        this.botCounter = (this.botCounter + k + 1) % BOT_NAMES.length;
        return n;
      }
    }
    return 'Bot';
  }

  sit(id, seat) {
    const m = this.members.get(id);
    if (!m) throw new RoomError('Você não está nesta sala.');
    if (this.started) throw new RoomError('A partida já começou.');
    if (!Number.isInteger(seat) || seat < 0 || seat >= this.mode) throw new RoomError('Lugar inválido.');
    if (this.seats[seat]) throw new RoomError('Lugar ocupado.');
    if (m.seat !== null) this.seats[m.seat] = null;
    this.seats[seat] = { id, name: m.name, bot: false };
    m.seat = seat;
  }

  standUp(id) {
    const m = this.members.get(id);
    if (!m || this.started || m.seat === null) return;
    this.seats[m.seat] = null;
    m.seat = null;
  }

  setBot(id, seat, add) {
    if (id !== this.hostId) throw new RoomError('Só quem criou a sala pode chamar bots.');
    if (this.started) throw new RoomError('A partida já começou.');
    if (!Number.isInteger(seat) || seat < 0 || seat >= this.mode) throw new RoomError('Lugar inválido.');
    const cur = this.seats[seat];
    if (add) {
      if (cur) throw new RoomError('Lugar ocupado.');
      this.seats[seat] = { name: `${this.nextBotName()} (bot)`, bot: true };
    } else {
      if (!cur || !cur.bot) throw new RoomError('Não há bot nesse lugar.');
      this.seats[seat] = null;
    }
  }

  start(id) {
    if (id !== this.hostId) throw new RoomError('Só quem criou a sala pode começar.');
    if (this.started && this.game.phase !== 'fimDeJogo') throw new RoomError('A partida já está rolando.');
    if (this.seats.some((s) => s === null)) throw new RoomError('Complete a mesa (chame bots para os lugares vazios).');
    this.game = new TrucoGame({ players: this.mode });
    const events = this.game.start();
    this.afterChange(events);
  }

  backToLobby(id) {
    if (id !== this.hostId) throw new RoomError('Só quem criou a sala pode fazer isso.');
    if (!this.game || this.game.phase !== 'fimDeJogo') throw new RoomError('A partida ainda não acabou.');
    this.game = null;
    // Bots que substituíram jogadores ficam; jogadores que saíram já foram removidos.
    this.clearTimer();
    this.broadcast();
  }

  seatOf(id) {
    const m = this.members.get(id);
    return m ? m.seat : null;
  }

  act(id, action, auto = false) {
    if (!this.game) throw new RoomError('A partida não começou.');
    const seat = this.seatOf(id);
    if (seat === null) throw new RoomError('Você está só assistindo.');
    const events = this.game.act(seat, action);
    if (!auto) this.lastActive = Date.now();
    this.afterChange(events);
  }

  addChat(id, text) {
    const m = this.members.get(id);
    if (!m) return;
    const now = Date.now();
    if (m.lastChat && now - m.lastChat < 700) return;
    m.lastChat = now;
    const msg = { name: m.name, seat: m.seat, text: String(text || '').slice(0, 120).trim(), at: now };
    if (!msg.text) return;
    this.chat.push(msg);
    if (this.chat.length > 30) this.chat.shift();
    for (const x of this.members.values()) this.emit(x.id, { chat: msg });
  }

  afterChange(events) {
    this.schedule(events);
    this.broadcast(events);
  }

  clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.deadline = null;
  }

  memberAtSeat(seat) {
    const s = this.seats[seat];
    if (!s || s.bot) return null;
    return this.members.get(s.id) || null;
  }

  /** Agenda a próxima coisa que deve acontecer sozinha: bot, tempo esgotado ou nova mão. */
  schedule(events = []) {
    this.clearTimer();
    const g = this.game;
    if (!g) return;
    if (g.phase === 'fimDaMao') {
      this.setTimer(this.timing.nextHandMs, () => this.afterChange(g.nextHand()), false);
      return;
    }
    const pend = g.pending();
    if (!pend.seats.length) return;

    const trickJustEnded = events.some((e) => e.type === 'trick');
    const botDelay = trickJustEnded ? this.timing.afterTrickMs : this.timing.botMs;

    const humansOnline = pend.seats.filter((s) => {
      const m = this.memberAtSeat(s);
      return m && m.connected;
    });
    const humansOffline = pend.seats.filter((s) => {
      const m = this.memberAtSeat(s);
      return m && !m.connected;
    });
    const bots = pend.seats.filter((s) => this.seats[s] && this.seats[s].bot);

    if (humansOnline.length) {
      // Espera quem está online; se demorar, o automático joga por ele.
      const seat = humansOnline[0];
      this.setTimer(this.timing.turnMs + (trickJustEnded ? this.timing.afterTrickMs : 0), () => this.autoAct(seat), true);
    } else if (bots.length) {
      this.setTimer(botDelay, () => this.autoAct(bots[0]), false);
    } else if (humansOffline.length) {
      this.setTimer(this.timing.offlineMs, () => this.autoAct(humansOffline[0]), true);
    }
  }

  setTimer(ms, fn, visible) {
    this.deadline = visible ? Date.now() + ms : null;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.deadline = null;
      try {
        fn();
      } catch (err) {
        // Um erro aqui não pode travar a mesa: tenta reagendar.
        console.error(`[sala ${this.code}]`, err);
        this.schedule();
        this.broadcast();
      }
    }, ms);
    if (this.timer.unref) this.timer.unref();
  }

  autoAct(seat) {
    const g = this.game;
    if (!g) return;
    const action = bot.decide(g, seat);
    if (!action) return;
    const events = g.act(seat, action);
    const m = this.memberAtSeat(seat);
    if (m) events.unshift({ type: 'auto', seat });
    this.afterChange(events);
  }

  lobbyView() {
    return {
      code: this.code,
      mode: this.mode,
      hostId: this.hostId,
      started: this.started,
      seats: this.seats.map((s) => {
        if (!s) return null;
        const m = s.bot ? null : this.members.get(s.id);
        return { name: s.name, bot: s.bot, connected: s.bot ? true : !!(m && m.connected), id: s.bot ? null : s.id };
      }),
      spectators: this.humans()
        .filter((m) => m.seat === null)
        .map((m) => m.name),
    };
  }

  stateFor(id, events = []) {
    const m = this.members.get(id);
    return {
      you: { id, seat: m ? m.seat : null, host: this.hostId === id },
      room: this.lobbyView(),
      game: this.game ? this.game.view(m ? m.seat : null) : null,
      timeLeft: this.deadline ? Math.max(0, this.deadline - Date.now()) : null,
      events,
      chat: events === null ? this.chat : undefined,
    };
  }

  broadcast(events = []) {
    for (const m of this.members.values()) {
      if (m.connected) this.emit(m.id, { state: this.stateFor(m.id, events) });
    }
  }

  sendFull(id) {
    this.emit(id, { state: this.stateFor(id, null) });
  }
}

class Lobby {
  constructor(emit, timing) {
    this.emit = emit;
    this.timing = timing;
    this.rooms = new Map();
    this.playerRoom = new Map(); // playerId -> code
  }

  newCode() {
    for (let tries = 0; tries < 1000; tries++) {
      let c = '';
      for (let i = 0; i < 4; i++) c += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
      if (!this.rooms.has(c)) return c;
    }
    throw new RoomError('Não foi possível criar a sala agora.');
  }

  create(id, name, mode) {
    if (mode !== 2 && mode !== 4) throw new RoomError('Escolha 2 ou 4 jogadores.');
    this.leave(id);
    const code = this.newCode();
    const room = new Room(code, mode, this.emit, this.timing);
    this.rooms.set(code, room);
    room.join(id, name);
    this.playerRoom.set(id, code);
    return room;
  }

  join(id, name, code) {
    code = String(code || '').toUpperCase().trim();
    const room = this.rooms.get(code);
    if (!room) throw new RoomError('Sala não encontrada. Confira o código.');
    const current = this.playerRoom.get(id);
    if (current && current !== code) this.leave(id);
    room.join(id, name);
    this.playerRoom.set(id, code);
    return room;
  }

  roomOf(id) {
    const code = this.playerRoom.get(id);
    return code ? this.rooms.get(code) || null : null;
  }

  leave(id) {
    const room = this.roomOf(id);
    this.playerRoom.delete(id);
    if (!room) return;
    room.leave(id);
    if (room.members.size === 0) this.destroy(room);
  }

  destroy(room) {
    room.clearTimer();
    this.rooms.delete(room.code);
    for (const [pid, code] of this.playerRoom) if (code === room.code) this.playerRoom.delete(pid);
  }

  /** Remove salas sem ninguém conectado há muito tempo. */
  sweep(maxIdleMs = 20 * 60 * 1000) {
    const now = Date.now();
    for (const room of this.rooms.values()) {
      const online = room.humans().some((m) => m.connected);
      if (!online && now - room.lastActive > maxIdleMs) this.destroy(room);
    }
  }
}

module.exports = { Lobby, Room, RoomError, GameError, TIMING, cleanName };
