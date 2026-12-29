# Conversas do WhatsApp no painel da recepção

29/12/2026. Pedido do responsável: ver no painel as conversas do número do RG, "como se fosse um zap web".

## O que é

A aba **Conversas** do painel (`/painel`), entre "RG pronto" e "Configuração":

- a lista das conversas do número do RG, da mais recente para a mais antiga, com busca por nome ou número;
- a conversa aberta, com as mensagens, a hora e a situação de cada resposta (enviada, entregue, lida);
- um quadro com o horário ligado àquele celular (marcado, atendido, faltou, cancelado ou nenhum), achado do mesmo jeito que o robô acha;
- a caixa de resposta.

O robô continua respondendo sozinho. Quem responde pelo painel assume aquela conversa: **o robô para de responder àquela pessoa por 24 horas**. O botão "Devolver ao robô" encerra a pausa na hora. É a mesma pausa de quando o responsável escreve pelo celular do número (tabela `cin_cidinho_pausa` do n8n).

## O caminho

```
painel  →  callable conversasWhatsappAdmin  →  fluxo CinWhatsConversa (n8n da Câmara)  →  WAHA, sessão cin
```

- O navegador nunca fala com o WhatsApp nem com o n8n. Ele só chama a callable.
- A callable confere se quem pede é admin ativo (a regra do resto do painel), aplica os tetos e repassa ao fluxo com o segredo `WHATSAPP_CIN_N8N_TOKEN`, no cabeçalho `X-Cin-Token`. O fluxo guarda só o SHA-256 do segredo.
- O endereço do fluxo é o parâmetro `WHATSAPP_CIN_CONVERSAS_URL`. Ele precisa estar no `.env` do projeto (`functions/.env.<projeto>`): a publicação sem perguntas (`--non-interactive`) não usa o valor padrão do código.
- O que volta do fluxo é conferido campo a campo antes de ir para a tela (`functions/whatsapp-conversas.js`). O painel recebe texto curto e números, nunca o objeto do WAHA.

| Ação | O que faz |
|---|---|
| `conversas` | A lista, até 50 por vez (`pulo` traz as seguintes). |
| `mensagens` | As últimas mensagens da conversa, até 100 por vez (a tela pede 50); `pulo` traz as mais antigas. Com `comAgenda`, vem junto o quadro do horário. |
| `enviar` | Texto de até 1.500 caracteres, só para quem já tem conversa com o número. Grava a pausa de 24 h, marca a conversa como lida e envia. |
| `retomar` | Apaga a pausa: o robô volta a responder. |

## O que fica guardado

- **Nada das conversas vai para o Firestore.** O histórico é o do próprio WhatsApp.
- O fluxo do n8n não guarda os dados das execuções, nem quando falha.
- Em `logs_admin` fica quem respondeu ou devolveu a conversa ao robô, quando, o final do número ("WhatsApp final 1234") e o tamanho da mensagem. O texto não fica.
- No navegador, nada vai para `localStorage`, `sessionStorage` ou cookie. O rascunho de cada conversa fica só na memória da página e some ao sair, ao recarregar ou quando a pessoa perde o acesso.
- Abrir uma conversa no painel **não** marca as mensagens como lidas no WhatsApp. Responder marca.

## Quem vê

Todo admin ativo (`admins/{email}` com `ativo: true`).

Para tirar a aba de uma pessoa sem tirar o resto do painel: no Firestore, no documento `admins/{email}` dela, criar o campo `conversas` com o valor booleano `false`. A aba some na próxima vez que ela abrir o painel; se ela estiver com a aba aberta, a tela é limpa no pedido seguinte. O servidor recusa os pedidos dela (motivo `sem_acesso`), então esconder o botão não é a única barreira. Para devolver o acesso, apagar o campo ou pôr `true`.

## Limites

