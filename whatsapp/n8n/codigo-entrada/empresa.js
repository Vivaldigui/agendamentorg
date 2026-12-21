// Comum a "Ler mensagem" e "Preparar Cidinho" (montar-entrada.mjs junta este trecho aos dois).
// Conta de empresa na API oficial do WhatsApp (operadora, loja, entrega): o emissor do nome
// verificado e "ent:wa". O WhatsApp Business de quem e daqui e "smb:wa" e continua atendido.
// Do outro lado nao ha ninguem lendo: responder faria dois robos conversarem sem fim.
const deEmpresa = (m) => {
  const bruto = (m && m._data) || {};
  const emissor = String((((bruto.Info || {}).VerifiedName || {}).Details || {}).issuer || '');
  return emissor === 'ent:wa' || Boolean((bruto.Message || {}).templateMessage);
};
// Aviso da operadora de que a linha deste numero vai ser cancelada ou bloqueada (falta de
// recarga). Sem a linha, o Cidinho e os lembretes param: e um dos casos que o vigia avisa.
const linhaEmRisco = (texto) => {
  const t = String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const LINHA = '(linha|chip|numero de (celular|telefone)|(este|seu) numero(?! d[eo] (pedido|protocolo|cartao)))';
  return new RegExp('\\b' + LINHA + '\\b[^.!?]{0,80}\\b(cancelad|suspens|bloquead|desativad)').test(t)
    || new RegExp('\\b(cancelamento|suspensao|bloqueio|desativacao) d[aeo] (sua |seu |esta |este )?' + LINHA + '\\b').test(t);
};
