// Testa, sem n8n, o codigo dos nos do fluxo de entrada (cin-whatsapp-entrada.json):
// leitura do evento do WAHA, tipo da mensagem, decisao do robo (trava contra outro
// robo, menu, opcoes, ver e cancelar o horario pelo celular, midia, emoji, pausa,
// contexto), resposta do agendamento e eventos. Roda o codigo gerado, com $ e $input falsos.
//
// Uso: node whatsapp/n8n/testar-entrada.mjs
import assert from 'node:assert/strict';
import { abrirFluxo, caso, fim, relogio } from './rodar-no.mjs';

const { fluxo, codigoDe, rodar, condicao, destinos } = abrirFluxo('cin-whatsapp-entrada.json');

// ---------- Ler mensagem
const segredo = /HASH_SEGREDO = "([0-9a-f]{64})"/.exec(codigoDe('Ler mensagem'))[1];
const evento = (corpo, hash = segredo) => rodar('Ler mensagem', { nos: { 'Hash do segredo': [{ segredoHash: hash, body: corpo }] } });

await caso('Ler mensagem: SAIR de alguém', async () => {
  const [r] = await evento({ event: 'message.any', session: 'cin', payload: { from: '553599990000@c.us', fromMe: false, body: 'Sair!' } });
  assert.equal(r.valido, true); assert.equal(r.comando, 'sair'); assert.equal(r.chatId, '553599990000@c.us');
});
await caso('Ler mensagem: digitada no celular do número pausa', async () => {
  const [r] = await evento({ event: 'message.any', session: 'cin', me: { id: '553584215361@c.us' }, payload: { from: '553599990000@c.us', fromMe: true, source: 'app', body: 'oi, tudo bem?' } });
  assert.equal(r.valido, true); assert.equal(r.comando, 'pausar'); assert.equal(r.chatId, '553599990000@c.us');
});
await caso('Ler mensagem: o chat vem em "to" quando "from" é o próprio número', async () => {
  const [r] = await evento({ event: 'message.any', session: 'cin', me: { id: '553584215361@c.us' }, payload: { from: '553584215361@c.us', to: '10000000000001@lid', fromMe: true, source: 'app', body: 'x' } });
  assert.equal(r.chatId, '10000000000001@lid'); assert.equal(r.ehLid, true); assert.equal(r.comando, 'pausar');
});
await caso('Ler mensagem: o que o próprio fluxo mandou (API) é ignorado', async () => {
  const [r] = await evento({ event: 'message.any', session: 'cin', payload: { from: '553599990000@c.us', fromMe: true, source: 'api', body: 'aviso' } });
  assert.equal(r.valido, false);
});
await caso('Ler mensagem: sem source (origem desconhecida) não pausa', async () => {
  const [r] = await evento({ event: 'message.any', session: 'cin', payload: { from: '553599990000@c.us', fromMe: true, body: 'x' } });
  assert.equal(r.valido, false);
});
await caso('Ler mensagem: evento da sessão e segredo errado', async () => {
  const [s] = await evento({ event: 'session.status', session: 'cin', payload: { status: 'FAILED' } });
  assert.equal(s.tipoEvento, 'numero'); assert.deepEqual(s.tipos, ['sessao_failed']); assert.equal(s.valido, true);
  const [e] = await evento({ event: 'message', session: 'cin', payload: { from: '553599990000@c.us', body: 'oi' } }, 'f'.repeat(64));
  assert.equal(e.valido, false);
});
await caso('Ler mensagem: grupo e status ficam de fora', async () => {
  const [g] = await evento({ event: 'message', session: 'cin', payload: { from: '1203630@g.us', body: 'oi' } });
  const [st] = await evento({ event: 'message', session: 'cin', payload: { from: 'status@broadcast', body: 'oi' } });
  assert.equal(g.valido, false); assert.equal(st.valido, false);
});

// Marca que a API do WAHA traz em conta de empresa (ent:wa) e em WhatsApp Business comum (smb:wa).
const conta = (issuer) => ({ Info: { VerifiedName: { Details: { issuer } } } });
await caso('Ler mensagem: empresa (ent:wa ou modelo) só vira evento; WhatsApp Business daqui é atendido', async () => {
  const de = (body, _data) => evento({ event: 'message', session: 'cin', payload: { from: '5511900000000@c.us', body, _data } });
  const [loja] = await de('Seu pedido saiu para entrega', conta('ent:wa'));
  assert.equal(loja.valido, true); assert.equal(loja.tipoEvento, 'numero'); assert.deepEqual(loja.tipos, ['empresa']);
  const [modelo] = await de('Oferta', { Message: { templateMessage: { x: 1 } } });
  assert.deepEqual(modelo.tipos, ['empresa']);
  const [local] = await de('Quero agendar o RG', conta('smb:wa'));
  assert.equal(local.tipoEvento, 'mensagem');
  const [pessoa] = await de('Quero agendar o RG', { Info: {} });
  assert.equal(pessoa.tipoEvento, 'mensagem');
});
await caso('Ler mensagem: aviso da operadora sobre a linha vira linha_em_risco; o resto, não', async () => {
  const de = async (body) => (await evento({ event: 'message', session: 'cin', payload: { from: '5511900000000@c.us', body, _data: conta('ent:wa') } }))[0].tipos;
  for (const t of ['*IMPORTANTE:* Esta linha poderá ser cancelada em até 7 dias.', 'Seu número será bloqueado por falta de recarga', 'Evite o cancelamento da sua linha: recarregue', 'O chip está suspenso']) {
    assert.deepEqual(await de(t), ['empresa', 'linha_em_risco'], t);
  }
  for (const t of ['Seu pedido foi cancelado', 'Seu cartão foi bloqueado', 'O número do pedido 123 foi cancelado', 'Nova linha de produtos. Seu cupom foi cancelado.']) {
    assert.deepEqual(await de(t), ['empresa'], t);
  }
});

