// Testa, sem n8n, o fluxo das conversas do painel (cin-whatsapp-conversas.json): o que o
// pedido precisa ter, o que vira lista e mensagem para o painel, a chave da pausa do robo e
// a ordem dos passos ao responder. Os dados sao inventados, no formato que o WAHA da CIN
// (GOWS) devolve, conferido em 29/12/2026.
//
// Uso: node whatsapp/n8n/testar-conversas.mjs
import assert from 'node:assert/strict';
import { abrirFluxo, caso, fim, relogio } from './rodar-no.mjs';

const { fluxo, no, rodar, condicao, destinos } = abrirFluxo('cin-whatsapp-conversas.json');
const entrada = abrirFluxo('cin-whatsapp-entrada.json');
const HASH = /const HASH_TOKEN = "([0-9a-f]{64})"/.exec(no('Ler pedido').parameters.jsCode)[1];
const AGORA = '2026-12-29T18:00:00Z'; // terca, 15h em Sao Paulo
const seg = (iso) => Math.floor(new Date(iso).getTime() / 1000);
const pedir = async (corpo, tokenHash = HASH) => (await rodar('Ler pedido', { input: [{ headers: {}, body: corpo, tokenHash }] }))[0];
const texto = (corpo, mais = {}) => ({
  id: 'false_553599990000@c.us_3EB0' + Math.random().toString(16).slice(2, 10).toUpperCase(),
  timestamp: seg('2026-12-29T17:00:00Z'), from: '111111111111111@lid', fromMe: false, source: 'app', body: corpo,
  hasMedia: false, media: null, ack: 3, ackName: 'READ', replyTo: null,
  _data: { Info: {}, Message: { conversation: corpo } }, ...mais,
});
const midia = (chave, legenda = '', mais = {}) => texto(legenda, { hasMedia: true, _data: { Info: {}, Message: { [chave]: {} } }, ...mais });
const doSistema = (corpo, mais = {}) => texto(corpo, { fromMe: true, source: 'api', _data: { Info: {}, Message: { extendedTextMessage: { text: corpo } } }, ...mais });

