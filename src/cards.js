'use strict';

// Baralho de truco mineiro: 40 cartas (sem 8, 9 e 10), manilhas fixas.
const SUITS = ['paus', 'copas', 'espadas', 'ouros'];
const RANKS = ['4', '5', '6', '7', 'Q', 'J', 'K', 'A', '2', '3'];

// Força das cartas comuns, da mais fraca (4) para a mais forte (3).
const BASE_STRENGTH = { 4: 1, 5: 2, 6: 3, 7: 4, Q: 5, J: 6, K: 7, A: 8, 2: 9, 3: 10 };

// Manilhas fixas, da mais forte para a mais fraca.
const MANILHAS = {
  '4-paus': { strength: 14, name: 'Zap' },
  '7-copas': { strength: 13, name: 'Copas' },
  'A-espadas': { strength: 12, name: 'Espadilha' },
  '7-ouros': { strength: 11, name: 'Pica-fumo' },
};

function cardId(card) {
  return `${card.rank}-${card.suit}`;
}

function strength(card) {
  const m = MANILHAS[cardId(card)];
  return m ? m.strength : BASE_STRENGTH[card.rank];
}

function manilhaName(card) {
  const m = MANILHAS[cardId(card)];
  return m ? m.name : null;
}

function newDeck() {
  const deck = [];
  for (const suit of SUITS) for (const rank of RANKS) deck.push({ rank, suit });
  return deck;
}

function shuffle(deck, rng = Math.random) {
  const d = deck.slice();
  for (let i = d.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

module.exports = { SUITS, RANKS, MANILHAS, cardId, strength, manilhaName, newDeck, shuffle };
