'use strict';

const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { Lobby, RoomError, GameError } = require('./src/rooms');

const PORT = Number(process.env.PORT) || 3000;

const app = express();
app.disable('x-powered-by');
app.get('/healthz', (_req, res) => res.json({ ok: true }));
app.use(
  express.static(path.join(__dirname, 'public'), {
    setHeaders(res, file) {
      if (file.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
    },
  })
);

const server = http.createServer(app);
const io = new Server(server, {
  pingInterval: 10000,
  pingTimeout: 8000,
  maxHttpBufferSize: 4096,
});

// playerId -> socket atual (um aparelho por jogador)
const sockets = new Map();

const lobby = new Lobby((playerId, payload) => {
  const socket = sockets.get(playerId);
  if (!socket) return;
  if (payload.state) socket.emit('estado', payload.state);
  if (payload.chat) socket.emit('chat', payload.chat);
});

setInterval(() => lobby.sweep(), 60 * 1000).unref();

const ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;

io.on('connection', (socket) => {
  let playerId = null;
  let name = 'Jogador';

  const guard = (fn) => (data = {}, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    try {
      if (!playerId) throw new RoomError('Conexão não identificada. Recarregue a página.');
      fn(data || {});
      reply({ ok: true });
    } catch (err) {
      if (err instanceof RoomError || err instanceof GameError) reply({ ok: false, error: err.message });
      else {
        console.error(err);
        reply({ ok: false, error: 'Algo deu errado no servidor.' });
      }
    }
  };

  socket.on('ola', (data = {}, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    if (!data || !ID_RE.test(String(data.id || ''))) return reply({ ok: false, error: 'Identificação inválida.' });
    playerId = data.id;
    name = String(data.name || 'Jogador');
    const old = sockets.get(playerId);
    if (old && old.id !== socket.id) {
      old.emit('substituido');
      old.disconnect(true);
    }
    sockets.set(playerId, socket);
    const room = lobby.roomOf(playerId);
    if (room) {
      room.join(playerId, name);
      room.sendFull(playerId);
      room.broadcast();
    }
    reply({ ok: true, room: room ? room.code : null });
  });

  socket.on('criar', guard((d) => {
    name = d.name || name;
    const room = lobby.create(playerId, name, Number(d.mode));
    room.sendFull(playerId);
  }));

  socket.on('entrar', guard((d) => {
    name = d.name || name;
    const room = lobby.join(playerId, name, d.code);
    room.sendFull(playerId);
    room.broadcast();
  }));

  const inRoom = (fn) =>
    guard((d) => {
      const room = lobby.roomOf(playerId);
      if (!room) throw new RoomError('Você não está em nenhuma sala.');
      fn(room, d);
    });

  socket.on('sentar', inRoom((room, d) => {
    room.sit(playerId, Number(d.seat));
    room.broadcast();
  }));

  socket.on('levantar', inRoom((room) => {
    room.standUp(playerId);
    room.broadcast();
  }));

  socket.on('bot', inRoom((room, d) => {
    room.setBot(playerId, Number(d.seat), !!d.add);
    room.broadcast();
  }));

  socket.on('iniciar', inRoom((room) => room.start(playerId)));
  socket.on('voltarSala', inRoom((room) => room.backToLobby(playerId)));

  socket.on('acao', inRoom((room, d) => {
    const action = {
      type: String(d.type || ''),
      index: Number.isInteger(d.index) ? d.index : -1,
      hidden: !!d.hidden,
      answer: String(d.answer || ''),
      play: !!d.play,
    };
    room.act(playerId, action);
  }));

  socket.on('chat', inRoom((room, d) => room.addChat(playerId, d.text)));

  socket.on('sair', guard(() => lobby.leave(playerId)));

  socket.on('disconnect', () => {
    if (!playerId || sockets.get(playerId) !== socket) return;
    sockets.delete(playerId);
    const room = lobby.roomOf(playerId);
    if (room) room.setConnected(playerId, false);
  });
});

server.listen(PORT, () => {
  console.log(`Truco Mineiro rodando em http://localhost:${PORT}`);
});