await caso('Sem o token certo, o pedido é recusado com 401 e não chega ao WhatsApp', async () => {
  const r = await pedir({ acao: 'conversas' }, 'a'.repeat(64));
  assert.equal(r.valido, false); assert.equal(r.motivo, 'nao_autorizado'); assert.equal(r.codigo, 401);
  assert.equal(condicao('Pedido válido?', { json: r }), false);
  assert.deepEqual(destinos('Pedido válido?', 1), ['Recusar pedido']);
  assert.equal(no('Recusar pedido').parameters.options.responseCode, '={{ $json.codigo }}');
  const vazio = await pedir({ acao: 'conversas' }, '');
  assert.equal(vazio.valido, false);
});
await caso('O fluxo guarda só o resumo do token, e é o mesmo do fluxo de envio', async () => {
  const envio = JSON.stringify(abrirFluxo('cin-whatsapp-enviar.json').fluxo);
  assert.ok(envio.includes(HASH), 'o painel e a fila de avisos usam o mesmo segredo do Firebase');
  assert.equal(no('Hash do token').parameters.value, "={{ String($json.headers['x-cin-token'] || '') }}");
});
await caso('Pedido: só as quatro ações, só conversa com pessoa, texto de 1 a 1500 letras', async () => {
  assert.equal((await pedir({ acao: 'apagar' })).motivo, 'acao_invalida');
  assert.equal((await pedir({})).motivo, 'acao_invalida');
  for (const chatId of ['', '120363000000000000@g.us', 'status@broadcast', '120363000000000000@newsletter', '5535999990000', "5535999990000@c.us' OR 1=1", '../../sessions@c.us', '5535999990000@c.us/messages']) {
    for (const acao of ['mensagens', 'enviar', 'retomar']) {
      const r = await pedir({ acao, chatId, texto: 'oi' });
      assert.equal(r.motivo, 'conversa_invalida', acao + ' ' + chatId);
      assert.equal(r.codigo, 400);
    }
  }
  assert.equal((await pedir({ acao: 'enviar', chatId: '5535999990000@c.us', texto: '   ' })).motivo, 'texto_invalido');
  assert.equal((await pedir({ acao: 'enviar', chatId: '5535999990000@c.us', texto: 'a'.repeat(1501) })).motivo, 'texto_invalido');
  assert.equal((await pedir({ acao: 'enviar', chatId: '5535999990000@c.us', texto: { toString: () => 'oi' } })).motivo, 'texto_invalido');
  const bom = await pedir({ acao: 'enviar', chatId: '5535999990000@c.us', texto: '  Bom dia!\r\nPode vir às 15h.  ' });
  assert.equal(bom.valido, true); assert.equal(bom.texto, 'Bom dia!\nPode vir às 15h.'); assert.equal(bom.grupo, 'conversa'); assert.equal(bom.ehLid, false);
  const lid = await pedir({ acao: 'mensagens', chatId: '111111111111111@lid' });
  assert.equal(lid.valido, true); assert.equal(lid.ehLid, true); assert.equal(lid.texto, '');
});
await caso('Pedido: a lista não leva conversa nem texto, e os limites ficam dentro do teto', async () => {
  const r = await pedir({ acao: 'conversas', chatId: '5535999990000@c.us', texto: 'x', limite: 9999, pulo: -3 });
  assert.equal(r.valido, true); assert.equal(r.grupo, 'lista'); assert.equal(r.chatId, ''); assert.equal(r.texto, '');
  assert.equal(r.limite, 50); assert.equal(r.pulo, 0);
  const padrao = await pedir({ acao: 'conversas' });
  assert.equal(padrao.limite, 30); assert.equal(padrao.pulo, 0);
  const conversa = await pedir({ acao: 'mensagens', chatId: '5535999990000@c.us', limite: 'abc', pulo: '100' });
  assert.equal(conversa.limite, 50); assert.equal(conversa.pulo, 100);
  assert.equal((await pedir({ acao: 'mensagens', chatId: '5535999990000@c.us', limite: 500 })).limite, 100);
  assert.equal(condicao('Lista ou conversa?', { json: r }), 'lista');
  assert.deepEqual(destinos('Lista ou conversa?', 0), ['Buscar conversas']);
  assert.deepEqual(destinos('Lista ou conversa?', 1), ['É LID?']);
});

await caso('Lista: só pessoas, com nome, telefone e uma linha da última mensagem', async () => {
  const pedido = await pedir({ acao: 'conversas', limite: 5 });
  const [r] = await rodar('Montar conversas', { nos: { 'Ler pedido': [pedido] }, input: [
    { id: '553599990000@c.us', name: ' Maria  de Exemplo ', picture: 'https://pps.whatsapp.net/v/t61/foto.jpg', lastMessage: doSistema('*Horário marcado!*\nQuinta, 07/01, às 15h, na _Câmara_.'), _chat: {} },
    { id: '5535988887777@c.us', name: null, picture: null, lastMessage: midia('imageMessage', 'minha certidão'), _chat: {} },
    { id: '120363000000000000@g.us', name: 'Grupo da família', lastMessage: texto('oi') },
    { id: 'status@broadcast', name: '', lastMessage: texto('status') },
    { id: '111111111111111@lid', name: 'João', lastMessage: texto('Vou sim', { fromMe: true, source: 'app' }) },
  ] });
  assert.equal(r.conversas.length, 3, 'grupo e status ficam de fora');
  const [maria, semNome, joao] = r.conversas;
  assert.deepEqual(maria, { id: '553599990000@c.us', nome: 'Maria de Exemplo', telefone: '5535999990000', quando: seg('2026-12-29T17:00:00Z') * 1000, ultima: { texto: 'Horário marcado! Quinta, 07/01, às 15h, na Câmara.', origem: 'sistema' } });
  assert.equal(semNome.nome, ''); assert.equal(semNome.telefone, '5535988887777'); assert.deepEqual(semNome.ultima, { texto: '[foto] minha certidão', origem: 'pessoa' });
  assert.equal(joao.telefone, '', 'o LID só vira telefone ao abrir a conversa'); assert.equal(joao.ultima.origem, 'celular');
  assert.equal(r.temMais, true, 'veio o limite inteiro: pode haver mais');
  assert.ok(!JSON.stringify(r).includes('pps.whatsapp.net'), 'a foto do perfil não vai para o painel');
});
await caso('Lista vazia e lista curta: sem "tem mais"', async () => {
  const pedido = await pedir({ acao: 'conversas' });
  const [vazia] = await rodar('Montar conversas', { nos: { 'Ler pedido': [pedido] }, input: [{}] });
  assert.deepEqual(vazia, { conversas: [], temMais: false });
  const [curta] = await rodar('Montar conversas', { nos: { 'Ler pedido': [pedido] }, input: [{ id: '553599990000@c.us', name: 'Ana', lastMessage: null, _chat: { conversationTimestamp: seg(AGORA) } }] });
  assert.equal(curta.temMais, false); assert.equal(curta.conversas[0].ultima.texto, ''); assert.equal(curta.conversas[0].quando, seg(AGORA) * 1000);
  const [semData] = await rodar('Montar conversas', { nos: { 'Ler pedido': [pedido] }, input: [{ id: '553599990000@c.us', name: 'Ana' }] });
  assert.equal(semData.conversas[0].ultima, null); assert.equal(semData.conversas[0].quando, 0);
});

