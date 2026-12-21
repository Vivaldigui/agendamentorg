// Why Code: uma linha por evento da conversa, sem texto nem telefone (so o dia de Sao
// Paulo, o tipo e 10 caracteres do hash do telefone, para contar pessoas). Roda tambem
// quando nada foi enviado: "resposta" so entra se uma mensagem saiu.
const p = $('Preparar Cidinho').first().json;
const dia = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const pessoa = String($('Hash do telefone').first().json.telefoneHash || '').slice(0, 10);
const deu = (nome) => {
  try { return $(nome).isExecuted ? ($(nome).first().json || {}) : null; } catch (e) { return null; }
};
const envio = deu('Enviar resposta do Cidinho');
const tipos = [...(envio ? ['resposta'] : []), ...(p.eventos || [])];
if (envio && envio.error) tipos.push('falha_envio');
const ia = deu('Perguntar ao Cidinho');
if (ia && (ia.error || ia.falhou === true)) tipos.push('falha_ia');
else if (ia && !envio) tipos.push('silencio_ia');
const agendamento = deu('Resposta do agendamento');
if (agendamento && agendamento.evento) tipos.push(agendamento.evento);
const baixar = deu('Baixar áudio');
const transcrever = deu('Transcrever áudio');
if ((baixar && baixar.error) || (transcrever && transcrever.error)) tipos.push('falha_audio');
return tipos.filter(Boolean).map((tipo) => ({ json: { dia, tipo, pessoa } }));