// ---------- Pausa (IF "Sem pausa?": le as pausas da conversa e compara a data)
await caso('Pausa: segura com "ate" no futuro (ISO ou formato do banco); vencida ou vazia, não', async () => {
  const no = fluxo.nodes.find((x) => x.name === 'Sem pausa?');
  const expr = no.parameters.conditions.conditions[0].leftValue.replace(/^=\{\{\s*/, '').replace(/\s*\}\}$/, '');
  const semPausa = (linhas) => new Function('$', `return (${expr});`)(() => ({ all: () => linhas.map((json) => ({ json })) }));
  relogio('2026-11-22T15:20:00Z');
  assert.equal(semPausa([{ chave: 'x', ate: '2026-11-23 15:15:24.208' }]), false, 'formato do banco, UTC sem Z');
  assert.equal(semPausa([{ chave: 'x', ate: '2026-11-23T15:15:24.208Z' }]), false, 'ISO');
  assert.equal(semPausa([{ chave: 'x', ate: '2026-11-22 10:00:00.000' }]), true, 'vencida');
  assert.equal(semPausa([{}]), true, 'sem pausa');
  assert.equal(semPausa([{ error: { message: 'x' } }]), true, 'falha na leitura: responde');
});

// ---------- Telefone
await caso('Telefone: celular sem o nono dígito, LID e fixo (fixo vira chave do chat)', async () => {
  const [a] = await rodar('Telefone', { nos: { 'Ler mensagem': [{ chatId: '553599901497@c.us', ehLid: false }] }, input: [{}] });
  assert.equal(a.telefone, '5535999901497'); assert.equal(a.conversa, '5535999901497');
  const [b] = await rodar('Telefone', { nos: { 'Ler mensagem': [{ chatId: '123@lid', ehLid: true }] }, input: [{ lid: '123@lid', pn: '553599990000@c.us' }] });
  assert.equal(b.telefone, '5535999990000');
  const [c] = await rodar('Telefone', { nos: { 'Ler mensagem': [{ chatId: '553535040397@c.us', ehLid: false }] }, input: [{}] });
  assert.equal(c.telefone, ''); assert.equal(c.conversa, 'chat_553535040397@c.us');
});

// ---------- Tipo da mensagem
const tipo = (payload) => rodar('Tipo da mensagem', { nos: { 'Hash do segredo': [{ body: { payload } }] } });
await caso('Tipo: foto com legenda, figurinha, áudio, localização e mensagem citada', async () => {
  const [foto] = await tipo({ id: 'm1', hasMedia: true, media: { mimetype: 'image/jpeg' }, body: 'não consigo finalizar' });
  assert.equal(foto.tipo, 'texto'); assert.equal(foto.texto, '[foto] não consigo finalizar');
  const [fig] = await tipo({ id: 'm2', hasMedia: true, media: { mimetype: 'image/webp' } });
  assert.equal(fig.tipo, 'figurinha');
  const [aud] = await tipo({ id: 'm3', hasMedia: true, media: { mimetype: 'audio/ogg; codecs=opus', url: 'http://localhost:3000/api/files/x.oga' } });
  assert.equal(aud.tipo, 'audio'); assert.equal(aud.urlAudio, 'http://camara-itanhandu_waha-cin:3000/api/files/x.oga');
  const [loc] = await tipo({ id: 'm4', body: '' });
  assert.equal(loc.texto, '[mídia]');
  const [cit] = await tipo({ id: 'm5', body: 'cancelar', replyTo: { body: '✅ *Maria, seu RG está agendado: quinta, 27/11, às 14h30*\n📍 Câmara de Itanhandu' } });
  assert.match(cit.citado, /seu RG está agendado: quinta, 27\/11/);
});

// ---------- Preparar Cidinho
// Datas relativas ao relogio em uso (o real ou o fixo de relogio()), para o teste valer em qualquer dia.
const iso = (minAtras) => new Date(Date.now() - minAtras * 60000).toISOString();
let seq = 0;
const fala = (papel, texto, minAtras) => ({ id: ++seq, telefone: '5535999990000', papel, texto, quando: iso(minAtras), msgid: 'm' + seq });
const aviso = (texto, horasAtras) => ({ fromMe: true, source: 'api', body: texto, timestamp: Math.floor((Date.now() - horasAtras * 3600000) / 1000) });
// A confirmacao que o numero manda (functions/whatsapp-cin.js). Ate 28/12/2026 ela trazia o codigo.
const CONF = '✅ *Maria, seu RG está agendado: quinta, 27/11, às 14h30*\n📍 Câmara de Itanhandu\n\nLeve:';
const CONF_ANTIGA = (cod) => `✅ *Maria, seu RG está agendado: quinta, 27/11, às 14h30*\n📍 Câmara de Itanhandu\nCódigo: ${cod}\n\nLeve:`;
// O que o robo responde na consulta (resposta-do-agendamento.js): um horario, ou a lista.
const CONSULTA = 'O RG de *Maria* está marcado para *quinta, 27/11, às 14h30*, na Câmara.\nLeve a certidão (original, digital ou autenticada), o CPF e o comprovante de endereço.\nPara cancelar, responda *CANCELAR*.';
const LISTA = 'Neste celular há 2 horários marcados:\n*1.* Maria: *quinta, 27/11, às 14h30*\n*2.* João: *quinta, 27/11, às 14h50*\nPara cancelar um deles, responda *CANCELAR 1* ou *CANCELAR 2*.';
const consultou = (texto = CONSULTA, min = 5) => [fala('user', 'meu horário', min + 1), fala('assistant', texto, min)];
async function preparar(rajada, { historico = [], whats = [], citado = '' } = {}) {
  const falas = [...historico];
  rajada.forEach((t, i) => falas.push(fala('user', t, 0.5 - i * 0.1)));
  const ultimaUser = [...falas].reverse().find((f) => f.papel === 'user');
  const [r] = await rodar('Preparar Cidinho', { nos: {
    'Fala da pessoa': [{ msgid: ultimaUser.msgid }],
    'Conversa recente': falas,
    'Últimas do WhatsApp': whats.length ? whats : [{}],
    'Tipo da mensagem': [{ citado }],
  } });
  return r;
}
const BOTAO = 'Olá! Tenho uma dúvida sobre o RG.';