await caso('Chave da conversa: a mesma que o fluxo de entrada grava na pausa', async () => {
  const casos = [
    ['553599990000@c.us', {}, '5535999990000'],
    ['5535999990000@c.us', {}, '5535999990000'],
    ['553533614523@c.us', {}, 'chat_553533614523@c.us'],
    ['14155550123@c.us', {}, 'chat_14155550123@c.us'],
    ['111111111111111@lid', { lid: '111111111111111@lid', pn: '553599990000@c.us' }, '5535999990000'],
    ['222222222222222@lid', { lid: '222222222222222@lid', pn: null }, 'chat_222222222222222@lid'],
    ['333333333333333@lid', { error: { message: '404' } }, 'chat_333333333333333@lid'],
  ];
  for (const [chatId, lid, esperada] of casos) {
    const pedido = await pedir({ acao: 'mensagens', chatId });
    const ehLid = chatId.endsWith('@lid');
    const [aqui] = await rodar('Chave da conversa', { nos: { 'Ler pedido': [pedido], ...(ehLid ? { 'Telefone do LID': [lid] } : {}) } });
    assert.equal(aqui.conversa, esperada, chatId);
    const [la] = await entrada.rodar('Telefone', { nos: { 'Ler mensagem': [{ chatId, ehLid }] }, input: [ehLid ? lid : {}] });
    assert.equal(aqui.conversa, la.conversa, 'igual ao fluxo de entrada: ' + chatId);
    assert.equal(aqui.telefone, la.telefone, 'telefone igual ao fluxo de entrada: ' + chatId);
  }
  assert.equal(no('Campos da pausa').parameters.assignments.assignments[0].value, "={{ $('Chave da conversa').first().json.conversa }}");
  assert.equal(no('Registrar pausa').parameters.dataTableId.value, entrada.no('Registrar pausa').parameters.dataTableId.value, 'a mesma tabela da pausa');
  assert.equal(no('Pausa da conversa').parameters.dataTableId.value, entrada.no('Pausa da conversa').parameters.dataTableId.value);
});