- **Só texto.** Foto, vídeo, áudio, documento, figurinha, localização, contato e enquete aparecem como uma marca, com a legenda quando há. Nada é baixado. Para abrir o anexo, só no celular do número.
- **Não abre conversa nova.** Só responde a quem já tem histórico com o número.
- A tela não distingue a resposta do robô da resposta de uma pessoa da Câmara: as duas aparecem como "Câmara".
- Não há contagem de não lidas nem aviso sonoro. Na lista, um ponto verde marca as conversas em que a última mensagem é da pessoa.
- A tela se atualiza sozinha: a conversa aberta a cada 15 s e a lista a cada 60 s, só com a aba Conversas na frente e a janela visível. Depois de 10 minutos sem uso a atualização para; qualquer clique ou tecla na tela retoma.
- Tetos por pessoa: 60 leituras por minuto; 30 respostas ou devoluções a cada 5 minutos.
- Se o envio falhar depois de a pausa ser gravada, a pausa aparece na conversa e dá para devolver ao robô.
- Envio sem confirmação (a resposta do servidor se perdeu no caminho): a tela não afirma que a mensagem não saiu. Ela confere a conversa e, se a mensagem estiver lá, tira o texto da caixa para ninguém enviar duas vezes.
- No celular a tela mostra a lista ou a conversa, uma de cada vez. O "voltar" do aparelho fecha a conversa e volta para a lista.

## Arquivos

| Arquivo | O que é |
|---|---|
| `public/recepcao.html`, `recepcao.js` (bloco "Conversas do WhatsApp"), `recepcao.css` (seção 15) | A aba. |
| `functions/index.js` (`conversasWhatsappAdmin`, `assertAdmin`) | A callable, os tetos, o registro em `logs_admin` e o quadro do horário. |
| `functions/whatsapp-conversas.js` | Confere o pedido do painel e a resposta do fluxo. |
| `whatsapp/n8n/montar-conversas.mjs`, `codigo-conversas/` | Geram `whatsapp/n8n/cin-whatsapp-conversas.json`, o fluxo `CinWhatsConversa`. |

## Testes

```
cd functions && npm test
node whatsapp/n8n/testar-conversas.mjs
```

- `functions/whatsapp-conversas.test.js`: o pedido e a resposta, campo a campo.
- `functions/conversas-painel.test.js`: a callable (acesso, tetos, registro, quadro do horário).
- `functions/conversas-tela.test.js`: a tela (o que a pessoa escreveu nunca vira marcação, erros de envio, rascunho por conversa, atualização, o "voltar" no celular).
- `whatsapp/n8n/testar-conversas.mjs`: o fluxo, sem n8n (o que o pedido precisa ter, o que vira lista e mensagem, a chave da pausa do robô e a ordem dos passos ao responder).

## Painel local

Para mexer na aba sem tocar no que está no ar:

```
node scripts/painel-local.js
```

Sobe os emuladores do Firebase com agendamentos inventados e um **WhatsApp de mentira** (`127.0.0.1:5051`), e serve o painel em `http://localhost:5050/painel?emulador`. A conta de teste está em `CONTA_TESTE`, no próprio roteiro.

O WhatsApp de mentira tem uma conversa para cada caso: anexos, robô parado, quem mandou SAIR, número que o WhatsApp não identifica, texto com marcação, conversa sem mensagem, conversa comprida (130 mensagens), mais de 50 conversas, envio que falha, envio que sai mas perde a resposta e envio que demora. Quem recebe uma mensagem do painel responde sozinho em alguns segundos. O estado fica na memória: reiniciar o roteiro zera tudo.

## Publicar

1. `firebase deploy --only functions:conversasWhatsappAdmin` e, depois, `--only hosting` (a aba só funciona com a função no ar).
2. No n8n da Câmara: `node whatsapp/n8n/montar-conversas.mjs <sha256 do token>` gera o fluxo; importar, publicar e reiniciar o n8n para o webhook entrar. Como nos outros fluxos, o reinício fica fora dos minutos em que a fila de avisos roda (de 5 em 5 minutos, das 7h às 21h55).
