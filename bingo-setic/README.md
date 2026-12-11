# Bingo Setic

Bingo de palavras ao vivo, feito em cima da mesma base do Quiz Setic
(Node.js + Express + WebSocket, mesmo visual). Um telão mostra o sorteio e
cada pessoa acompanha a própria cartela pelo celular.

- 27 palavras no total, cartelas de 9 palavras
- Até 70 pessoas, cada uma com uma combinação de palavras **diferente**
  (as palavras são distribuídas de forma equilibrada: com 70 pessoas, cada uma aparece em 23 ou 24 cartelas)
- O mestre roda uma roleta animada no telão (ou escolhe a palavra no quadro)
- Cada jogador **marca as próprias palavras** no celular (toque + confirmação)
- Quem marca as 9 dispara o BINGO para todo mundo; o telão mostra se a cartela
  confere e o mestre pode cancelar um bingo falso

## 1. Rodar

Precisa do [Node.js](https://nodejs.org) 18 ou superior.

```bash
cd bingo-setic
npm install
npm start
```

- Telão (mestre da sala): `http://localhost:3000/host.html`
- Jogadores: `http://SEU-IP:3000/` ou o QR code que aparece no telão

Se o Quiz estiver rodando ao mesmo tempo, use outra porta:
`PORT=3001 npm start` (no Windows PowerShell: `$env:PORT=3001; npm start`).

## 1.1 Publicar na internet (Render), para jogar sem Wi-Fi em comum

Assim cada pessoa entra pelo 4G ou por qualquer Wi-Fi.

1. Entre em [render.com](https://render.com) com a conta do GitHub.
2. **New > Web Service** e escolha o repositório `Quiz_Setic`.
3. Preencha:
   - **Branch**: a branch onde está o bingo
   - **Root Directory**: `bingo-setic`
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Health Check Path**: `/health`
   - **Instance Type**: Free (ou Starter, que não desliga sozinho)
4. Depois do deploy, o telão fica em `https://SEU-SERVICO.onrender.com/host.html`
   e o QR code já aponta para o endereço público.

**Plano gratuito:** o Render desliga o serviço depois de 15 minutos sem
movimento e leva cerca de 1 minuto para religar. Por isso:

- Abra o telão uns 5 minutos antes de chamar as pessoas.
- Celulares e telão mandam um "sinal de vida" a cada 25s, então com o jogo
  aberto o servidor não dorme.
- Se mesmo assim o servidor reiniciar no meio do jogo, ninguém perde nada:
  os celulares devolvem a cartela sozinhos ao reconectar, e no telão aparece
  o botão **Recuperar jogo (N palavras)**, que restaura as palavras já sorteadas.

Ao mudar `palavras.json`, faça commit e push: o Render publica a nova versão
sozinho (isso reinicia o servidor, então não faça durante o jogo).

**Plano B sem conta:** com o servidor rodando no notebook, rode
`cloudflared tunnel --url http://localhost:3000` e abra o telão pelo endereço
`https://....trycloudflare.com/host.html` que ele mostrar. O endereço muda a
cada vez, então use o QR code do telão.

## 2. Editar as palavras

Tudo fica em `palavras.json`:

```json
{
  "titulo": "Bingo Setic",
  "subtitulo": "Dinâmica de premiação",
  "palavrasPorCartela": 9,
  "maxJogadores": 70,
  "tempoAnimacaoMs": 4500,
  "palavras": ["Palavra 01", "Palavra 02", "..."]
}
```

- Troque os 27 itens de `palavras` pelas palavras reais (as que estão lá são só marcadores).
- `tempoAnimacaoMs` é a duração da roleta em milissegundos.
- Depois de editar, pare o servidor (Ctrl+C) e rode `npm start` de novo.

## 3. Durante o jogo (mestre)

1. Abra o telão. As pessoas entram pelo link/QR code, digitam o nome e já
   recebem a cartela (aparece "CARTELA 01", "CARTELA 02"...).
2. Clique **Iniciar bingo**.
3. Clique **Sortear palavra** (ou aperte **espaço**). A roleta gira e para na
   palavra, no telão e nos celulares.
   Se preferir escolher a palavra, clique nela no quadro de palavras (ela fica
   amarela com "▶ palavra?") e clique de novo em até 4 segundos. Quando houver
   animal em alguma cartela, o quadradinho "🐾 ???" da palavra secreta também
   pode ser escolhido.
4. **Cada jogador marca as próprias palavras**: toca na palavra (aparece
   "marcar?") e toca de novo em até 4 segundos para confirmar. Do mesmo jeito
   dá pra desmarcar. Nada é marcado sozinho.
5. O painel da direita mostra as 27 palavras e "quem está mais perto": a barra
   e o número contam só as palavras **marcadas que já saíram**. Se alguém
   marcou palavra que ainda não saiu, aparece "⚠ N errada(s)".
6. Quando um jogador marca as 9 palavras, **o BINGO aparece para todo mundo**
   e a partida para. No telão o mestre vê se a cartela confere ("✓ confere")
   ou quais palavras marcadas ainda não saíram ("✗ ...").
   - **Bingo falso**: clique **Cancelar bingo** (duas vezes, para confirmar).
     As palavras erradas são desmarcadas na cartela da pessoa, ela recebe um
     aviso e o jogo continua normal.
   - **Empate**: enquanto o BINGO está na tela, quem ainda não pediu pode tocar
     em **Ver minha cartela** e terminar de marcar. Se completar, vira
     **EMPATE** para todo mundo. O mestre confere, cancela quem não conferir e
     clica **Venceu o desempate** em quem ganhou (no par ou ímpar, por exemplo).
   - O botão **Fechar** esconde o aviso no telão e **Ver BINGO** mostra de novo.
7. Clique **Nova partida** (só aparece com um vencedor com cartela conferida):
   todo mundo volta para a espera com uma cartela nova, mantendo o nome. Quem
   já ganhou continua jogando e pode ganhar outra vez. No lobby, o telão mostra
   o número da partida e quem bateu nas anteriores.

Outros botões (os que apagam alguma coisa pedem um segundo clique para confirmar):

- **Desfazer última**: tira a última palavra sorteada (caso tenha sorteado sem
  querer). Funciona também com o BINGO na tela: a partida volta a valer e as
  marcações dos jogadores continuam como estavam.
- **Reiniciar bingo**: zera o sorteio e volta ao lobby, mantendo as cartelas de cada pessoa.
- **Gerar novas cartelas** (no lobby): sorteia combinações novas para todo mundo.
- **Resetar jogadores**: tira todo mundo da sala e volta para a partida 1, com
  código da sala novo. Cada celular mostra "Você foi desconectado" e o botão
  **Reconectar**, que leva para a tela de entrada (a pessoa digita o nome de
  novo). O celular apaga a cartela que tinha guardado, e quem estava sem
  internet na hora também cai nessa tela quando voltar, então não fica nenhum
  jogador antigo na sala. Use antes de começar o evento para limpar os testes.

## 3.1 Poderes da diagonal

- Quem marca uma **diagonal** da cartela (as 3 palavras de canto a canto) ganha
  um poder. As 3 precisam ter saído de verdade. Só vale a primeira diagonal de
  cada cartela.
- No celular aparece a escolha:
  - **Trocar de cartela**: a pessoa escolhe outro jogador e os dois trocam de
    cartela do jeito que estiverem. Se a cartela recebida já teve a diagonal
    feita, ela não vem com poder. Se não tinha, quem recebeu pode ganhar o
    poder quando a diagonal for marcada. Quem tinha um poder guardado e teve
    a cartela trocada continua com o poder, para usar quando quiser.
  - **Transformar em animal**: uma palavra que já saiu da cartela do outro
    jogador (de preferência uma que ele marcou) vira galinha, porco ou vaca
    (sorteado). A palavra não vale e não pode ser marcada por 2 rodadas.
    Quando o bicho vai embora, ela volta como estava: se estava marcada,
    volta marcada (e se isso completar a cartela, é BINGO).
- **Palavra secreta (Fazendinha)**: só entra na roleta quando existe algum
  animal em alguma cartela. Quando sai, todos os animais vão embora. Ela pode
  sair de novo se aparecerem novos animais.
- O poder pode ser guardado ("Usar depois") e usado a qualquer momento.
- Quem já bateu o bingo não usa poder nem pode ser alvo.
- O telão anuncia cada poder usado, com os nomes, e mostra os últimos
  acontecimentos.
- Se várias pessoas usarem poder no mesmo jogador ao mesmo tempo, o servidor
  aplica uma ação de cada vez, na ordem em que chegaram, conferindo tudo de
  novo antes de cada uma.
- **Desfazer última** também desfaz os poderes usados depois daquele sorteio.

No `palavras.json`, `palavraAnimal` é o nome da palavra secreta e
`rodadasAnimal` é quantas rodadas o bicho fica.

## 4. Bom saber

- Se a pessoa atualizar a página ou cair o Wi-Fi, ela volta pra mesma cartela,
  com as marcações que tinha feito.
- A 51ª pessoa vê "sala cheia".
- Se o servidor reiniciar, os celulares recuperam a própria cartela (com as
  marcações) e o telão oferece **Recuperar jogo**. Um BINGO que estava na tela
  nessa hora se perde: quem pediu desmarca e marca a última palavra de novo. Para começar do zero de verdade, use
  **Reiniciar bingo** ou **Gerar novas cartelas**.