await caso('Mensagens: da mais antiga para a mais nova, com quem escreveu e o tipo', async () => {
  relogio(AGORA);
  const chave = { chatId: '553599990000@c.us', telefone: '5535999990000', conversa: '5535999990000', limite: 50, pulo: 0 };
  const recebidas = [
    doSistema('Para cancelar, responda *CANCELAR*.', { id: 'm5', timestamp: seg('2026-12-29T17:05:00Z'), ackName: 'DEVICE' }),
    texto('quero cancelar', { id: 'm4', timestamp: seg('2026-12-29T17:04:00Z') }),
    texto('Pode deixar, eu resolvo.', { id: 'm3', timestamp: seg('2026-12-29T17:03:00Z'), fromMe: true, source: 'app', ackName: 'READ' }),
    midia('audioMessage', '', { id: 'm2', timestamp: seg('2026-12-29T17:02:00Z') }),
    texto('', { id: 'reacao', timestamp: seg('2026-12-29T17:01:30Z'), _data: { Info: {}, Message: { reactionMessage: {} } } }),
    midia('documentMessage', 'comprovante.pdf', { id: 'm1', timestamp: seg('2026-12-29T17:01:00Z') }),
    texto('sem data', { id: 'm0', timestamp: 0 }),
  ];
  const [r] = await rodar('Montar mensagens', { nos: { 'Chave da conversa': [chave], 'Pausa da conversa': [{}], 'Na lista de saída': [{}] }, input: recebidas });
  assert.deepEqual(r.mensagens.map((m) => m.id), ['m1', 'm2', 'm3', 'm4', 'm5']);
  assert.deepEqual(r.mensagens.map((m) => m.origem), ['pessoa', 'pessoa', 'celular', 'pessoa', 'sistema']);
  assert.deepEqual(r.mensagens.map((m) => m.tipo), ['documento', 'áudio', 'texto', 'texto', 'texto']);
  assert.deepEqual(r.mensagens.map((m) => m.situacao), ['', '', 'read', '', 'device']);
  assert.equal(r.mensagens[0].texto, 'comprovante.pdf'); assert.equal(r.mensagens[1].texto, '');
  assert.equal(r.mensagens[4].quando, seg('2026-12-29T17:05:00Z') * 1000);
  assert.equal(r.telefone, '5535999990000'); assert.equal(r.pausadoAte, ''); assert.equal(r.saiu, false); assert.equal(r.temMais, false);
  const [vazia] = await rodar('Montar mensagens', { nos: { 'Chave da conversa': [chave], 'Pausa da conversa': [{}], 'Na lista de saída': [{}] }, input: [{}] });
  assert.deepEqual(vazia.mensagens, []);
  const [cheia] = await rodar('Montar mensagens', { nos: { 'Chave da conversa': [{ ...chave, limite: 2 }], 'Pausa da conversa': [{}], 'Na lista de saída': [{}] }, input: recebidas.slice(0, 2) });
  assert.equal(cheia.temMais, true);
});
await caso('Mensagens: tipos de mídia que o WhatsApp manda, sem baixar nada', async () => {
  relogio(AGORA);
  const chave = { chatId: '553599990000@c.us', telefone: '5535999990000', conversa: '5535999990000', limite: 50, pulo: 0 };
  const pares = [['imageMessage', 'foto'], ['videoMessage', 'vídeo'], ['audioMessage', 'áudio'], ['documentMessage', 'documento'], ['stickerMessage', 'figurinha'], ['locationMessage', 'localização'], ['contactMessage', 'contato'], ['pollCreationMessageV3', 'enquete']];
  const [r] = await rodar('Montar mensagens', { nos: { 'Chave da conversa': [chave], 'Pausa da conversa': [{}], 'Na lista de saída': [{}] },
    input: [...pares.map(([c], i) => midia(c, '', { id: 'x' + i, timestamp: seg(AGORA) - 100 + i, hasMedia: i % 2 === 0 })),
      texto('', { id: 'mime', timestamp: seg(AGORA) - 50, hasMedia: true, media: { mimetype: 'image/jpeg; codecs=x' }, _data: {} }),
      texto('', { id: 'desconhecida', timestamp: seg(AGORA) - 40, hasMedia: true, media: null, _data: {} })] });
  assert.deepEqual(r.mensagens.slice(0, pares.length).map((m) => m.tipo), pares.map(([, nome]) => nome));
  assert.equal(r.mensagens.find((m) => m.id === 'mime').tipo, 'foto');
  assert.equal(r.mensagens.find((m) => m.id === 'desconhecida').tipo, 'mídia');
  assert.equal(no('Buscar mensagens').parameters.queryParameters.parameters.find((p) => p.name === 'downloadMedia').value, 'false');
});
await caso('Mensagens: a pausa do robô e o pedido de SAIR aparecem; pausa vencida não', async () => {
  relogio(AGORA);
  const chave = { chatId: '553599990000@c.us', telefone: '5535999990000', conversa: '5535999990000', limite: 50, pulo: 0 };
  const com = async (pausas, saida) => (await rodar('Montar mensagens', { nos: { 'Chave da conversa': [chave], 'Pausa da conversa': pausas, 'Na lista de saída': saida }, input: [texto('oi')] }))[0];
  assert.equal((await com([{ chave: '5535999990000', ate: '2026-12-30T12:00:00.000Z' }], [{}])).pausadoAte, '2026-12-30T12:00:00.000Z');
  assert.equal((await com([{ ate: '2026-12-30 12:00:00' }], [{}])).pausadoAte, '2026-12-30T12:00:00.000Z', 'data sem o Z é UTC');
  assert.equal((await com([{ ate: '2026-12-29T17:59:00.000Z' }, { ate: '2026-12-28T10:00:00.000Z' }], [{}])).pausadoAte, '', 'pausa que já passou');
  assert.equal((await com([{ ate: '2026-12-29T10:00:00.000Z' }, { ate: '2026-12-30T09:00:00.000Z' }], [{}])).pausadoAte, '2026-12-30T09:00:00.000Z', 'vale a que ainda está de pé');
  assert.equal((await com([{ error: { message: 'tabela não existe' } }], [{ error: { message: 'x' } }])).pausadoAte, '');
  assert.equal((await com([{}], [{ telefone: '5535999990000', em: '2026-12-01' }])).saiu, true);
  const semTelefone = (await rodar('Montar mensagens', { nos: { 'Chave da conversa': [{ ...chave, telefone: '', conversa: 'chat_x' }], 'Pausa da conversa': [{}], 'Na lista de saída': [{ telefone: 'sem-telefone' }] }, input: [texto('oi')] }))[0];
  assert.equal(semTelefone.saiu, false);
});

