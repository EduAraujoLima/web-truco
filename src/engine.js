'use strict';

const { newDeck, shuffle, strength, manilhaName } = require('./cards');

const TARGET = 12;
const BASE_VALUE = 2;
const DEZ_VALUE = 4; // valor da mão de dez quando a dupla aceita jogar
const DEZ_RUN = 2; // pontos para os adversários quando a dupla corre da mão de dez

// Escada de apostas do truco mineiro.
const RAISES = {
  2: { value: 4, name: 'Truco' },
  4: { value: 6, name: 'Seis' },
  6: { value: 10, name: 'Nove' },
  10: { value: 12, name: 'Doze' },
};

class GameError extends Error {}

function teamOf(seat) {
  return seat % 2;
}

/**
 * Decide o vencedor da mão a partir dos resultados das vazas.
 * Cada resultado é 0, 1 (dupla vencedora) ou null (empate / cangou).
 * Retorna 0 ou 1 para vencedor, 'empate' se a mão terminou empatada,
 * ou undefined se ainda é preciso jogar mais vazas.
 */
function handWinner(results) {
  const wins = [0, 0];
  for (const r of results) if (r !== null) wins[r]++;
  if (wins[0] >= 2) return 0;
  if (wins[1] >= 2) return 1;
  if (results.includes(null)) {
    // Com empate na mão, vence quem ganhou a primeira vaza decidida.
    const first = results.find((r) => r !== null);
    if (first !== undefined) return first;
  }
  if (results.length >= 3) return 'empate';
  return undefined;
}

/**
 * Resolve uma vaza. Compara a maior carta de cada dupla; se forem iguais, empata.
 * Retorna { result: time|null, leadSeat } — leadSeat começa a próxima vaza.
 */
function resolveTrick(plays) {
  const power = (p) => (p.hidden ? 0 : strength(p.card));
  const best = [-1, -1];
  for (const p of plays) best[teamOf(p.seat)] = Math.max(best[teamOf(p.seat)], power(p));
  const top = Math.max(best[0], best[1]);
  const result = best[0] === best[1] ? null : best[0] > best[1] ? 0 : 1;
  // Quem jogou primeiro a carta mais forte (ou a primeira das que empataram) torna.
  const lead = plays.find((p) => power(p) === top && (result === null || teamOf(p.seat) === result));
  return { result, leadSeat: lead.seat };
}

class TrucoGame {
  constructor({ players = 4, rng = Math.random } = {}) {
    if (players !== 2 && players !== 4) throw new GameError('O jogo é para 2 ou 4 jogadores.');
    this.n = players;
    this.rng = rng;
    this.scores = [0, 0];
    this.dealer = Math.floor(rng() * players);
    this.handNumber = 0;
    this.phase = 'aguardando';
    this.hand = null;
    this.winner = null;
  }

  start() {
    this.scores = [0, 0];
    this.winner = null;
    this.handNumber = 0;
    return this.dealHand();
  }

  dealHand() {
    const deck = shuffle(newDeck(), this.rng);
    this.dealer = this.hand ? (this.dealer + 1) % this.n : this.dealer;
    this.handNumber++;
    const first = (this.dealer + 1) % this.n;
    const cards = [];
    for (let s = 0; s < this.n; s++) cards.push(deck.splice(0, 3));

    const atTen = [this.scores[0] === TARGET - 2, this.scores[1] === TARGET - 2];
    let special = null;
    let dezTeam = null;
    if (atTen[0] && atTen[1]) special = 'ferro';
    else if (atTen[0] || atTen[1]) {
      special = 'dez';
      dezTeam = atTen[0] ? 0 : 1;
    }

    this.hand = {
      cards,
      trick: [],
      lastTrick: null,
      tricks: [],
      turn: first,
      value: BASE_VALUE,
      lastRaiserTeam: null,
      truco: null,
      special,
      dezTeam,
      result: null,
    };
    this.phase = special === 'dez' ? 'decisao' : 'jogando';
    const events = [{ type: 'deal', dealer: this.dealer, special, dezTeam }];
    return events;
  }

  /** Quem precisa agir agora: { kind, seats }. */
  pending() {
    const h = this.hand;
    if (!h) return { kind: null, seats: [] };
    if (this.phase === 'decisao') return { kind: 'decisao', seats: this.teamSeats(h.dezTeam) };
    if (this.phase !== 'jogando') return { kind: null, seats: [] };
    if (h.truco) return { kind: 'resposta', seats: this.teamSeats(1 - h.truco.callerTeam) };
    return { kind: 'jogada', seats: [h.turn] };
  }

