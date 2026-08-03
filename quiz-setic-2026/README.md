# Quiz Especial – Pais Tech Setic 2026

Site de quiz ao vivo, estilo Kahoot: um telão (notebook/projetor) mostra as
perguntas e o placar, e cada pai responde pelo próprio celular. Funciona em
tempo real (WebSocket) e é responsivo para celular e desktop.

## O que já vem pronto

- **Etapa 1 – Desafio Pai Tech**: 7 perguntas (2 enigmas, 3 cabos, 1 senha, 1 palavra) valendo 5 pontos cada.
- **Etapa 2 – De quem é esse filho?**: 4 perguntas de múltipla escolha (Ronayrton, Isaac, Wellington, Rubens) valendo 10 pontos cada.
- **Etapa 3 – De pai para pai**: 5 vídeos com resposta livre (o host valida manualmente quem acertou), valendo 15 pontos cada.

Todo o conteúdo fica no arquivo `questions.json` — dá pra editar sem mexer em código (veja a seção "Como editar as perguntas").

**Importante:** as fotos dos cabos e dos filhos estão como placeholders (desenhos simples avisando "SUBSTITUA"), e os vídeos da Etapa 3 ainda não existem no projeto. Você precisa trocar esses arquivos pelos reais antes do evento (instruções abaixo).

## 1. Instalar e rodar localmente