await caso('Preparar: botão do site abre o menu com apresentação, sem IA', async () => {
  const r = await preparar([BOTAO]);
  assert.equal(r.caminho, 'fixa'); assert.match(r.resposta, /^Oi! Sou o assistente virtual do RG da Câmara de Itanhandu\. 👋\nResponda com o número:/); assert.deepEqual(r.eventos, ['menu']);
  assert.match(r.resposta, /3️⃣ Ver ou cancelar meu horário/);
});
// Pedidos do responsavel em 28/12/2026: o robo sem nome e sem o codigo do comprovante.
await caso('Nada do que a pessoa lê chama o robô de Cidinho nem fala em código', async () => {
  // O nome ficou so nos nomes dos nos, das tabelas e do webhook (e, minusculo, na lista de
  // cumprimentos, porque ha quem ainda chame o robo assim).
  const nomesDosNos = fluxo.nodes.map((x) => x.name);
  for (const no of fluxo.nodes) {
    const codigo = String(no.parameters.jsCode || '').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    let texto = codigo + JSON.stringify({ ...no.parameters, jsCode: '' });
    for (const nome of nomesDosNos) texto = texto.split(nome).join('');
    assert.doesNotMatch(texto, /Cidinho/, no.name);
  }
  // As respostas prontas: as constantes do no (uma por linha, em JSON) nao citam codigo.
  // (As constantes vem no comeco do codigo, antes do primeiro comentario.)
  const cabecalho = codigoDe('Preparar Cidinho').split('\n//')[0];
  const constantes = [...cabecalho.matchAll(/^const ([A-Z_0-9]+) = (.*);$/gm)].map((m) => [m[1], JSON.stringify(JSON.parse(m[2]))]);
  assert.ok(constantes.length >= 10, 'constantes do no nao encontradas');
  // ("CIN-" so em maiuscula: o endereco do webhook e os nomes das tabelas comecam com "cin-" e "cin_".)
  const FALA_DE_CODIGO = /[cC][oó]digo|[pP]rotocolo|CIN-/;
  for (const [nome, valor] of constantes) assert.doesNotMatch(valor, FALA_DE_CODIGO, nome);
  assert.ok(!constantes.some(([nome]) => nome === 'TEXTO_QUAL_CODIGO'));
  for (const no of fluxo.nodes.filter((x) => !x.parameters.jsCode)) assert.doesNotMatch(JSON.stringify(no.parameters), FALA_DE_CODIGO, no.name);
});
await caso('Nenhuma resposta pronta promete vaga toda segunda nem manda ligar', async () => {
  assert.doesNotMatch(JSON.stringify(fluxo), /toda segunda|na segunda, às 8h|\blig(ue|ar) (para|pra)\b/i);
});
await caso('Nada sai para o responsável nem para a recepção a partir das conversas', async () => {
  const tudo = JSON.stringify(fluxo);
  for (const proibido of ['5535999901497', '3504-0397', '35040397', 'recepção', 'Avisei a equipe', 'responda *6*']) {
    assert.ok(!tudo.includes(proibido), proibido);
  }
});
await caso('Preparar: "6" responde o que fazer quando não consegue agendar, sem IA', async () => {
  const r = await preparar(['6']);
  assert.equal(r.caminho, 'fixa'); assert.match(r.resposta, /Agora não tem vaga[\s\S]*responda \*3\*[\s\S]*data de liberação[\s\S]*Vá até lá[\s\S]*Rua Nicolau Scarpa, 332[\s\S]*\(35\) 3361-4523/); assert.deepEqual(r.eventos, ['opcao_6']);
});
await caso('Preparar: pede atendente sem contar o problema: convite fixo; com problema ou de novo, IA', async () => {
  for (const t of ['Atendimento', 'Quero falar com uma pessoa', 'atendente por favor', 'Falar com atendente']) {
    const r = await preparar([t]);
    assert.equal(r.caminho, 'fixa', t); assert.match(r.resposta, /quem atende sou eu, o assistente virtual do RG, a qualquer hora/); assert.deepEqual(r.eventos, ['pediu_pessoa']);
  }
  const oi = await preparar(['atendente'], { historico: [fala('user', 'Bom dia', 5), fala('assistant', 'menu', 4)] });
  assert.equal(oi.caminho, 'fixa', 'cumprimento nao e problema');
  const com = await preparar(['atendente'], { historico: [fala('user', 'nao consigo agendar, diz cpf bloqueado', 5), fala('assistant', 'x', 4)] });
  assert.equal(com.caminho, 'ia'); assert.match(com.contexto, /quem resolve é você/); assert.deepEqual(com.eventos, ['pediu_pessoa', 'ia']);
  const convite = (await preparar(['atendente'])).resposta;
  const denovo = await preparar(['quero falar com atendente'], { historico: [fala('user', 'atendente', 5), fala('assistant', convite, 4)] });
  assert.equal(denovo.caminho, 'ia', 'o convite nao se repete');
});
await caso('Preparar: quem ainda manda o código antigo recebe a consulta pelo celular', async () => {
  for (const t of ['CIN-ab12cd34', 'quero cancelar cin ab12cd34', 'CIN \u2013 AB12CD34', 'meu código é CIN-AB12CD34', 'CIN-ABCDEFGH']) {
    const r = await preparar([t]);
    assert.equal(r.caminho, 'agendamento', t); assert.equal(r.acao, 'consultar', t);
    assert.deepEqual([r.quando, r.nome, 'protocolo' in r], ['', '', false], t);
    assert.deepEqual(r.eventos, ['pedido_consulta'], t);
  }
});
await caso('Preparar: palavra de 8 letras depois de "cin" não é código', async () => {
  for (const t of ['cin primeira via é de graça?', 'a cin gratuita demora?', 'cin infantil precisa de quê', 'a cin custa 100?', 'dia 13 14h', 'obrigada', '35988887', 'ab12cd34', 'cin - como faço?']) {
    assert.equal((await preparar([t])).caminho, 'ia', t);
  }
});
await caso('Preparar: CANCELAR depois da consulta cancela o horário mostrado; passada meia hora, consulta de novo', async () => {
  const r = await preparar(['cancelar'], { historico: consultou() });
  assert.equal(r.caminho, 'agendamento'); assert.equal(r.acao, 'cancelar');
  // O dia, a hora e o nome que a pessoa viu: e so esse horario que a function cancela.
  assert.deepEqual([r.quando, r.nome], ['quinta, 27/11, às 14h30', 'Maria']); assert.deepEqual(r.eventos, ['pedido_cancelar']);
  for (const t of [['Sim, pode cancelar'], ['Cancele', 'Cancelar'], ['sim por favor'], ['Quero cancelar o meu agendamento'], ['pode cancelar sim, obrigada'], ['CANCELAR.'], ['cancelar 1'], ['cancelar o da Maria']]) {
    const c = await preparar(t, { historico: consultou() });
    assert.equal(c.acao, 'cancelar', t.join(' + ')); assert.equal(c.quando, 'quinta, 27/11, às 14h30', t.join(' + '));
  }
  for (const t of ['não quero cancelar', 'ok obrigada', 'se eu cancelar perco a vaga?', 'cancelar o do meu filho', 'cancelar 2', 'cancelar o do João']) {
    const c = await preparar([t], { historico: consultou() });
    assert.notEqual(c.acao, 'cancelar', t);
  }
  // Consulta sem nome (cadastro antigo): vai so o dia e a hora.
  const semNome = await preparar(['cancelar'], { historico: consultou('Seu RG está marcado para *quinta, 27/11, às 14h30*, na Câmara.\nPara cancelar, responda *CANCELAR*.') });
  assert.deepEqual([semNome.acao, semNome.quando, semNome.nome], ['cancelar', 'quinta, 27/11, às 14h30', '']);
  const velho = await preparar(['cancelar'], { historico: consultou(CONSULTA, 40) });
  assert.deepEqual([velho.caminho, velho.acao, velho.quando], ['agendamento', 'consultar', ''], 'passou meia hora: mostra o horario de novo antes de cancelar');
});
await caso('Preparar: dois horários no mesmo celular: o número ou o nome diz qual cancelar', async () => {
  const com = (t) => preparar([t], { historico: consultou(LISTA) });
  for (const [t, quando, nome] of [
    ['CANCELAR 2', 'quinta, 27/11, às 14h50', 'João'], ['cancelar 1', 'quinta, 27/11, às 14h30', 'Maria'],
    ['cancela o primeiro', 'quinta, 27/11, às 14h30', 'Maria'], ['pode cancelar o do João', 'quinta, 27/11, às 14h50', 'João'],
    ['Cancelar o 2 do João', 'quinta, 27/11, às 14h50', 'João'], ['sim, o número 2', 'quinta, 27/11, às 14h50', 'João'],
  ]) {
    const r = await com(t);
    assert.deepEqual([r.caminho, r.acao, r.quando, r.nome], ['agendamento', 'cancelar', quando, nome], t);
  }
  // So o numero ou o nome: pergunta antes, e o CANCELAR seguinte vale para esse horario.
  for (const t of ['2', 'o segundo', 'João']) {
    const r = await com(t);
    assert.equal(r.caminho, 'fixa', t); assert.deepEqual(r.eventos, ['pedido_cancelar_qual'], t);
    assert.equal(r.resposta, 'Para cancelar o horário de *João*, *quinta, 27/11, às 14h50*, responda *CANCELAR*.', t);
    const depois = await preparar(['Cancelar'], { historico: [...consultou(LISTA, 8), fala('user', t, 3), fala('assistant', r.resposta, 2)] });
    assert.deepEqual([depois.acao, depois.quando, depois.nome], ['cancelar', 'quinta, 27/11, às 14h50', 'João'], t);
  }
  // Sem dizer qual, numero que nao existe, dois numeros ou numero e nome que discordam: nada e cancelado.
  for (const t of ['cancelar', 'sim', 'cancelar 3', 'cancelar 1 e 2', 'cancelar o 1 do João', 'cancelar os dois', 'cancelar o da minha filha']) {
    const r = await com(t);
    assert.notEqual(r.acao, 'cancelar', t);
  }
  assert.deepEqual([(await com('cancelar')).caminho, (await com('cancelar')).acao], ['agendamento', 'consultar'], 'a lista aparece de novo');
  // Dois com o mesmo primeiro nome: o nome nao escolhe; o numero, sim.
  const xara = LISTA.replace('*2.* João', '*2.* Maria');
  assert.notEqual((await preparar(['cancelar o da Maria'], { historico: consultou(xara) })).acao, 'cancelar');
  const dois = await preparar(['cancelar 2'], { historico: consultou(xara) });
  assert.deepEqual([dois.acao, dois.quando, dois.nome], ['cancelar', 'quinta, 27/11, às 14h50', 'Maria']);
});
await caso('Preparar: quer cancelar, não vai poder ir ou opção 3: procura o horário pelo celular', async () => {
  for (const t of ['Não vou poder ir amanhã', 'quero cancelar', 'como faço para desmarcar?', '3', '3.', 'CIN-AB12 quero cancelar',
    'n vou poder ir amanha, aconteceu um imprevisto', 'nao vou conseguir ir', 'Não posso ir na quinta.', 'ñ vou poder comparecer', 'não dá pra ir', 'não vou mais ir']) {
    const r = await preparar([t]);
    assert.deepEqual([r.caminho, r.acao, r.quando, r.nome], ['agendamento', 'consultar', '', ''], t);
    assert.deepEqual(r.eventos, ['pedido_consulta'], t);
  }
  // Nao depende de haver confirmacao recente no WhatsApp: a function procura pelo celular.
  assert.equal((await preparar(['quero cancelar'], { whats: [aviso(CONF, 24 * 9)] })).acao, 'consultar');
});
await caso('Preparar: pedido direto de ver o horário consulta', async () => {
  for (const t of ['meu horário', 'Qual é o meu horário?', 'quero ver meu agendamento', 'consultar', 'Quero consultar', 'Consultar agendamento', 'consultar meu agendamento por favor', 'que dia é o meu agendamento', 'que horas é o meu horário?', 'estou agendado?', 'Gostaria de saber a minha hora marcada']) {
    const r = await preparar([t]);
    assert.deepEqual([r.caminho, r.acao], ['agendamento', 'consultar'], t);
  }
});
await caso('Preparar: frase que só cita o RG ou o horário consulta se a confirmação é recente; senão, IA', async () => {
  const frases = ['quando é mesmo o meu rg?', 'esqueci que dia ficou o meu', 'bom dia, queria saber se ainda está valendo meu agendamento de quinta'];
  for (const t of frases) {
    assert.equal((await preparar([t])).caminho, 'ia', 'sem confirmacao: ' + t);
    assert.equal((await preparar([t], { whats: [aviso(CONF, 24 * 9)] })).caminho, 'ia', 'confirmacao de mais de 8 dias: ' + t);
    const r = await preparar([t], { whats: [aviso(CONF, 20)] });
    assert.deepEqual([r.caminho, r.acao], ['agendamento', 'consultar'], 'com confirmacao: ' + t);
    // Respondendo a propria confirmacao (mensagem citada).
    assert.equal((await preparar([t], { citado: CONF })).caminho, 'agendamento', 'citando a confirmacao: ' + t);
  }
  // Confirmacao antiga, ainda com o codigo, tambem vale.
  assert.equal((await preparar([frases[0]], { whats: [aviso(CONF_ANTIGA('CIN-ZX98YU76'), 20)] })).caminho, 'agendamento');
  // O lembrete e o aviso de RG pronto nao dizem que ha horario a consultar.
  assert.equal((await preparar([frases[0]], { whats: [aviso('Maria, seu RG chegou. Pode buscar na Câmara.', 3)] })).caminho, 'ia');
  // Duvida que cita "meu RG" sem confirmacao recente nao e consulta.
  for (const t of ['perdi meu RG, o que faço?', 'quando chega meu rg?', 'quero consultar se tem vaga', 'meu rg venceu, preciso renovar', 'como consulto a entrega da identidade?']) {
    assert.equal((await preparar([t])).caminho, 'ia', t);
  }
});
await caso('Preparar: só foto, áudio ruim e emoji', async () => {
  assert.match((await preparar(['[foto]'])).resposta, /Escreva o que aparece na tela/);
  assert.match((await preparar(['[áudio não entendido]'])).resposta, /entender o seu áudio/);
  const e = await preparar(['❤️']);
  assert.equal(e.caminho, 'silencio'); assert.deepEqual(e.eventos, ['silencio']);
});
await caso('Preparar: na abertura de segunda, foto ou erro no site só registra o evento', async () => {
  relogio('2026-11-23T11:30:00Z'); // segunda, 8h30 em Sao Paulo
  const r = await preparar(['[foto] não consigo finalizar o agendamento']);
  assert.deepEqual(r.eventos, ['problema_site', 'ia']); assert.equal(r.caminho, 'ia');
  assert.deepEqual((await preparar(['não consigo agendar'])).eventos, ['ia'], 'pode ser so falta de vaga');
  relogio('2026-11-24T11:30:00Z'); // terca
  assert.deepEqual((await preparar(['[foto] não consigo finalizar o agendamento'])).eventos, ['ia']);
});
await caso('Preparar: IA recebe o último aviso sem nome nem código, e a mensagem citada', async () => {
  const lembrete = '⏰ *Francisca, seu atendimento do RG é hoje, às 16h10*\n📍 Câmara de Itanhandu.';
  const r = await preparar(['Foi ótimo atendimento'], { whats: [aviso(CONF_ANTIGA('CIN-ZX98YU76'), 30), aviso(lembrete, 2)], citado: 'Francisca, como foi o seu atendimento do RG? Conte no Google' });
  assert.equal(r.caminho, 'ia');
  assert.match(r.contexto, /Último aviso .*seu atendimento do RG é hoje, às 16h10/);
  assert.doesNotMatch(r.contexto, /Francisca/); assert.doesNotMatch(r.contexto, /ZX98YU76/);
  assert.match(r.contexto, /respondendo a esta mensagem: «como foi o seu atendimento/);
});
await caso('Preparar: só a última mensagem da rajada responde', async () => {
  const falas = [fala('user', 'oi', 1), fala('user', 'tudo bem?', 0.1)];
  const [r] = await rodar('Preparar Cidinho', { nos: { 'Fala da pessoa': [{ msgid: falas[0].msgid }], 'Conversa recente': falas, 'Últimas do WhatsApp': [{}], 'Tipo da mensagem': [{}] } });
  assert.equal(r.minhaVez, false);
});