  teamSeats(team) {
    const seats = [];
    for (let s = 0; s < this.n; s++) if (teamOf(s) === team) seats.push(s);
    return seats;
  }

  nextRaise(seat) {
    const h = this.hand;
    if (this.phase !== 'jogando' || h.special || h.truco) return null;
    if (h.turn !== seat) return null;
    if (h.lastRaiserTeam === teamOf(seat)) return null;
    return RAISES[h.value] || null;
  }

  counterRaise(seat) {
    const h = this.hand;
    if (!h.truco || teamOf(seat) === h.truco.callerTeam) return null;
    return RAISES[h.truco.proposed] || null;
  }

  canHide() {
    const h = this.hand;
    return h.tricks.length > 0 && h.special !== 'ferro';
  }

  act(seat, action) {
    if (!Number.isInteger(seat) || seat < 0 || seat >= this.n) throw new GameError('Lugar inválido.');
    if (!action || typeof action.type !== 'string') throw new GameError('Ação inválida.');
    switch (action.type) {
      case 'jogar':
        return this.play(seat, action.index, !!action.hidden);
      case 'truco':
        return this.callTruco(seat);
      case 'responder':
        return this.respond(seat, action.answer);
      case 'decidir':
        return this.decide(seat, !!action.play);
      default:
        throw new GameError('Ação desconhecida.');
    }
  }

  decide(seat, play) {
    const h = this.hand;
    if (this.phase !== 'decisao') throw new GameError('Não há decisão pendente.');
    if (teamOf(seat) !== h.dezTeam) throw new GameError('A decisão é da outra dupla.');
    if (play) {
      h.value = DEZ_VALUE;
      this.phase = 'jogando';
      return [{ type: 'shout', seat, text: 'Vamos jogar!' }];
    }
    return [
      { type: 'shout', seat, text: 'Corro!' },
      ...this.endHand(1 - h.dezTeam, DEZ_RUN, 'correu da mão de dez'),
    ];
  }

  callTruco(seat) {
    const h = this.hand;
    if (this.phase !== 'jogando') throw new GameError('Agora não dá pra trucar.');
    if (h.special) throw new GameError('Não se truca na mão de dez nem na mão de ferro.');
    if (h.truco) throw new GameError('Já tem um pedido em aberto.');
    if (h.turn !== seat) throw new GameError('Só pode trucar na sua vez.');
    const raise = this.nextRaise(seat);
    if (!raise) throw new GameError('Sua dupla não pode aumentar agora.');
    h.truco = { callerSeat: seat, callerTeam: teamOf(seat), proposed: raise.value, name: raise.name };
    return [{ type: 'shout', seat, text: `${raise.name}!`, big: true }];
  }

  respond(seat, answer) {
    const h = this.hand;
    if (this.phase !== 'jogando' || !h.truco) throw new GameError('Não há pedido de truco.');
    if (teamOf(seat) === h.truco.callerTeam) throw new GameError('A resposta é da outra dupla.');
    const t = h.truco;
    if (answer === 'aceitar') {
      h.value = t.proposed;
      h.lastRaiserTeam = t.callerTeam;
      h.truco = null;
      return [{ type: 'shout', seat, text: 'Desce!' }];
    }
    if (answer === 'correr') {
      const points = h.value;
      h.truco = null;
      return [{ type: 'shout', seat, text: 'Corro!' }, ...this.endHand(t.callerTeam, points, 'correu')];
    }
    if (answer === 'aumentar') {
      const raise = RAISES[t.proposed];
      if (!raise) throw new GameError('Não dá pra aumentar além de doze.');
      h.value = t.proposed;
      h.lastRaiserTeam = t.callerTeam;
      h.truco = { callerSeat: seat, callerTeam: teamOf(seat), proposed: raise.value, name: raise.name };
      return [{ type: 'shout', seat, text: `${raise.name}!`, big: true }];
    }
    throw new GameError('Resposta inválida.');
  }

