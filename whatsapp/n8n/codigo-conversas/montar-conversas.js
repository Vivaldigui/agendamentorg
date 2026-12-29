// Why Code: resume a lista de conversas do WAHA para o painel: so conversa com pessoa,
// com o nome, o telefone e uma linha da ultima mensagem. A foto do perfil nao vai.
// Funcoes: comum.js
const pedido = $('Ler pedido').first().json;
const recebidas = $input.all().map((i) => i.json || {}).filter((c) => c.id);
const conversas = recebidas
  .filter((c) => /@(c\.us|lid)$/.test(String(c.id)))
  .map((c) => {
    const u = c.lastMessage || {};
    const tipo = tipoDaMensagem(u);
    const quando = milissegundos(u.timestamp || (c._chat || {}).conversationTimestamp);
    const linha = emUmaLinha(u.body, 140);
    return {
      id: String(c.id),
      nome: emUmaLinha(c.name, 80),
      telefone: telefoneDoChat(c.id),
      quando,
      ultima: quando ? {
        texto: tipo === 'texto' ? linha : ('[' + tipo + ']' + (linha ? ' ' + linha : '')),
        origem: origemDaMensagem(u),
      } : null,
    };
  });
return [{ json: { conversas, temMais: recebidas.length >= pedido.limite } }];
