'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Lobby } = require('../src/rooms');

const FAST = { botMs: 1, afterTrickMs: 1, nextHandMs: 1, turnMs: 5, offlineMs: 2 };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function setup() {
  const inbox = new Map();
  const lobby = new Lobby((id, payload) => {
    if (!inbox.has(id)) inbox.set(id, []);
    inbox.get(id).push(payload);
  }, FAST);
  return { lobby, inbox };
}

test('criar, entrar, chamar bots e começar', () => {
  const { lobby, inbox } = setup();
  const room = lobby.create('jogador-aaa', 'Ana', 4);
  lobby.join('jogador-bbb', 'Beto', room.code.toLowerCase());
  assert.equal(room.seats[0].name, 'Ana');
  assert.equal(room.seats[1].name, 'Beto');
  assert.throws(() => room.start('jogador-aaa'), /Complete a mesa/);
  assert.throws(() => room.setBot('jogador-bbb', 2, true), /criou a sala/);
  room.setBot('jogador-aaa', 2, true);
  room.setBot('jogador-aaa', 3, true);
  room.start('jogador-aaa');
  assert.ok(room.game);
  const last = inbox.get('jogador-bbb').at(-1).state;
  assert.equal(last.you.seat, 1);
  assert.equal(last.game.hand.length, 3);
  room.clearTimer();
});

test('sala desconhecida dá erro claro', () => {
  const { lobby } = setup();
  assert.throws(() => lobby.join('jogador-ccc', 'C', 'ZZZZ'), /não encontrada/);
});

test('partida com quem caiu termina sozinha pelo automático', async () => {
  const { lobby } = setup();
  const room = lobby.create('jogador-aaa', 'Ana', 2);
  room.setBot('jogador-aaa', 1, true);
  room.start('jogador-aaa');
  room.setConnected('jogador-aaa', false);
  for (let i = 0; i < 400 && room.game.phase !== 'fimDeJogo'; i++) await wait(5);
  assert.equal(room.game.phase, 'fimDeJogo');
});

test('quem sai no meio da partida vira bot', () => {
  const { lobby } = setup();
  const room = lobby.create('jogador-aaa', 'Ana', 2);
  lobby.join('jogador-bbb', 'Beto', room.code);
  room.start('jogador-aaa');
  lobby.leave('jogador-aaa');
  assert.equal(room.seats[0].bot, true);
  assert.equal(room.hostId, 'jogador-bbb');
  room.clearTimer();
});