// ---------- Trava contra outro robo
await caso('Trava: conta de empresa que só a API do WhatsApp mostrou fica em silêncio', async () => {
  const daOperadora = { fromMe: false, body: 'Escolha uma opção', timestamp: Math.floor(Date.now() / 1000), _data: conta('ent:wa') };
  const r = await preparar(['Não entendi. Escolha uma opção'], { whats: [daOperadora] });
  assert.equal(r.caminho, 'silencio'); assert.deepEqual(r.eventos, ['empresa']);
  const linha = await preparar(['Esta linha poderá ser cancelada em até 7 dias.'], { whats: [daOperadora] });
  assert.deepEqual(linha.eventos, ['empresa', 'linha_em_risco']);
  const local = await preparar(['Quero agendar o RG'], { whats: [{ ...daOperadora, _data: conta('smb:wa') }] });
  assert.equal(local.caminho, 'ia');
});
await caso('Trava: o mesmo texto já respondido 3 vezes na última hora não recebe a 4ª resposta', async () => {
  const vezes = (n, min) => Array.from({ length: n }, (_, i) => [fala('user', 'Escolha uma opção', min - i * 2), fala('assistant', 'r', min - i * 2 - 1)]).flat();
  assert.equal((await preparar(['Escolha uma opção'], { historico: vezes(3, 20) })).caminho, 'silencio');
  assert.equal((await preparar(['Escolha uma opção'], { historico: vezes(2, 20) })).caminho, 'ia');
  assert.equal((await preparar(['Outra coisa'], { historico: vezes(3, 20) })).caminho, 'ia', 'texto novo volta a responder');
  assert.equal((await preparar(['Escolha uma opção'], { historico: vezes(3, 200) })).caminho, 'ia', 'so conta a ultima hora');
  assert.equal((await preparar(['oi', 'oi', 'oi', 'oi'])).caminho, 'fixa', 'rajada de gente ansiosa e respondida');
});
await caso('Trava: teto avisa uma vez e põe a conversa em pausa', async () => {
  const historico = [];
  for (let i = 0; i < 30; i++) { historico.push(fala('user', 'p' + i, 300 - i * 2)); historico.push(fala('assistant', 'r' + i, 299 - i * 2)); }
  const r = await preparar(['mais uma'], { historico });
  assert.match(r.resposta, /Volto a responder aqui amanhã/); assert.equal(r.pausar, true); assert.deepEqual(r.eventos, ['teto']);
  assert.equal((await preparar(['mais uma'], { historico: historico.slice(2) })).pausar, undefined, '29 respostas: ainda responde');
  assert.equal(condicao('Passou do teto?', { nos: { 'Preparar Cidinho': [r] } }), true);
  assert.deepEqual(destinos('Passou do teto?'), ['Campos da pausa do teto']);
  assert.ok(fluxo.nodes.find((x) => x.name === 'Conversa recente').parameters.limit >= 2 * 30 + 40, 'a leitura cabe o teto inteiro');
});
await caso('Trava: [SILENCIO] da IA não é enviado; resposta normal é', async () => {
  const diz = (resposta) => condicao('Tem o que dizer?', { nos: { 'Resposta da IA': [{ resposta }] } });
  assert.equal(diz('[SILENCIO]'), false); assert.equal(diz('[SILÊNCIO]'), false); assert.equal(diz('Sim, só pelo site.'), true);
  assert.deepEqual(destinos('Tem o que dizer?', 0), ['Resposta final']); assert.deepEqual(destinos('Tem o que dizer?', 1), ['Eventos']);
  assert.deepEqual(destinos('Caminho', 3), ['Eventos'], 'silencio so registra');
});

