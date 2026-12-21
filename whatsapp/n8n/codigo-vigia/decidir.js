// Why Code: junta sessao do WhatsApp, eventos, avisos do agendamento e site e decide duas
// coisas: reiniciar a sessao sozinho e se ha algo grave para dizer ao responsavel. Grave e
// so o que depende dele; cada motivo sai no maximo uma vez a cada 24 h, das 7h as 22h.
// Constantes (montar-vigia.mjs): SITE, NUMERO
const dados = $getWorkflowStaticData('global');
const chamada = $('Rodar agora').isExecuted ? ($('Rodar agora').first().json.body || {}) : {};
const simulado = chamada.simular === true;
// Na simulacao nada muda: nem a memoria do vigia, nem a sessao, nem mensagem.
const estado = simulado ? JSON.parse(JSON.stringify(dados)) : dados;
estado.avisado = estado.avisado || {};
const agora = Date.now();
const HORA = 3600 * 1000;
const ms = (q) => {
  if (q && typeof q.getTime === 'function') return q.getTime();
  const t = String(q || '');
  return new Date(/[zZ]$|[+-]\d\d:?\d\d$/.test(t) ? t : t.replace(' ', 'T') + 'Z').getTime();
};
const sp = (op) => new Date(agora).toLocaleString('en-CA', { timeZone: 'America/Sao_Paulo', hour12: false, ...op });
const hojeISO = new Date(agora).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const horaSP = Number(sp({ hour: '2-digit' })) % 24;

// ---- sessao do WhatsApp: parada em duas rodadas seguidas, reinicia (no maximo 6 vezes por dia)
const sessao = String(($('Sessão do WhatsApp').first().json || {}).status || 'SEM_RESPOSTA').toUpperCase();
const parada = ['STOPPED', 'FAILED', 'STARTING'].includes(sessao);
estado.parada = parada ? (estado.parada || 0) + 1 : 0;
if (!estado.reinicios || estado.reinicios.dia !== hojeISO) estado.reinicios = { dia: hojeISO, vezes: 0, ultimo: 0 };
const reiniciar = !simulado && estado.parada >= 2 && estado.reinicios.vezes < 6 && agora - estado.reinicios.ultimo > 25 * 60 * 1000;
if (reiniciar) { estado.reinicios.vezes += 1; estado.reinicios.ultimo = agora; }

// ---- eventos (sem texto nem telefone)
const eventos = $('Eventos recentes').all().map((i) => i.json).filter((r) => r && r.tipo)
  .map((r) => ({ dia: r.dia, tipo: r.tipo, pessoa: r.pessoa || '', em: ms(r.createdAt) || 0 }));
const pessoas = (lista) => new Set(lista.map((e) => e.pessoa).filter(Boolean)).size;
const desde = (motivo, horas) => Math.max(agora - horas * HORA, estado.avisado[motivo] || 0);
const doTipo = (tipos, inicio) => eventos.filter((e) => tipos.includes(e.tipo) && e.em > inicio);

const graves = {};
// A operadora avisou que a linha vai ser cancelada ou bloqueada.
if (doTipo(['linha_em_risco'], desde('linha', 24)).length) {
  graves.linha = '📵 *A linha pode ser cancelada.* A operadora avisou neste número. Faça uma recarga no ' + NUMERO + ' pelo app da operadora. Sem a linha, o Cidinho e os lembretes param.';
}
// A IA falha com mais de uma pessoa e em pelo menos metade das perguntas das ultimas 6 h.
const falhas = doTipo(['falha_ia'], desde('ia', 6));
const perguntas = doTipo(['ia', 'opcao_1'], desde('ia', 6));
if (falhas.length >= 3 && pessoas(falhas) >= 2 && falhas.length * 2 >= perguntas.length) {
  graves.ia = '🤖 *O Cidinho não está conseguindo responder*: ' + pessoas(falhas) + ' pessoas receberam só a mensagem de falha nas últimas horas. O mais comum é o crédito da Anthropic ter acabado: console.anthropic.com';
}
// Confirmacao, lembrete e "RG chegou" parados: so se religa a mao.
const avisos = $('Situação dos avisos').first().json || {};
if (avisos.ok === true && avisos.disjuntor === true) {
  graves.avisos = '🛑 *As confirmações e os lembretes do agendamento pararam* depois de falhas seguidas no envio. Para religar, apague o documento whatsapp_controle/disjuntor no Firebase.';
}
// Site sem resposta em duas rodadas seguidas, ou tres pessoas com erro na mesma abertura.
const agenda = $('Agenda do site').first().json || {};
estado.siteFora = Array.isArray(agenda.dias) ? 0 : (estado.siteFora || 0) + 1;
const comErro = pessoas(eventos.filter((e) => e.tipo === 'problema_site' && e.dia === hojeISO && e.em > (estado.avisado.site || 0)));
if (estado.siteFora >= 2) graves.site = '🌐 *O site do agendamento não está respondendo*: ' + SITE;
else if (comErro >= 3) graves.site = '🌐 *' + comErro + ' pessoas relataram erro no site* na abertura de hoje. Vale abrir e testar: ' + SITE;

const motivos = Object.keys(graves).filter((m) => agora - (estado.avisado[m] || 0) > 24 * HORA);
const texto = motivos.length ? ['🔔 *WhatsApp do RG: precisa de você*', ...motivos.map((m) => graves[m])].join('\n\n') : '';
const hoje = {};
for (const e of eventos) if (e.dia === hojeISO) hoje[e.tipo] = (hoje[e.tipo] || 0) + 1;
return [{ json: {
  enviar: !simulado && motivos.length > 0 && horaSP >= 7 && horaSP < 22,
  reiniciar, motivos, texto, simulado, sessao,
  site: estado.siteFora ? 'sem resposta' : 'ok',
  avisos: avisos.ok === true ? { disjuntor: avisos.disjuntor === true, enviadosHoje: avisos.enviadosHoje } : 'sem resposta',
  hoje, pessoasHoje: pessoas(eventos.filter((e) => e.dia === hojeISO && e.tipo === 'resposta')),
} }];