Requer [Node.js](https://nodejs.org) instalado (versão 18 ou superior).

```bash
cd quiz-setic-2026
npm install
npm start
```

Isso vai mostrar algo como:

```
Servidor rodando em http://localhost:3000
Tela do host (telão):  http://localhost:3000/host.html
Entrada dos jogadores: http://localhost:3000/
```

- Abra `http://localhost:3000/host.html` no notebook que vai ficar ligado ao projetor/TV — essa é a tela que todo mundo vai olhar.
- Os pais entram pelo celular em `http://localhost:3000/` (ou escaneando o QR code que aparece na tela do host).

## 2. Deixar os celulares dos pais acessarem o servidor

Isso é o ponto mais importante para funcionar no dia do evento. Escolha uma opção:

### Opção A — Mesma rede Wi-Fi (mais simples, recomendada)
1. Rode `npm start` no notebook que também vai no telão.
2. Conecte os celulares dos pais na **mesma rede Wi-Fi** desse notebook.
3. Descubra o IP local do notebook na rede (Windows: `ipconfig`, Mac/Linux: `ifconfig` ou `ip a` — procure algo como `192.168.x.x`).
4. Os pais acessam pelo celular: `http://192.168.x.x:3000` (troque pelo IP real).
5. No `host.html`, o QR code já aponta para o endereço que o navegador está usando — se você abrir o host pelo IP da rede (não `localhost`), o QR code funciona direto para os celulares.

### Opção B — Publicar na internet (deploy)
Se preferir não depender de Wi-Fi local, dá pra publicar em serviços gratuitos como [Render](https://render.com) ou [Railway](https://railway.app):
1. Suba a pasta `quiz-setic-2026` num repositório do GitHub.
2. Crie um "Web Service" apontando para esse repositório.
3. Comando de build: `npm install`. Comando de start: `npm start`.
4. Use a URL pública gerada como link de entrada para os pais e no `host.html`.

## 3. Como editar as perguntas

Abra `questions.json` num editor de texto. Cada pergunta tem:

- `enunciado`: o texto da pergunta.
- `pontos`: quantos pontos vale.
- `tempoSegundos`: quanto tempo os jogadores têm para responder.
- Tipos de pergunta:
  - `"tipo": "texto"` → resposta digitada, corrigida automaticamente comparando com a lista `respostasAceitas` (sem diferenciar maiúsculas/acentos). Adicione variações de escrita nessa lista se quiser aceitar mais respostas.
  - `"tipo": "escolha"` → múltipla escolha (`opcoes` + `respostaCorreta`, sendo `0` a primeira opção, `1` a segunda, etc). Pode ter `imagem` opcional.
  - `"tipo": "escolha_foto"` → igual ao `escolha`, pensado para a Etapa 2 (mostra sempre uma imagem).
  - `"tipo": "video_aberta"` → mostra um vídeo (`video`) e o jogador digita uma resposta livre; **não há correção automática** — o host valida na hora quem acertou.

Para adicionar ou remover perguntas, copie um bloco existente do mesmo tipo dentro do array `perguntas` da etapa desejada.

### Pergunta com opções em imagem (ex: labirinto, QR code)

Para perguntas de múltipla escolha onde cada opção é uma imagem (em vez de texto — como o desafio do labirinto), use:

```json
{
  "id": "e1_qrcode1",
  "desafio": "Desafio 5 – Resolva o labirinto",
  "tipo": "escolha",
  "enunciado": "Qual é o caminho correto para sair do labirinto?",
  "imagem": "/assets/qrcode/qrcode-lab1.svg",
  "opcoesTipo": "imagem",
  "opcoes": [
    "/assets/labirinto/opcao-a.svg",
    "/assets/labirinto/opcao-b.svg",
    "/assets/labirinto/opcao-c.svg",
    "/assets/labirinto/opcao-d.svg"
  ],
  "respostaCorreta": 2,
  "imagemSolucao": "/assets/labirinto/solucao-1.svg",
  "pontos": 20,
  "tempoSegundos": 105
}
```

- `"opcoesTipo": "imagem"` faz o telão e o celular mostrarem cada item de `opcoes` como uma imagem clicável (rotulada A, B, C, D), em vez de texto.
- `"imagemSolucao"` é opcional: se presente, aparece automaticamente no telão (só no telão, não no celular dos jogadores) assim que a pergunta é revelada — ótima para mostrar o caminho certo do labirinto ou o QR Code resolvido.
- As imagens de exemplo em `public/assets/labirinto/` e `public/assets/qrcode/` são placeholders — troque pelas fotos reais do seu desafio, mantendo os mesmos nomes de arquivo (ou ajustando os caminhos no JSON).

> Obs: notei que sua pergunta usa "Desafio 5" enquanto o desafio 4 já existente é "Descubra a palavra" — deixei os dois como desafios separados dentro da Etapa 1. Se a ideia era substituir o desafio 4, é só remover ou renomear o bloco `e1_palavra` no `questions.json`.

## 4. Substituir as imagens e vídeos

- **Cabos** (Etapa 1, Desafio 2): troque os arquivos em `public/assets/cabos/` (`cabo-hdmi.svg`, `cabo-usbc.svg`, `cabo-rj45.svg`) por fotos reais. Pode usar `.jpg` ou `.png` — só ajuste o caminho no campo `"imagem"` de `questions.json` para bater com o novo nome do arquivo.
- **Fotos dos filhos** (Etapa 2): troque os arquivos em `public/assets/filhos/` (`filho-01.svg` a `filho-04.svg`) pelas fotos reais, e ajuste o `"imagem"` em `questions.json` se mudar os nomes.
- **Vídeos** (Etapa 3): coloque os arquivos de vídeo (`.mp4` funciona melhor) em `public/assets/videos/`, com os nomes já referenciados em `questions.json` (`video-marcelo-ramos.mp4`, `video-aarao-lyra.mp4`, `video-rafael-balbino.mp4`, `video-lanlink-01.mp4`, `video-lanlink-02.mp4`), ou troque o campo `"video"` para o nome real do arquivo. Se um vídeo não for encontrado, a tela do host mostra um aviso no lugar — assim você percebe antes do jogo começar.

## 5. Como funciona durante o jogo (papel do host)

1. Abra a tela do host. Ela mostra o código da sala e o QR code — peça para os pais entrarem.
2. Conforme os pais entram, os nomes aparecem na tela.
3. Clique **"Iniciar jogo"** quando todos estiverem prontos.
4. Cada pergunta aparece automaticamente nos celulares e no telão, com um cronômetro. Você pode clicar **"Revelar agora"** a qualquer momento para encerrar o tempo antes.
5. Nas perguntas de múltipla escolha e nos enigmas (Etapas 1 e 2), a pontuação é automática assim que revela.
6. Nos vídeos (Etapa 3), depois que o tempo acaba (ou todos respondem), aparece uma tela de **validação**: você vê o que cada pai digitou e marca "Acertou" ou "Errou" manualmente, depois clica **"Confirmar validação"**.
7. Depois de cada revelação, clique **"Mostrar placar"** (opcional, bom para gerar suspense) e depois **"Próxima pergunta"** para seguir.
8. Ao final da última pergunta, aparece automaticamente a tela de **Resultado Final** com pódio dos 3 primeiros colocados.
9. **"Reiniciar tudo"** zera pontuação e volta para o lobby, caso queira jogar de novo.

## 6. Dicas para o dia do evento

- Teste tudo (Wi-Fi, QR code, vídeos) pelo menos uma vez antes do evento, com 2–3 celulares.
- Se possível, use um notebook **exclusivo** para o telão (rodando o `host.html`) e mantenha-o ligado na tomada.
- O jogo aguenta perder e recuperar a conexão do celular (o pai pode dar refresh na página que ele volta pro jogo, mantendo os pontos), então não se preocupe se alguém sair do Wi-Fi por um instante.