// ---------- Resposta do agendamento
const respostaAg = (acao, resposta, alvo = {}) => rodar('Resposta do agendamento', { nos: { 'Preparar Cidinho': [{ acao, quando: '', nome: '', ...alvo }] }, input: [resposta] });
const SITE_CONSULTAR = 'pelo site, com o CPF, a data de nascimento e o celular informado ao marcar: https://cin.itanhandu.cam.mg.gov.br/cin/consultar-ou-cancelar/';
await caso('Resposta do agendamento: consulta, cancelamento, não achado e falha', async () => {
  const [c] = await respostaAg('consultar', { ok: true, situacao: 'agendado', quando: 'quinta, 27/11, às 14h30', primeiroNome: 'Maria', podeCancelar: true, quantos: 1 });
  assert.equal(c.resposta, CONSULTA); assert.equal(c.evento, 'consulta');
  const [s] = await respostaAg('consultar', { ok: true, situacao: 'agendado', quando: 'quinta, 27/11, às 14h30', primeiroNome: '', podeCancelar: true, quantos: 1 });
  assert.match(s.resposta, /^Seu RG está marcado para \*quinta, 27\/11, às 14h30\*, na Câmara\./); assert.match(s.resposta, /responda \*CANCELAR\*\.$/);
  const alvo = { quando: 'quinta, 27/11, às 14h30', nome: 'Maria' };
  const [x] = await respostaAg('cancelar', { ok: true, cancelado: true, situacao: 'cancelado', quando: 'quinta, 27/11, às 14h30', primeiroNome: 'Maria' }, alvo);
  assert.equal(x.resposta, 'Pronto! ✅ O horário de Maria, *quinta, 27/11, às 14h30*, foi *cancelado*.\nA data das próximas vagas está no site: https://cin.itanhandu.cam.mg.gov.br'); assert.equal(x.evento, 'cancelamento');
  const [d] = await respostaAg('cancelar', { ok: true, cancelado: true, situacao: 'cancelado', quando: 'quinta, 27/11, às 14h30', primeiroNome: '', proximasVagas: 'segunda, 04/01, às 8h' }, alvo);
  assert.equal(d.resposta, 'Pronto! ✅ Seu horário de *quinta, 27/11, às 14h30* foi *cancelado*.\nNovas vagas: segunda, 04/01, às 8h. https://cin.itanhandu.cam.mg.gov.br');
  const [j] = await respostaAg('consultar', { ok: true, situacao: 'cancelado', quando: 'quinta, 27/11, às 14h30', proximasVagas: 'segunda, 04/01, às 8h' });
  assert.match(j.resposta, /^Esse agendamento \(quinta, 27\/11, às 14h30\) está \*cancelado\*\.\nNovas vagas: segunda, 04\/01/); assert.equal(j.evento, 'consulta');
  const [n] = await respostaAg('consultar', { ok: false, motivo: 'nao_encontrado' });
  assert.equal(n.resposta, 'Não achei horário marcado com este número de WhatsApp.\nSe você marcou com outro celular, veja ou cancele ' + SITE_CONSULTAR); assert.equal(n.evento, 'agendamento_nao_encontrado');
  const [f] = await respostaAg('consultar', { error: { message: 'timeout' } });
  assert.equal(f.evento, 'falha_agendamento'); assert.equal(f.resposta, 'Não consegui consultar agora. 🙏 Tente de novo daqui a alguns minutos ou veja ' + SITE_CONSULTAR);
  const [p] = await respostaAg('cancelar', { ok: false, motivo: 'nao_pode_cancelar', situacao: 'passou', quando: 'quinta, 27/11, às 14h30' }, alvo);
  assert.match(p.resposta, /^O horário desse agendamento \(quinta, 27\/11, às 14h30\) já passou/); assert.equal(p.evento, 'cancelamento_recusado');
  const [t] = await respostaAg('consultar', { ok: true, situacao: 'faltou', quando: 'terça, 01/12, às 15h' });
  assert.match(t.resposta, /2 meses[\s\S]*Secretaria de Desenvolvimento Econômico[\s\S]*Vá até lá[\s\S]*Rua Nicolau Scarpa, 332[\s\S]*\(35\) 3361-4523/);
  assert.doesNotMatch(t.resposta, /UAI|\blig(ue|ar)\b/i);
  for (const r of [c, s, x, d, j, n, f, p, t]) assert.doesNotMatch(r.resposta, /c[oó]digo|CIN-|undefined|null/i);
});
await caso('Resposta do agendamento: dois horários no celular viram lista numerada, na consulta e no cancelamento sem alvo', async () => {
  const lista = [
    { situacao: 'agendado', quando: 'quinta, 27/11, às 14h30', primeiroNome: 'Maria', podeCancelar: true },
    { situacao: 'agendado', quando: 'quinta, 27/11, às 14h50', primeiroNome: 'João', podeCancelar: true },
  ];
  const [c] = await respostaAg('consultar', { ok: true, ...lista[0], quantos: 2, lista });
  assert.equal(c.resposta, LISTA); assert.equal(c.evento, 'consulta');
  const [v] = await respostaAg('cancelar', { ok: false, motivo: 'varios', quantos: 2, lista });
  assert.equal(v.resposta, LISTA); assert.equal(v.evento, 'agendamento_varios');
  const [tres] = await respostaAg('consultar', { ok: true, ...lista[0], quantos: 3, lista: [...lista, { ...lista[1], primeiroNome: '', quando: 'sexta, 28/11, às 9h' }] });
  assert.match(tres.resposta, /^Neste celular há 3 horários marcados:\n[\s\S]*\n\*3\.\* \*sexta, 28\/11, às 9h\*\nPara cancelar um deles, responda \*CANCELAR\* e o número \(por exemplo, \*CANCELAR 1\*\)\.$/);
});
await caso('A resposta da consulta e o CANCELAR seguinte se entendem (um horário, a lista e o item sem nome)', async () => {
  // O que a function devolve vira texto; o texto, guardado na conversa, vira o alvo do cancelamento.
  const [um] = await respostaAg('consultar', { ok: true, situacao: 'agendado', quando: 'terça, 05/01, às 9h', primeiroNome: 'José', quantos: 1 });
  const r = await preparar(['cancelar'], { historico: consultou(um.resposta) });
  assert.deepEqual([r.acao, r.quando, r.nome], ['cancelar', 'terça, 05/01, às 9h', 'José']);
  const lista = [{ quando: 'terça, 05/01, às 9h', primeiroNome: 'José' }, { quando: 'quarta, 06/01, às 15h40', primeiroNome: '' }];
  const [varios] = await respostaAg('consultar', { ok: true, situacao: 'agendado', ...lista[0], quantos: 2, lista });
  const dois = await preparar(['cancelar 2'], { historico: consultou(varios.resposta) });
  assert.deepEqual([dois.acao, dois.quando, dois.nome], ['cancelar', 'quarta, 06/01, às 15h40', '']);
  const so = await preparar(['2'], { historico: consultou(varios.resposta) });
  assert.equal(so.resposta, 'Para cancelar o horário de *quarta, 06/01, às 15h40*, responda *CANCELAR*.');
  const depois = await preparar(['sim'], { historico: [...consultou(varios.resposta, 8), fala('user', '2', 3), fala('assistant', so.resposta, 2)] });
  assert.deepEqual([depois.acao, depois.quando, depois.nome], ['cancelar', 'quarta, 06/01, às 15h40', '']);
});
await caso('O pedido à function leva o celular e o horário apontado, sem código', async () => {
  const no = fluxo.nodes.find((x) => x.name === 'Agendamento pelo celular');
  assert.ok(no, 'no do pedido nao encontrado');
  const expr = no.parameters.jsonBody.replace(/^=\{\{\s*/, '').replace(/\s*\}\}$/, '');
  const corpo = (preparado) => JSON.parse(new Function('$', `return (${expr});`)((nome) => ({ first: () => ({ json: nome === 'Telefone' ? { telefone: '5535999990000' } : preparado }) })));
  assert.deepEqual(corpo({ acao: 'consultar', quando: '', nome: '' }), { acao: 'consultar', telefone: '5535999990000', quando: '', nome: '' });
  assert.deepEqual(corpo({ acao: 'cancelar', quando: 'quinta, 27/11, às 14h50', nome: 'João' }), { acao: 'cancelar', telefone: '5535999990000', quando: 'quinta, 27/11, às 14h50', nome: 'João' });
  assert.deepEqual(destinos('Caminho', 2), ['Agendamento pelo celular']);
  assert.deepEqual(destinos('Agendamento pelo celular'), ['Resposta do agendamento']);
  assert.ok(!fluxo.nodes.some((x) => x.name === 'Agendamento pelo protocolo'));
});

