// Gera whatsapp/n8n/cin-whatsapp-conversas.json: o fluxo do n8n da Camara que mostra
// ao painel da recepcao as conversas do numero do RG (WAHA da CIN, sessao cin), como
// um WhatsApp Web so de texto. Pedido do responsavel em 29/12/2026.
//
// Uso: node whatsapp/n8n/montar-conversas.mjs <sha256 do token>
// O token e o mesmo do fluxo de envio (segredo WHATSAPP_CIN_N8N_TOKEN do Firebase); o
// fluxo guarda so o SHA-256 dele e compara com o hash do cabecalho X-Cin-Token. Quem
// chama e a function conversasWhatsappAdmin (functions/whatsapp-conversas.js), que so
// atende quem esta logado no painel.
//
// Pedido (JSON): { acao, chatId?, texto?, limite?, pulo? }
//   conversas -> 200 { conversas: [{ id, nome, telefone, quando, ultima }], temMais }
//   mensagens -> 200 { mensagens: [{ id, quando, origem, tipo, texto, situacao }], temMais,
//                      telefone, pausadoAte, saiu }
//   enviar    -> 200 { enviado: true, mensagemId, pausadoAte }
//                409 { erro: "sem_conversa" } quando o numero nunca conversou com o RG
//   retomar   -> 200 { ok: true }
//   400/401 { erro } pedido recusado; 502 { erro: "waha" } o WAHA nao respondeu
//
// Regras:
// - So conversa com pessoa (grupo, status e canal ficam de fora) e so texto: foto, audio e
//   documento aparecem como marca ([foto], [áudio]); nada e baixado.
// - Responder pelo painel pausa o robo naquela conversa por 24 h, como ja acontece quando o
//   responsavel escreve pelo celular do numero (mesma tabela, cin_cidinho_pausa). "retomar"
//   apaga a pausa e o robo volta a responder.
// - Daqui nao se abre conversa nova: so se responde a quem ja tem historico com o numero.
// - O fluxo nao grava conversa em lugar nenhum, nem quando falha.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validarFluxo } from './validar-fluxo.mjs';

const hashToken = String(process.argv[2] || '').trim().toLowerCase();
if (!/^[0-9a-f]{64}$/.test(hashToken)) {
  console.error('Informe o SHA-256 (64 hex) do token.');
  process.exit(1);
}

