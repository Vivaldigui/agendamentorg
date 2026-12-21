// Gera whatsapp/n8n/cin-whatsapp-vigia.json: o vigia do WhatsApp da CIN (21/12/2026, decisao
// do responsavel: mensagem no celular dele so em caso grave). Entrou no lugar do
// resumo diario das 21h10 e usa o mesmo id (CinWhatsResumo1): importar este substitui aquele.
//
// A cada 10 minutos, fora dos minutos em que os avisos do agendamento saem (:00, :05, :10...):
// - sessao do WhatsApp parada em duas rodadas seguidas: reinicia sozinho, sem avisar;
// - mensagem ao responsavel so quando depende dele, no maximo uma por motivo a cada 24 h:
//     linha   a operadora avisou que a linha vai ser cancelada (falta de recarga);
//     ia      a IA esta falhando com mais de uma pessoa (credito da Anthropic);
//     avisos  confirmacoes e lembretes pararam (disjuntor ligado);
//     site    o site nao responde, ou tres pessoas relataram erro na mesma abertura.
// A decisao fica em codigo-vigia/decidir.js (testar-vigia.mjs).
//
// Limite: a mensagem sai pelo proprio numero da CIN. Se ele for desconectado do WhatsApp
// (pedir QR code), nao ha como avisar por aqui.
//
// Uso: node whatsapp/n8n/montar-vigia.mjs
// Na hora, so de dentro do servidor (127.0.0.1): POST http://127.0.0.1:5678/webhook/cin-vigia
//   {"simular": true} devolve a decisao e a contagem do dia sem enviar nada.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validarFluxo } from './validar-fluxo.mjs';

