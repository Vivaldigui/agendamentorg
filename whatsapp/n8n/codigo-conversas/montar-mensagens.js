// Why Code: resume as mensagens de uma conversa para o painel, da mais antiga para a mais
// nova, e diz se o robo esta em pausa nela e se a pessoa pediu para sair dos avisos.
// Midia nao e baixada: vai so a marca ([foto], [áudio]) e a legenda.
// Funcoes: comum.js
const c = $('Chave da conversa').first().json;
const recebidas = $input.all().map((i) => i.json || {}).filter((m) => m.id && m.timestamp);
const mensagens = recebidas
  .map((m) => {
    const tipo = tipoDaMensagem(m);
    const origem = origemDaMensagem(m);
    return {
      id: String(m.id),
      quando: milissegundos(m.timestamp),
      origem,
      tipo,
      texto: String(m.body || '').slice(0, 4000),
      situacao: origem === 'pessoa' ? '' : String(m.ackName || '').toLowerCase(),
    };
  })
  // Reacao, mensagem apagada e aviso interno do WhatsApp chegam sem texto e sem midia.
  .filter((m) => m.quando && (m.texto || m.tipo !== 'texto'))
  .sort((a, b) => a.quando - b.quando);
// "ate" volta como ISO ou como "AAAA-MM-DD hh:mm:ss" (UTC, sem o Z): os dois viram UTC.
const fimDaPausa = (valor) => {
  const a = String(valor || '');
  if (!a) return 0;
  const t = new Date(/[zZ]$|[+-]\d\d:?\d\d$/.test(a) ? a : a.replace(' ', 'T') + 'Z').getTime();
  return Number.isFinite(t) ? t : 0;
};
const pausas = $('Pausa da conversa').isExecuted ? $('Pausa da conversa').all().map((i) => fimDaPausa((i.json || {}).ate)) : [];
const ate = Math.max(0, ...pausas);
const saiu = $('Na lista de saída').isExecuted && $('Na lista de saída').all().some((i) => i.json && i.json.telefone);
return [{ json: {
  mensagens,
  temMais: recebidas.length >= c.limite,
  telefone: c.telefone,
  pausadoAte: ate > Date.now() ? new Date(ate).toISOString() : '',
  saiu: Boolean(c.telefone) && saiu,
} }];
