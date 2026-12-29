// Why Code: a mesma chave que o fluxo de entrada usa nas tabelas do robo (telefone.js): o
// telefone com 55 e nono digito, ou "chat_" + o chat quando nao ha celular brasileiro.
// Sem a mesma chave, a pausa gravada daqui nao seguraria o robo.
// Funcoes: comum.js
const pedido = $('Ler pedido').first().json;
const lid = pedido.ehLid && $('Telefone do LID').isExecuted ? ($('Telefone do LID').first().json || {}) : {};
const origem = pedido.ehLid ? String(lid.pn || lid.phoneNumber || '') : pedido.chatId;
const telefone = telefoneDoChat(origem);
return [{ json: { ...pedido, telefone, conversa: telefone || ('chat_' + pedido.chatId) } }];
