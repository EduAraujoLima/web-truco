'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { strength } = require('../src/cards');
const { TrucoGame, handWinner, resolveTrick } = require('../src/engine');
const bot = require('../src/bot');

const c = (rank, suit) => ({ rank, suit });

function seeded(seed) {
  return () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
}

/** Cria um jogo com mãos definidas. hands[seat] = lista de cartas. */
function rigged(players, hands, opts = {}) {
  const g = new TrucoGame({ players, rng: seeded(1) });
  g.scores = opts.scores || [0, 0];
  g.dealer = players - 1; // assim o lugar 0 começa
  g.dealHand();
  g.hand.cards = hands.map((h) => h.slice());
  return g;
}

test('ordem das manilhas e das cartas comuns', () => {
  const order = [
    c('4', 'paus'), c('7', 'copas'), c('A', 'espadas'), c('7', 'ouros'),
    c('3', 'ouros'), c('2', 'paus'), c('A', 'copas'), c('K', 'paus'),
    c('J', 'paus'), c('Q', 'paus'), c('7', 'paus'), c('6', 'paus'), c('5', 'paus'), c('4', 'ouros'),
  ];
  for (let i = 1; i < order.length; i++) {
    assert.ok(strength(order[i - 1]) > strength(order[i]), `${order[i - 1].rank}${order[i - 1].suit}`);
  }
});

test('regras de empate (cangou) entre as vazas', () => {
  assert.equal(handWinner([0]), undefined);
  assert.equal(handWinner([0, 0]), 0);
  assert.equal(handWinner([0, 1]), undefined);
  assert.equal(handWinner([0, 1, 1]), 1);
  assert.equal(handWinner([null]), undefined);
  assert.equal(handWinner([null, 1]), 1);
  assert.equal(handWinner([0, null]), 0);
  assert.equal(handWinner([0, 1, null]), 0);
  assert.equal(handWinner([null, null]), undefined);
  assert.equal(handWinner([null, null, 1]), 1);
  assert.equal(handWinner([null, null, null]), 'empate');
});

test('vaza: dupla com a maior carta ganha, parceiros não empatam entre si', () => {
  const r = resolveTrick([
    { seat: 0, card: c('3', 'paus') },
    { seat: 1, card: c('2', 'paus') },
    { seat: 2, card: c('3', 'copas') },
    { seat: 3, card: c('K', 'paus') },
  ]);
  assert.deepEqual(r, { result: 0, leadSeat: 0 });
  const tie = resolveTrick([
    { seat: 0, card: c('2', 'paus') },
    { seat: 1, card: c('3', 'paus') },
    { seat: 2, card: c('3', 'ouros') },
    { seat: 3, card: c('5', 'copas') },
  ]);
  assert.equal(tie.result, null);
  assert.equal(tie.leadSeat, 1); // quem jogou primeiro a carta que empatou
  const hidden = resolveTrick([
    { seat: 0, card: c('4', 'paus'), hidden: true },
    { seat: 1, card: c('4', 'copas') },
  ]);
  assert.equal(hidden.result, 1);
});

test('mão simples de 2 jogadores vale 2 pontos', () => {
  const g = rigged(2, [
    [c('4', 'paus'), c('7', 'copas'), c('5', 'ouros')],
    [c('4', 'ouros'), c('5', 'copas'), c('6', 'ouros')],
  ]);
  g.act(0, { type: 'jogar', index: 0 });
  g.act(1, { type: 'jogar', index: 0 });
  assert.equal(g.hand.turn, 0);
  g.act(0, { type: 'jogar', index: 0 });
  g.act(1, { type: 'jogar', index: 0 });
  assert.deepEqual(g.scores, [2, 0]);
  assert.equal(g.phase, 'fimDaMao');
});

test('truco, seis e correr', () => {
  const g = rigged(4, [
    [c('3', 'paus'), c('2', 'copas'), c('5', 'ouros')],
    [c('4', 'ouros'), c('5', 'copas'), c('6', 'ouros')],
    [c('Q', 'paus'), c('J', 'copas'), c('K', 'ouros')],
    [c('4', 'copas'), c('5', 'paus'), c('6', 'copas')],
  ]);
  g.act(0, { type: 'truco' });
  assert.equal(g.hand.truco.proposed, 4);
  assert.throws(() => g.act(2, { type: 'responder', answer: 'aceitar' }), /outra dupla/);
  assert.throws(() => g.act(0, { type: 'jogar', index: 0 }), /Responda/);
  g.act(3, { type: 'responder', answer: 'aumentar' }); // seis
  assert.equal(g.hand.value, 4);
  assert.equal(g.hand.truco.proposed, 6);
  g.act(2, { type: 'responder', answer: 'correr' });
  assert.deepEqual(g.scores, [0, 4]);
});