  play(seat, index, hidden) {
    const h = this.hand;
    if (this.phase !== 'jogando') throw new GameError('Agora não é hora de jogar carta.');
    if (h.truco) throw new GameError('Responda o truco primeiro.');
    if (h.turn !== seat) throw new GameError('Não é a sua vez.');
    const hand = h.cards[seat];
    if (!Number.isInteger(index) || index < 0 || index >= hand.length) throw new GameError('Carta inválida.');
    if (hidden && !this.canHide()) throw new GameError('Só dá pra jogar encoberta a partir da segunda vaza.');

    const [card] = hand.splice(index, 1);
    h.trick.push({ seat, card, hidden });
    const events = [{ type: 'play', seat, hidden }];

    if (h.trick.length < this.n) {
      h.turn = (seat + 1) % this.n;
      return events;
    }

    const { result, leadSeat } = resolveTrick(h.trick);
    h.tricks.push(result);
    h.lastTrick = { plays: h.trick, result, winnerSeat: result === null ? null : leadSeat };
    h.trick = [];
    h.turn = leadSeat;
    events.push({ type: 'trick', result, seat: result === null ? null : leadSeat });

    const winner = handWinner(h.tricks);
    if (winner === 'empate') events.push(...this.endHand(null, 0, 'empatou'));
    else if (winner !== undefined) events.push(...this.endHand(winner, h.value, 'venceu'));
    return events;
  }

  endHand(team, points, reason) {
    const h = this.hand;
    h.truco = null;
    h.result = { team, points, reason };
    if (team !== null) this.scores[team] += points;
    const events = [{ type: 'hand', team, points, reason }];
    if (team !== null && this.scores[team] >= TARGET) {
      this.phase = 'fimDeJogo';
      this.winner = team;
      events.push({ type: 'game', team });
    } else {
      this.phase = 'fimDaMao';
    }
    return events;
  }

  nextHand() {
    if (this.phase !== 'fimDaMao') throw new GameError('A mão ainda não acabou.');
    return this.dealHand();
  }

  publicCard(card) {
    return { rank: card.rank, suit: card.suit, manilha: manilhaName(card) };
  }

  /** Visão do jogo para um lugar (null = espectador). Não vaza cartas alheias. */
  view(seat) {
    const h = this.hand;
    const me = seat === null || seat === undefined ? null : seat;
    const myTeam = me === null ? null : teamOf(me);
    const pend = this.pending();
    const v = {
      players: this.n,
      mySeat: me,
      myTeam,
      phase: this.phase,
      scores: this.scores.slice(),
      target: TARGET,
      dealer: this.dealer,
      handNumber: this.handNumber,
      winner: this.winner,
      pending: pend,
    };
    if (!h) return v;

    const showPlay = (p) => ({
      seat: p.seat,
      hidden: p.hidden,
      card: p.hidden ? null : this.publicCard(p.card),
    });
    const blind = h.special === 'ferro' && this.phase === 'jogando';

    Object.assign(v, {
      value: h.value,
      special: h.special,
      dezTeam: h.dezTeam,
      turn: h.turn,
      counts: h.cards.map((c) => c.length),
      trick: h.trick.map(showPlay),
      lastTrick: h.lastTrick && {
        plays: h.lastTrick.plays.map(showPlay),
        result: h.lastTrick.result,
        winnerSeat: h.lastTrick.winnerSeat,
      },
      tricks: h.tricks.slice(),
      truco: h.truco && { ...h.truco },
      result: h.result,
      hand: [],
      partnerCards: null,
      actions: { play: false, hide: false, truco: null, respond: null, decide: false },
    });

    if (me === null) return v;
    const mine = h.cards[me];
    v.hand = blind ? mine.map(() => ({ back: true })) : mine.map((c) => this.publicCard(c));

    if (this.n === 4 && this.phase === 'decisao' && myTeam === h.dezTeam) {
      v.partnerCards = h.cards[(me + 2) % 4].map((c) => this.publicCard(c));
    }

    const a = v.actions;
    if (pend.seats.includes(me)) {
      if (pend.kind === 'jogada') {
        a.play = true;
        a.hide = this.canHide();
        a.truco = this.nextRaise(me);
      } else if (pend.kind === 'resposta') {
        a.respond = { raise: this.counterRaise(me) };
      } else if (pend.kind === 'decisao') {
        a.decide = true;
      }
    }
    return v;
  }
}

module.exports = { TrucoGame, GameError, RAISES, TARGET, handWinner, resolveTrick, teamOf };