const aqui = dirname(fileURLToPath(import.meta.url));
let n = 0;
const uid = () => `c4000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const nos = [];
const no = (nome, tipo, versao, posicao, parametros, extra = {}) => {
  nos.push({ id: uid(), name: nome, type: tipo, typeVersion: versao, position: posicao, parameters: parametros, ...extra });
};

const WAHA = 'http://camara-itanhandu_waha-cin:3000';
const SESSAO = 'cin';
const NUMERO = '(35) 98421-5361';
const SITE = 'https://cin.itanhandu.cam.mg.gov.br';
const ROBO_URL = 'https://southamerica-east1-agendamento-cin-itanhandu.cloudfunctions.net/cinRoboAgendamento';
const AVISO_PARA = '5535999901497';
const comChave = { authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth' };
const credencialWaha = { credentials: { httpHeaderAuth: { id: 'CinWahaKey000001', name: 'WAHA da CIN' } } };
const credencialRobo = { credentials: { httpHeaderAuth: { id: 'CinRoboToken0001', name: 'Robô da CIN (functions)' } } };
const segue = { executeOnce: true, alwaysOutputData: true, onError: 'continueRegularOutput' };
const D = "$('Decidir').first().json";
const dia = (diasAtras) => `={{ new Date(Date.now() - ${diasAtras} * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) }}`;
const se = (nome, posicao, expr) => no(nome, 'n8n-nodes-base.if', 2.2, posicao, {
  conditions: {
    options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
    conditions: [{ id: uid(), leftValue: `={{ ${expr} }}`, rightValue: '', operator: { type: 'boolean', operation: 'true', singleValue: true } }],
    combinator: 'and',
  },
  options: {},
});
const noCodigo = (nome, posicao, jsCode) => no(nome, 'n8n-nodes-base.code', 2, posicao, { mode: 'runOnceForAllItems', language: 'javaScript', jsCode });

no('A cada 10 minutos', 'n8n-nodes-base.scheduleTrigger', 1.2, [0, 100], {
  rule: { interval: [{ field: 'cronExpression', expression: '3-59/10 * * * *' }] },
}, { notes: 'Minutos 3, 13, 23…: longe das rodadas de envio (:00, :05, :10…).', notesInFlow: true });
no('Rodar agora', 'n8n-nodes-base.webhook', 2, [0, 300], {
  httpMethod: 'POST',
  path: 'cin-vigia',
  responseMode: 'lastNode',
  options: { ipWhitelist: '127.0.0.1,::1,::ffff:127.0.0.1' },
}, { webhookId: 'c4a1e2d4-6b7f-4c21-9a3e-7d2b8e4f1d05' });
no('Sessão do WhatsApp', 'n8n-nodes-base.httpRequest', 4.2, [240, 200], {
  method: 'GET', url: `${WAHA}/api/sessions/${SESSAO}`, ...comChave, options: { timeout: 15000 },
}, { ...credencialWaha, ...segue });
no('Eventos recentes', 'n8n-nodes-base.dataTable', 1.1, [480, 200], {
  resource: 'row', operation: 'get', dataTableId: { __rl: true, mode: 'name', value: 'cin_cidinho_eventos' },
  matchType: 'anyCondition',
  filters: { conditions: [
    { keyName: 'dia', condition: 'eq', keyValue: dia(0) },
    { keyName: 'dia', condition: 'eq', keyValue: dia(1) },
  ] },
  returnAll: true,
}, segue);
no('Situação dos avisos', 'n8n-nodes-base.httpRequest', 4.2, [720, 200], {
  method: 'POST', url: ROBO_URL, ...comChave,
  sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify({ acao: "status" }) }}',
  options: { timeout: 20000 },
}, { ...credencialRobo, ...segue });
no('Agenda do site', 'n8n-nodes-base.httpRequest', 4.2, [960, 200], {
  method: 'GET', url: `${SITE}/api/agenda-publica`,
  options: { timeout: 15000, response: { response: { responseFormat: 'json' } } },
}, segue);
noCodigo('Decidir', [1200, 200], `const SITE = ${JSON.stringify(SITE)};\nconst NUMERO = ${JSON.stringify(NUMERO)};\n`
  + readFileSync(join(aqui, 'codigo-vigia', 'decidir.js'), 'utf8').replace(/\r\n/g, '\n'));
se('Reiniciar?', [1440, 200], `${D}.reiniciar === true`);
no('Reiniciar sessão', 'n8n-nodes-base.httpRequest', 4.2, [1680, 100], {
  method: 'POST', url: `${WAHA}/api/sessions/${SESSAO}/restart`, ...comChave, options: { timeout: 30000 },
}, { ...credencialWaha, ...segue });
se('Avisar?', [1920, 200], `${D}.enviar === true`);
// O WhatsApp pode guardar o numero do responsavel sem o nono digito: o WAHA diz o chatId certo.
no('Número do responsável', 'n8n-nodes-base.httpRequest', 4.2, [2160, 100], {
  method: 'GET', url: `${WAHA}/api/contacts/check-exists`, ...comChave,
  sendQuery: true,
  queryParameters: { parameters: [{ name: 'phone', value: AVISO_PARA }, { name: 'session', value: SESSAO }] },
  options: { timeout: 15000 },
}, { ...credencialWaha, ...segue });
no('Avisar o responsável', 'n8n-nodes-base.httpRequest', 4.2, [2400, 100], {
  method: 'POST', url: `${WAHA}/api/sendText`, ...comChave,
  sendBody: true, specifyBody: 'json',
  jsonBody: `={{ JSON.stringify({ session: '${SESSAO}', chatId: $json.chatId || '${AVISO_PARA}@c.us', text: ${D}.texto, linkPreview: false }) }}`,
  options: { timeout: 30000 },
}, { ...credencialWaha, ...segue });
noCodigo('Marcar avisado', [2640, 100], `// Why Code: guarda quando cada motivo foi avisado. Se o envio falhou, a proxima rodada tenta de novo.
if (!$input.first().json.error) {
  const dados = $getWorkflowStaticData('global');
  dados.avisado = dados.avisado || {};
  for (const m of ${D}.motivos) dados.avisado[m] = Date.now();
}
return [{ json: { avisado: !$input.first().json.error } }];`);
noCodigo('Resultado', [2880, 200], `// Why Code: resposta do "Rodar agora": a decisao e a contagem do dia, sem texto nem telefone de ninguem.
return [{ json: { ...${D}, enviado: $('Marcar avisado').isExecuted ? $('Marcar avisado').first().json.avisado : false } }];`);

// [de, para, saida]
const ligacoes = [
  ['A cada 10 minutos', 'Sessão do WhatsApp'],
  ['Rodar agora', 'Sessão do WhatsApp'],
  ['Sessão do WhatsApp', 'Eventos recentes'],
  ['Eventos recentes', 'Situação dos avisos'],
  ['Situação dos avisos', 'Agenda do site'],
  ['Agenda do site', 'Decidir'],
  ['Decidir', 'Reiniciar?'],
  ['Reiniciar?', 'Reiniciar sessão', 0],
  ['Reiniciar?', 'Avisar?', 1],
  ['Reiniciar sessão', 'Avisar?'],
  ['Avisar?', 'Número do responsável', 0],
  ['Avisar?', 'Resultado', 1],
  ['Número do responsável', 'Avisar o responsável'],
  ['Avisar o responsável', 'Marcar avisado'],
  ['Marcar avisado', 'Resultado'],
];
const nomes = new Set(nos.map((x) => x.name));
const connections = {};
for (const [de, para, saida = 0] of ligacoes) {
  if (!nomes.has(de) || !nomes.has(para)) throw new Error(`Ligação com nó inexistente: ${de} -> ${para}`);
  connections[de] ??= { main: [] };
  while (connections[de].main.length <= saida) connections[de].main.push([]);
  connections[de].main[saida].push({ node: para, type: 'main', index: 0 });
}
const fluxo = {
  id: 'CinWhatsResumo1',
  name: 'CIN — vigia do WhatsApp (só avisa o responsável se for grave)',
  active: false,
  nodes: nos,
  connections,
  // 144 rodadas por dia: so as que falham ficam guardadas.
  settings: { executionOrder: 'v1', timezone: 'America/Sao_Paulo', saveDataSuccessExecution: 'none', saveDataErrorExecution: 'all' },
  pinData: {},
  tags: [],
};
validarFluxo(fluxo);
writeFileSync(join(aqui, 'cin-whatsapp-vigia.json'), `${JSON.stringify(fluxo, null, 2)}\n`);
console.log(`cin-whatsapp-vigia.json: ${nos.length} nós`);