await caso('Responder: só a quem já tem histórico, e a pausa entra antes de a mensagem sair', async () => {
  assert.equal(condicao('Conversa existe?', { json: {} }), false, 'número que nunca conversou');
  assert.equal(condicao('Conversa existe?', { json: { error: { message: '404' } } }), false);
  assert.equal(condicao('Conversa existe?', { json: texto('oi') }), true);
  assert.deepEqual(destinos('Conversa existe?', 1), ['Sem conversa']);
  assert.equal(no('Sem conversa').parameters.options.responseCode, 409);
  // De "Conversa existe?" ate "Enviar resposta", um caminho so, com a pausa no meio.
  const caminho = [];
  let atual = 'Conversa existe?';
  while (atual !== 'Enviar resposta') { const d = destinos(atual, 0); assert.equal(d.length, 1, 'um destino só depois de ' + atual); atual = d[0]; caminho.push(atual); }
  assert.deepEqual(caminho, ['Campos da pausa', 'Registrar pausa', 'Marcar como lida', 'Enviar resposta']);
  assert.match(no('Campos da pausa').parameters.assignments.assignments[1].value, /Date\.now\(\) \+ 24 \* 3600 \* 1000/);
  assert.equal(entrada.no('Campos da pausa').parameters.assignments.assignments[1].value, no('Campos da pausa').parameters.assignments.assignments[1].value, 'as mesmas 24 h de quando se escreve pelo celular');
  const corpo = no('Enviar resposta').parameters.jsonBody;
  assert.match(corpo, /chatId: \$\('Chave da conversa'\)\.first\(\)\.json\.chatId, text: \$\('Chave da conversa'\)\.first\(\)\.json\.texto, linkPreview: false/);
  assert.deepEqual(destinos('Enviar resposta', 1), ['Falha no WAHA']);
  // Sem a pausa gravada, a resposta diz, para o painel avisar.
  const expr = no('Responder enviado').parameters.responseBody.replace(/^=\{\{\s*JSON\.stringify\(/, '').replace(/\)\s*\}\}$/, '');
  const responder = (pausa) => new Function('$', '$json', `return (${expr});`)((n) => ({ first: () => ({ json: n === 'Registrar pausa' ? pausa : { chave: '5535999990000', ate: '2026-12-30T18:00:00.000Z' } }) }), { id: 'true_553599990000@c.us_3EB0AA' });
  assert.deepEqual(responder({ id: 7, chave: '5535999990000' }), { enviado: true, mensagemId: 'true_553599990000@c.us_3EB0AA', pausadoAte: '2026-12-30T18:00:00.000Z' });
  assert.equal(responder({ error: { message: 'falhou' } }).pausadoAte, '');
});
await caso('Devolver ao robô: apaga só a pausa daquela conversa', async () => {
  const p = no('Tirar a pausa').parameters;
  assert.equal(p.operation, 'deleteRows'); assert.equal(p.dataTableId.value, 'cin_cidinho_pausa');
  assert.deepEqual(p.filters.conditions, [{ keyName: 'chave', condition: 'eq', keyValue: "={{ $('Chave da conversa').first().json.conversa }}" }]);
  assert.deepEqual(destinos('Qual ação?', 2), ['Tirar a pausa']);
  assert.deepEqual(destinos('Tirar a pausa', 0), ['Responder retomada']);
});

