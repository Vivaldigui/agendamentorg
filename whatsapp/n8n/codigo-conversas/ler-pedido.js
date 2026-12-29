// Why Code: confere o token e os campos do pedido num passo so, e devolve o motivo
// da recusa. So a function conversasWhatsappAdmin chama este fluxo.
// Constantes (montar-conversas.mjs): HASH_TOKEN
const entrada = $input.first().json || {};
const corpo = entrada.body || {};
const autorizado = entrada.tokenHash === HASH_TOKEN;
const acao = String(corpo.acao || '');
const chatId = String(corpo.chatId || '');
// So conversa com pessoa: grupo, status e canal ficam de fora.
const chatValido = /^\d{8,20}@(c\.us|lid)$/.test(chatId);
const texto = typeof corpo.texto === 'string' ? corpo.texto.replace(/\r\n?/g, '\n').trim() : '';
const inteiro = (valor, minimo, maximo, padrao) => {
  const n = Math.trunc(Number(valor));
  return Number.isFinite(n) ? Math.min(maximo, Math.max(minimo, n)) : padrao;
};
let motivo = '';
if (!autorizado) motivo = 'nao_autorizado';
else if (!['conversas', 'mensagens', 'enviar', 'retomar'].includes(acao)) motivo = 'acao_invalida';
else if (acao !== 'conversas' && !chatValido) motivo = 'conversa_invalida';
else if (acao === 'enviar' && (!texto || texto.length > 1500)) motivo = 'texto_invalido';
const lista = acao === 'conversas';
return [{ json: {
  valido: !motivo,
  motivo,
  codigo: motivo === 'nao_autorizado' ? 401 : 400,
  acao,
  grupo: lista ? 'lista' : 'conversa',
  chatId: lista ? '' : chatId,
  ehLid: !lista && chatId.endsWith('@lid'),
  texto: acao === 'enviar' ? texto : '',
  limite: inteiro(corpo.limite, 1, lista ? 50 : 100, lista ? 30 : 50),
  pulo: inteiro(corpo.pulo, 0, 5000, 0),
} }];