test('quem aceitou é quem pode aumentar depois', () => {
  const g = rigged(2, [
    [c('3', 'paus'), c('2', 'copas'), c('5', 'ouros')],
    [c('4', 'ouros'), c('5', 'copas'), c('6', 'ouros')],
  ]);
  g.act(0, { type: 'truco' });
  g.act(1, { type: 'responder', answer: 'aceitar' });
  assert.equal(g.hand.value, 4);
  assert.throws(() => g.act(0, { type: 'truco' }), /não pode aumentar/);
  g.act(0, { type: 'jogar', index: 0 });
  g.act(1, { type: 'truco' });
  assert.equal(g.hand.truco.proposed, 6);
  g.act(0, { type: 'responder', answer: 'aumentar' });
  assert.equal(g.hand.truco.proposed, 10);
  g.act(1, { type: 'responder', answer: 'aumentar' });
  assert.equal(g.hand.truco.proposed, 12);
  assert.throws(() => g.act(0, { type: 'responder', answer: 'aumentar' }), /doze/);
  g.act(0, { type: 'responder', answer: 'aceitar' });
  assert.equal(g.hand.value, 12);
});

test('mão de dez: dupla decide, vale 4, sem truco; correr dá 2', () => {
  const hands = [
    [c('3', 'paus'), c('2', 'copas'), c('5', 'ouros')],
    [c('4', 'ouros'), c('5', 'copas'), c('6', 'ouros')],
    [c('Q', 'paus'), c('J', 'copas'), c('K', 'ouros')],
    [c('4', 'copas'), c('5', 'paus'), c('6', 'copas')],
  ];
  const g = rigged(4, hands, { scores: [10, 4] });
  assert.equal(g.phase, 'decisao');
  const view = g.view(0);
  assert.equal(view.partnerCards.length, 3);
  assert.equal(g.view(1).partnerCards, null);
  assert.throws(() => g.act(1, { type: 'decidir', play: true }), /outra dupla/);
  g.act(2, { type: 'decidir', play: true });
  assert.equal(g.hand.value, 4);
  assert.throws(() => g.act(0, { type: 'truco' }), /mão de dez/);

  const g2 = rigged(4, hands, { scores: [10, 4] });
  g2.act(0, { type: 'decidir', play: false });
  assert.deepEqual(g2.scores, [10, 6]);
});

test('mão de ferro: cartas escondidas até do dono', () => {
  const g = rigged(2, [
    [c('3', 'paus'), c('2', 'copas'), c('5', 'ouros')],
    [c('4', 'ouros'), c('5', 'copas'), c('6', 'ouros')],
  ], { scores: [10, 10] });
  assert.equal(g.hand.special, 'ferro');
  assert.equal(g.phase, 'jogando');
  assert.deepEqual(g.view(0).hand, [{ back: true }, { back: true }, { back: true }]);
  assert.throws(() => g.act(0, { type: 'truco' }), /ferro/);
});

test('encoberta só a partir da segunda vaza e nunca ganha', () => {
  const g = rigged(2, [
    [c('4', 'paus'), c('7', 'copas'), c('5', 'ouros')],
    [c('4', 'ouros'), c('5', 'copas'), c('6', 'ouros')],
  ]);
  assert.throws(() => g.act(0, { type: 'jogar', index: 0, hidden: true }), /segunda vaza/);
  g.act(0, { type: 'jogar', index: 2 }); // 5 ouros
  g.act(1, { type: 'jogar', index: 2 }); // 6 ouros ganha
  assert.equal(g.hand.turn, 1);
  g.act(1, { type: 'jogar', index: 0 }); // 4 ouros
  g.act(0, { type: 'jogar', index: 0, hidden: true }); // zap encoberto perde
  assert.equal(g.view(1).lastTrick.plays[1].card, null);
  assert.deepEqual(g.scores, [0, 2]);
});

test('a visão não vaza cartas dos outros', () => {
  const g = new TrucoGame({ players: 4, rng: seeded(7) });
  g.start();
  const v = g.view(1);
  assert.equal(v.hand.length, 3);
  assert.equal(JSON.stringify(v).includes('"partnerCards":null'), true);
  const spectator = g.view(null);
  assert.deepEqual(spectator.hand, []);
});

test('bots jogam partidas inteiras sem travar', () => {
  for (const players of [2, 4]) {
    for (let seed = 1; seed <= 40; seed++) {
      const rng = seeded(seed);
      const g = new TrucoGame({ players, rng });
      g.start();
      let steps = 0;
      while (g.phase !== 'fimDeJogo') {
        if (g.phase === 'fimDaMao') {
          g.nextHand();
          continue;
        }
        const { seats } = g.pending();
        const seat = seats[Math.floor(rng() * seats.length)];
        const action = bot.decide(g, seat, rng);
        assert.ok(action, `bot sem ação em ${g.phase}`);
        g.act(seat, action);
        assert.ok(++steps < 5000, 'partida longa demais');
      }
      assert.ok(Math.max(...g.scores) >= 12);
    }
  }
});
