# Truco Mineiro on-line

Truco mineiro multijogador em tempo real, feito para jogar no celular.

**Jogue agora:** https://web-truco-production.up.railway.app Crie uma mesa, mande o código (ou o link) pra turma e jogue 2 contra 2 ou mano a mano. Lugares vazios podem ser completados com bots.

## Como rodar

```bash
npm install
npm start          # http://localhost:3000
npm test           # regras, bots e salas
```

A porta pode ser trocada com a variável `PORT`. Precisa de Node 18 ou mais novo.

A versão pública roda no Railway (projeto `truco-mineiro`, serviço `web-truco`), construída a partir do `Dockerfile`, com `PORT=3000` e healthcheck em `/healthz`. As mesas ficam na memória do servidor, então um novo deploy encerra as partidas em andamento.

Para publicar em outro lugar, qualquer serviço que rode Node com WebSocket serve (Render, Fly.io, uma VPS):

```bash
docker build -t truco .
docker run -p 3000:3000 truco
```

## O que tem

- Mesas de 4 (duplas) ou de 2, com código de 4 letras e link de convite (usa o compartilhamento nativo do celular).
- Bots para completar a mesa. Se alguém sai no meio da partida, um bot assume o lugar.
- Quem cai da conexão tem 8 segundos pra voltar antes do automático jogar por ele. Quem está conectado tem 40 segundos por jogada. Ao reabrir a página, o jogador volta pro mesmo lugar.
- Interface para tela de toque: toque numa carta para levantar e toque de novo para jogar. Funciona em pé e deitado, mantém a tela acesa durante a partida, vibra na sua vez e no truco.
- Conversa da mesa com frases prontas.
- Pode ser instalado na tela inicial (manifest PWA).

## Regras implementadas

- Baralho de 40 cartas (sem 8, 9 e 10), 3 cartas por jogador, melhor de 3 vazas, partida até 12.
- Manilhas fixas: Zap (4♣) > Copas (7♥) > Espadilha (A♠) > Pica-fumo (7♦). Depois: 3, 2, A, K, J, Q, 7, 6, 5, 4.
- A mão vale 2. Truco 4, seis 6, nove 10, doze 12. Quem corre entrega o valor anterior ao pedido. Só a dupla que aceitou pode aumentar de novo. Qualquer um da dupla pode responder; vale a primeira resposta.
- Empate (cangou): ganha a mão quem venceu a primeira vaza que não empatou. Três empates, ninguém marca. Na vaza empatada, torna quem jogou primeiro a carta que empatou.
- Mão de dez: só uma dupla com 10 pontos. Ela vê as cartas do parceiro e decide: joga valendo 4 ou corre e dá 2. Sem truco.
- Mão de ferro: as duas duplas com 10. Todo mundo joga sem ver as próprias cartas, sem truco.
- Encoberta: da segunda vaza em diante dá pra jogar carta virada. Ela não ganha de ninguém.

O truco mineiro muda de mesa pra mesa. Os valores das apostas ficam em `RAISES` e os da mão de dez em `DEZ_VALUE`/`DEZ_RUN`, no topo de `src/engine.js`.

## Estrutura

```
server.js          servidor HTTP + Socket.IO
src/cards.js       baralho e força das cartas
src/engine.js      regras do jogo (puro, sem rede)
src/bot.js         jogador automático
src/rooms.js       salas, lugares, tempos e reconexão
public/            cliente (HTML, CSS e JS sem build)
test/              testes com node:test
```

O servidor é a única fonte da verdade: cada jogador recebe só a visão dele, sem as cartas dos outros.