const aqui = dirname(fileURLToPath(import.meta.url));
let n = 0;
const uid = () => `c5000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const cond = (esquerda, operador, direita) => ({ id: uid(), leftValue: esquerda, rightValue: direita ?? '', operator: operador });
const condicoes = (lista) => ({
  options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
  conditions: lista,
  combinator: 'and',
});
const verdadeiro = (expr) => cond(expr, { type: 'boolean', operation: 'true', singleValue: true });
const igual = (expr, valor) => cond(expr, { type: 'string', operation: 'equals' }, valor);
const campo = (nome, valor, tipo = 'string') => ({ id: uid(), name: nome, value: valor, type: tipo });
const tabela = (nome) => ({ __rl: true, mode: 'name', value: nome });
const insercao = () => ({
  mappingMode: 'autoMapInputData', value: {}, matchingColumns: [], schema: [],
  attemptToConvertTypes: false, convertFieldsToString: false,
});
const nos = [];
const no = (nome, tipo, versao, posicao, parametros, extra = {}) => {
  nos.push({ id: uid(), name: nome, type: tipo, typeVersion: versao, position: posicao, parameters: parametros, ...extra });
};
const ligacoes = [];
const liga = (de, para, saida = 0) => ligacoes.push({ de, para, saida });
const lerCodigo = (arquivo) => readFileSync(join(aqui, 'codigo-conversas', arquivo), 'utf8').replace(/\r\n/g, '\n');
const codigo = (arquivo, constantes = {}, comuns = []) => [
  ...Object.entries(constantes).map(([k, v]) => `const ${k} = ${JSON.stringify(v)};\n`),
  ...comuns.map(lerCodigo),
  lerCodigo(arquivo),
].join('');
const noCodigo = (nome, posicao, jsCode, extra = {}) => no(nome, 'n8n-nodes-base.code', 2, posicao, {
  mode: 'runOnceForAllItems', language: 'javaScript', jsCode,
}, extra);

const WAHA = 'http://camara-itanhandu_waha-cin:3000';
const SESSAO = 'cin';
const TABELA_PAUSA = 'cin_cidinho_pausa';
const TABELA_SAIDA = 'cin_whatsapp_saida';
// A mesma pausa de quando o responsavel escreve pelo celular (PAUSA_HUMANO_H, montar-entrada.mjs).
const PAUSA_HUMANO_H = 24;
const credencialWaha = { credentials: { httpHeaderAuth: { id: 'CinWahaKey000001', name: 'WAHA da CIN' } } };
const P = "$('Ler pedido').first().json";
const C = "$('Chave da conversa').first().json";
const ID_WAHA = "($json.id && typeof $json.id === 'object' ? ($json.id._serialized || $json.id.id || '') : ($json.id || ($json.key && $json.key.id) || ''))";
const responder = (nome, posicao, codigoHttp, expressao) => no(nome, 'n8n-nodes-base.respondToWebhook', 1.1, posicao, {
  respondWith: 'json',
  responseBody: `={{ JSON.stringify(${expressao}) }}`,
  options: { responseCode: codigoHttp },
});
const waha = (nome, posicao, metodo, url, resto, extra = {}) => no(nome, 'n8n-nodes-base.httpRequest', 4.2, posicao, {
  method: metodo,
  url,
  authentication: 'genericCredentialType',
  genericAuthType: 'httpHeaderAuth',
  ...resto,
}, { ...credencialWaha, ...extra });
const consulta = (pares) => ({ sendQuery: true, queryParameters: { parameters: pares.map(([name, value]) => ({ name, value })) } });
const corpoJson = (expressao) => ({ sendBody: true, specifyBody: 'json', jsonBody: `={{ JSON.stringify(${expressao}) }}` });
const URL_MENSAGENS = `={{ '${WAHA}/api/${SESSAO}/chats/' + encodeURIComponent(${C}.chatId) + '/messages' }}`;

// ---- entrada e conferencia
no('Receber pedido', 'n8n-nodes-base.webhook', 2, [0, 300], {
  httpMethod: 'POST',
  path: 'cin-whatsapp-conversas',
  responseMode: 'responseNode',
  options: {},
}, { webhookId: 'c5a0f6e2-5b7d-4c11-9a3e-7d2b8e4f1a05' });
no('Hash do token', 'n8n-nodes-base.crypto', 1, [220, 300], {
  action: 'hash',
  type: 'SHA256',
  value: "={{ String($json.headers['x-cin-token'] || '') }}",
  dataPropertyName: 'tokenHash',
  encoding: 'hex',
});
noCodigo('Ler pedido', [440, 300], codigo('ler-pedido.js', { HASH_TOKEN: hashToken }));
no('Pedido válido?', 'n8n-nodes-base.if', 2.2, [660, 300], {
  conditions: condicoes([verdadeiro('={{ $json.valido }}')]),
  options: {},
}, { notes: 'Confere o hash do cabeçalho X-Cin-Token (o token fica só no Firebase) e os campos.', notesInFlow: true });
no('Recusar pedido', 'n8n-nodes-base.respondToWebhook', 1.1, [880, 520], {
  respondWith: 'json',
  responseBody: '={{ JSON.stringify({ erro: $json.motivo }) }}',
  options: { responseCode: '={{ $json.codigo }}' },
});
no('Lista ou conversa?', 'n8n-nodes-base.if', 2.2, [880, 200], {
  conditions: condicoes([igual('={{ $json.grupo }}', 'lista')]),
  options: {},
});

// ---- conversas: a lista, da mais recente para a mais antiga
waha('Buscar conversas', [1100, 0], 'GET', `${WAHA}/api/${SESSAO}/chats/overview`, {
  ...consulta([['limit', `={{ ${P}.limite }}`], ['offset', `={{ ${P}.pulo }}`]]),
  options: { timeout: 20000 },
}, { alwaysOutputData: true, onError: 'continueErrorOutput' });
noCodigo('Montar conversas', [1320, -60], codigo('montar-conversas.js', {}, ['comum.js']));
responder('Responder conversas', [1540, -60], 200, '$json');

// ---- uma conversa: a chave das tabelas do robo (o WhatsApp pode mandar o contato como LID)
no('É LID?', 'n8n-nodes-base.if', 2.2, [1100, 400], {
  conditions: condicoes([verdadeiro(`={{ ${P}.ehLid }}`)]),
  options: {},
});
waha('Telefone do LID', [1320, 320], 'GET', `={{ '${WAHA}/api/${SESSAO}/lids/' + encodeURIComponent(${P}.chatId) }}`, {
  options: { timeout: 15000 },
}, { alwaysOutputData: true, onError: 'continueRegularOutput' });
noCodigo('Chave da conversa', [1540, 400], codigo('chave-da-conversa.js', {}, ['comum.js']));
no('Qual ação?', 'n8n-nodes-base.switch', 3.2, [1760, 400], {
  rules: {
    values: ['mensagens', 'enviar'].map((c) => ({
      conditions: condicoes([igual('={{ $json.acao }}', c)]), renameOutput: true, outputKey: c,
    })),
  },
  options: { fallbackOutput: 'extra', renameFallbackOutput: 'retomar' },
});

// ---- mensagens: o historico, a pausa do robo e a lista de quem saiu dos avisos
no('Pausa da conversa', 'n8n-nodes-base.dataTable', 1.1, [1980, 200], {
  resource: 'row', operation: 'get', dataTableId: tabela(TABELA_PAUSA),
  matchType: 'allConditions',
  filters: { conditions: [{ keyName: 'chave', condition: 'eq', keyValue: `={{ ${C}.conversa }}` }] },
  returnAll: false, limit: 5, orderBy: true, orderByColumn: 'createdAt', orderByDirection: 'DESC',
}, { executeOnce: true, alwaysOutputData: true, onError: 'continueRegularOutput' });
no('Na lista de saída', 'n8n-nodes-base.dataTable', 1.1, [2200, 200], {
  resource: 'row', operation: 'get', dataTableId: tabela(TABELA_SAIDA),
  filters: { conditions: [{ keyName: 'telefone', keyValue: `={{ ${C}.telefone || 'sem-telefone' }}` }] },
  returnAll: false, limit: 1,
}, { executeOnce: true, alwaysOutputData: true, onError: 'continueRegularOutput' });
waha('Buscar mensagens', [2420, 200], 'GET', URL_MENSAGENS, {
  ...consulta([['limit', `={{ ${C}.limite }}`], ['offset', `={{ ${C}.pulo }}`], ['downloadMedia', 'false']]),
  options: { timeout: 20000 },
}, { executeOnce: true, alwaysOutputData: true, onError: 'continueErrorOutput' });
noCodigo('Montar mensagens', [2640, 140], codigo('montar-mensagens.js', {}, ['comum.js']));
responder('Responder mensagens', [2860, 140], 200, '$json');

// ---- enviar: so para quem ja tem historico; a pausa entra antes de a resposta sair
waha('Tem histórico?', [1980, 480], 'GET', URL_MENSAGENS, {
  ...consulta([['limit', '1'], ['downloadMedia', 'false']]),
  options: { timeout: 15000 },
}, { executeOnce: true, alwaysOutputData: true, onError: 'continueErrorOutput' });
no('Conversa existe?', 'n8n-nodes-base.if', 2.2, [2200, 420], {
  conditions: condicoes([verdadeiro('={{ Boolean($json.id) && Boolean($json.timestamp) }}')]),
  options: {},
});
responder('Sem conversa', [2420, 620], 409, "{ erro: 'sem_conversa' }");
no('Campos da pausa', 'n8n-nodes-base.set', 3.4, [2420, 420], {
  assignments: { assignments: [
    campo('chave', `={{ ${C}.conversa }}`),
    campo('ate', `={{ new Date(Date.now() + ${PAUSA_HUMANO_H} * 3600 * 1000).toISOString() }}`),
  ] },
  options: {},
}, { executeOnce: true });
no('Registrar pausa', 'n8n-nodes-base.dataTable', 1.1, [2640, 420], {
  resource: 'row', operation: 'insert', dataTableId: tabela(TABELA_PAUSA), columns: insercao(), options: {},
}, { alwaysOutputData: true, onError: 'continueRegularOutput' });
// Marca como lida antes de responder (o WAHA recomenda, contra bloqueio).
waha('Marcar como lida', [2860, 420], 'POST', `${WAHA}/api/sendSeen`, {
  ...corpoJson(`{ session: '${SESSAO}', chatId: ${C}.chatId }`),
  options: { timeout: 10000 },
}, { executeOnce: true, alwaysOutputData: true, onError: 'continueRegularOutput' });
waha('Enviar resposta', [3080, 420], 'POST', `${WAHA}/api/sendText`, {
  ...corpoJson(`{ session: '${SESSAO}', chatId: ${C}.chatId, text: ${C}.texto, linkPreview: false }`),
  options: { timeout: 30000 },
}, { executeOnce: true, onError: 'continueErrorOutput' });
// Se a pausa nao foi gravada, a resposta diz: o painel avisa que o robo pode responder junto.
responder('Responder enviado', [3300, 360], 200, `{ enviado: true, mensagemId: ${ID_WAHA}, pausadoAte: $('Registrar pausa').first().json.error ? '' : $('Campos da pausa').first().json.ate }`);

// ---- retomar: apaga a pausa e o robo volta a responder a conversa
no('Tirar a pausa', 'n8n-nodes-base.dataTable', 1.1, [1980, 760], {
  resource: 'row', operation: 'deleteRows', dataTableId: tabela(TABELA_PAUSA),
  matchType: 'allConditions',
  filters: { conditions: [{ keyName: 'chave', condition: 'eq', keyValue: `={{ ${C}.conversa }}` }] },
  options: {},
}, { executeOnce: true, alwaysOutputData: true, onError: 'continueErrorOutput' });
responder('Responder retomada', [2200, 700], 200, '{ ok: true }');
responder('Falha ao retomar', [2200, 860], 502, "{ erro: 'tabela' }");

// O detalhe e so o codigo e o comeco do erro, sem numero de telefone.
responder('Falha no WAHA', [3300, 760], 502, "{ erro: 'waha', detalhe: String(($json.error && ($json.error.message || JSON.stringify($json.error))) || 'sem detalhe').replace(/\\d{5,}/g, '#').slice(0, 160) }");

liga('Receber pedido', 'Hash do token');
liga('Hash do token', 'Ler pedido');
liga('Ler pedido', 'Pedido válido?');
liga('Pedido válido?', 'Lista ou conversa?', 0);
liga('Pedido válido?', 'Recusar pedido', 1);
liga('Lista ou conversa?', 'Buscar conversas', 0);
liga('Lista ou conversa?', 'É LID?', 1);
liga('Buscar conversas', 'Montar conversas', 0);
liga('Buscar conversas', 'Falha no WAHA', 1);
liga('Montar conversas', 'Responder conversas');
liga('É LID?', 'Telefone do LID', 0);
liga('É LID?', 'Chave da conversa', 1);
liga('Telefone do LID', 'Chave da conversa');
liga('Chave da conversa', 'Qual ação?');
liga('Qual ação?', 'Pausa da conversa', 0);
liga('Qual ação?', 'Tem histórico?', 1);
liga('Qual ação?', 'Tirar a pausa', 2);
liga('Pausa da conversa', 'Na lista de saída');
liga('Na lista de saída', 'Buscar mensagens');
liga('Buscar mensagens', 'Montar mensagens', 0);
liga('Buscar mensagens', 'Falha no WAHA', 1);
liga('Montar mensagens', 'Responder mensagens');
liga('Tem histórico?', 'Conversa existe?', 0);
liga('Tem histórico?', 'Falha no WAHA', 1);
liga('Conversa existe?', 'Campos da pausa', 0);
liga('Conversa existe?', 'Sem conversa', 1);
liga('Campos da pausa', 'Registrar pausa');
liga('Registrar pausa', 'Marcar como lida');
liga('Marcar como lida', 'Enviar resposta');
liga('Enviar resposta', 'Responder enviado', 0);
liga('Enviar resposta', 'Falha no WAHA', 1);
liga('Tirar a pausa', 'Responder retomada', 0);
liga('Tirar a pausa', 'Falha ao retomar', 1);

const connections = {};
for (const { de, para, saida } of ligacoes) {
  connections[de] ??= { main: [] };
  while (connections[de].main.length <= saida) connections[de].main.push([]);
  connections[de].main[saida].push({ node: para, type: 'main', index: 0 });
}
const fluxo = {
  id: 'CinWhatsConversa',
  name: 'CIN — conversas do WhatsApp no painel da recepção',
  active: false,
  nodes: nos,
  connections,
  // Nada de guardar execucao, nem a que falha: o conteudo seria conversa de cidadao.
  settings: { executionOrder: 'v1', timezone: 'America/Sao_Paulo', saveDataSuccessExecution: 'none', saveDataErrorExecution: 'none', saveManualExecutions: false },
  pinData: {},
  tags: [],
};
validarFluxo(fluxo);
writeFileSync(join(aqui, 'cin-whatsapp-conversas.json'), `${JSON.stringify(fluxo, null, 2)}\n`);
console.log(`cin-whatsapp-conversas.json: ${nos.length} nós, ${ligacoes.length} ligações`);