// ---------- Eventos
await caso('Eventos: resposta, caminho e falhas, sem texto nem telefone', async () => {
  const r = await rodar('Eventos', { nos: {
    'Preparar Cidinho': [{ eventos: ['pedido_consulta'] }],
    'Hash do telefone': [{ telefoneHash: 'abcdef0123456789' }],
    'Enviar resposta do Cidinho': [{ error: { message: 'x' } }],
    'Resposta do agendamento': [{ evento: 'consulta' }],
  } });
  assert.deepEqual(r.map((x) => x.tipo), ['resposta', 'pedido_consulta', 'falha_envio', 'consulta']);
  assert.ok(r.every((x) => x.pessoa === 'abcdef0123' && /^\d{4}-\d{2}-\d{2}$/.test(x.dia)));
});
await caso('Eventos: silêncio não conta como resposta', async () => {
  const base = { 'Hash do telefone': [{ telefoneHash: 'abcdef0123456789' }] };
  const calado = await rodar('Eventos', { nos: { ...base, 'Preparar Cidinho': [{ eventos: ['silencio_repetido'] }] } });
  assert.deepEqual(calado.map((x) => x.tipo), ['silencio_repetido']);
  const pelaIA = await rodar('Eventos', { nos: { ...base, 'Preparar Cidinho': [{ eventos: ['ia'] }], 'Perguntar ao Cidinho': [{ texto: '[SILENCIO]' }] } });
  assert.deepEqual(pelaIA.map((x) => x.tipo), ['ia', 'silencio_ia']);
  const falhou = await rodar('Eventos', { nos: { ...base, 'Preparar Cidinho': [{ eventos: ['ia'] }], 'Perguntar ao Cidinho': [{ falhou: true }], 'Enviar resposta do Cidinho': [{ id: 1 }] } });
  assert.deepEqual(falhou.map((x) => x.tipo), ['resposta', 'ia', 'falha_ia']);
});
await caso('Eventos do número: um por tipo, sem pessoa', async () => {
  const r = await rodar('Eventos do número', { nos: { 'Ler mensagem': [{ tipos: ['empresa', 'linha_em_risco'] }] } });
  assert.deepEqual(r.map((x) => [x.tipo, x.pessoa]), [['empresa', ''], ['linha_em_risco', '']]);
  assert.equal(condicao('É do número?', { nos: { 'Ler mensagem': [{ tipoEvento: 'numero' }] } }), 'numero');
});

fim();
