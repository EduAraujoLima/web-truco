'use strict';

const { strength } = require('./cards');
const { teamOf, TARGET } = require('./engine');

// Jogador automático simples: usado para completar a mesa e para jogar
// no lugar de quem caiu ou demorou demais.

function power(p) {
  return p.hidden ? 0 : strength(p.card);
}

function sortedIdx(cards) {
  return cards.map((c, i) => ({ i, s: strength(c) })).sort((a, b) => a.s - b.s);
}

function confidence(game, seat) {
  const h = game.hand;
  const team = teamOf(seat);
  const mine = h.cards[seat].map(strength);
  const max = mine.length ? Math.max(...mine) : 0;
  const avg = mine.length ? mine.reduce((a, b) => a + b, 0) / mine.length : 0;
  const ours = h.tricks.filter((r) => r === team).length;
  const theirs = h.tricks.filter((r) => r === 1 - team).length;
  // Cartas já na mesa nesta vaza contam também.
  let tableBonus = 0;
  const bestBy = [0, 0];
  for (const p of h.trick) bestBy[teamOf(p.seat)] = Math.max(bestBy[teamOf(p.seat)], power(p));
  if (bestBy[team] > bestBy[1 - team]) tableBonus = 0.1;
  if (bestBy[1 - team] > Math.max(bestBy[team], max)) tableBonus = -0.25;
  const partnerBonus = game.n === 4 ? 0.05 : 0;
  return 0.5 * (max / 14) + 0.3 * (avg / 14) + 0.25 * (ours - theirs) + tableBonus + partnerBonus;
}

function choosePlay(game, seat, rng) {
  const h = game.hand;
  const cards = h.cards[seat];
  if (h.special === 'ferro' && game.phase === 'jogando') {
    return { type: 'jogar', index: Math.floor(rng() * cards.length) };
  }
  const order = sortedIdx(cards); // da mais fraca para a mais forte
  const lowest = order[0];
  const highest = order[order.length - 1];
  const team = teamOf(seat);

  if (h.trick.length === 0) {
    if (h.tricks.length === 0 && order.length === 3) {
      // Abre a primeira vaza com a carta do meio, guardando a mais forte.
      return { type: 'jogar', index: order[1].i };
    }
    return { type: 'jogar', index: highest.i };
  }

  const best = [-1, -1];
  for (const p of h.trick) best[teamOf(p.seat)] = Math.max(best[teamOf(p.seat)], power(p));
  const isLast = h.trick.length === game.n - 1;
  const winning = best[team] > best[1 - team];

  if (winning && (isLast || best[team] >= 11)) {
    return discard(game, lowest, rng);
  }
  const beat = order.find((o) => o.s > best[1 - team]);
  if (beat) return { type: 'jogar', index: beat.i };
  const tie = order.find((o) => o.s === best[1 - team]);
  // Cangar a primeira vaza é bom negócio quando ainda temos carta forte.
  if (tie && h.tricks.length === 0 && highest.s >= 9 && tie.i !== highest.i) return { type: 'jogar', index: tie.i };
  return discard(game, lowest, rng);
}

function discard(game, lowest, rng) {
  const hide = game.canHide() && rng() < 0.35;
  return { type: 'jogar', index: lowest.i, hidden: hide };
}

function maybeTruco(game, seat, rng) {
  const raise = game.nextRaise(seat);
  if (!raise) return null;
  const c = confidence(game, seat);
  const h = game.hand;
  const team = teamOf(seat);
  // Se ganhar com o valor atual já fecha o jogo, aumentar não ajuda.
  if (game.scores[team] + h.value >= TARGET) return null;
  const threshold = raise.value <= 4 ? 0.62 : raise.value <= 6 ? 0.72 : 0.8;
  if (c > threshold && rng() < 0.75) return { type: 'truco' };
  if (rng() < 0.05) return { type: 'truco' }; // blefe de vez em quando
  return null;
}

function chooseResponse(game, seat, rng) {
  const h = game.hand;
  const team = teamOf(seat);
  const c = confidence(game, seat) + (rng() - 0.5) * 0.15;
  const callerTeam = h.truco.callerTeam;
  // Correr entregaria o jogo: melhor pagar pra ver.
  if (game.scores[callerTeam] + h.value >= TARGET) {
    return { type: 'responder', answer: c > 0.8 && game.counterRaise(seat) ? 'aumentar' : 'aceitar' };
  }
  if (c > 0.78 && game.counterRaise(seat) && game.scores[team] + h.truco.proposed < TARGET) {
    return { type: 'responder', answer: 'aumentar' };
  }
  const need = h.truco.proposed >= 10 ? 0.55 : h.truco.proposed >= 6 ? 0.5 : 0.42;
  return { type: 'responder', answer: c > need ? 'aceitar' : 'correr' };
}

function chooseDecision(game, seat) {
  const h = game.hand;
  const seats = game.teamSeats(teamOf(seat));
  const all = seats.flatMap((s) => h.cards[s].map(strength)).sort((a, b) => b - a);
  const strong = all.filter((s) => s >= 10).length;
  const play = all[0] >= 11 || strong >= 2;
  return { type: 'decidir', play };
}

function decide(game, seat, rng = Math.random) {
  const pend = game.pending();
  if (!pend.seats.includes(seat)) return null;
  if (pend.kind === 'decisao') return chooseDecision(game, seat);
  if (pend.kind === 'resposta') return chooseResponse(game, seat, rng);
  if (pend.kind === 'jogada') return maybeTruco(game, seat, rng) || choosePlay(game, seat, rng);
  return null;
}

module.exports = { decide };