await caso('Todo caminho termina numa resposta, e toda falha do WAHA vira 502 sem telefone', async () => {
  const respostas = new Set(fluxo.nodes.filter((x) => x.type === 'n8n-nodes-base.respondToWebhook').map((x) => x.name));
  const chega = (nome, vistos = new Set()) => {
    if (respostas.has(nome)) return true;
    if (vistos.has(nome)) return false;
    vistos.add(nome);
    const saidas = (fluxo.connections[nome] || { main: [] }).main;
    return saidas.length > 0 && saidas.every((s) => s.length > 0 && s.every((d) => chega(d.node, new Set(vistos))));
  };
  for (const x of fluxo.nodes) assert.ok(chega(x.name), 'sem resposta depois de ' + x.name);
  for (const nome of ['Buscar conversas', 'Buscar mensagens', 'Tem histórico?', 'Enviar resposta']) {
    assert.equal(no(nome).onError, 'continueErrorOutput', nome);
    assert.deepEqual(destinos(nome, 1), ['Falha no WAHA'], nome);
  }
  // Lista vazia tambem responde: sem isto o painel ficaria esperando ate o tempo acabar.
  for (const nome of ['Buscar conversas', 'Buscar mensagens', 'Tem histórico?', 'Pausa da conversa', 'Na lista de saída', 'Tirar a pausa']) assert.equal(no(nome).alwaysOutputData, true, nome);
  const expr = no('Falha no WAHA').parameters.responseBody.replace(/^=\{\{\s*JSON\.stringify\(/, '').replace(/\)\s*\}\}$/, '');
  const r = new Function('$json', `return (${expr});`)({ error: { message: '404 - chat 5535999990000@c.us not found' } });
  assert.deepEqual(r, { erro: 'waha', detalhe: '404 - chat #@c.us not found' });
});
await caso('O fluxo não guarda conversa, não fala com mais ninguém e não escreve fora da pausa', async () => {
  assert.equal(fluxo.settings.saveDataSuccessExecution, 'none');
  assert.equal(fluxo.settings.saveDataErrorExecution, 'none');
  assert.equal(fluxo.settings.saveManualExecutions, false);
  const urls = fluxo.nodes.filter((x) => x.type === 'n8n-nodes-base.httpRequest').map((x) => x.parameters.url);
  for (const u of urls) assert.match(u, /^(=\{\{ ')?http:\/\/camara-itanhandu_waha-cin:3000\/api\//, u);
  const escritas = fluxo.nodes.filter((x) => x.type === 'n8n-nodes-base.dataTable' && !['get'].includes(x.parameters.operation)).map((x) => `${x.parameters.operation} ${x.parameters.dataTableId.value}`);
  assert.deepEqual(escritas.sort(), ['deleteRows cin_cidinho_pausa', 'insert cin_cidinho_pausa']);
  const tudo = JSON.stringify(fluxo);
  for (const proibido of ['5535999901497', '3504-0397', '35040397', 'startTyping', 'sendImage', 'sendFile', '/sessions', 'chats/overview?']) assert.ok(!tudo.includes(proibido), proibido);
  assert.ok(!/X-Api-Key|x-api-key/.test(tudo), 'a chave do WAHA fica na credencial do n8n');
  assert.equal(new Set(fluxo.nodes.map((x) => x.id)).size, fluxo.nodes.length);
  assert.equal(no('Receber pedido').parameters.path, 'cin-whatsapp-conversas');
});

fim();
