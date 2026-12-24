// Testa, sem n8n, o codigo dos nos do fluxo de entrada (cin-whatsapp-entrada.json):
// leitura do evento do WAHA, tipo da mensagem, decisao do Cidinho (trava contra outro
// robo, menu, opcoes, codigo CIN-, cancelamento, midia, emoji, pausa, contexto),
// resposta do agendamento e eventos. Roda o codigo gerado, com $ e $input falsos.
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
  const [cit] = await tipo({ id: 'm5', body: 'cancelar', replyTo: { body: '✅ *Maria, seu RG está agendado: quinta, 27/11, às 14h30*\nCódigo: CIN-AB12CD34' } });
  assert.match(cit.citado, /CIN-AB12CD34/);
});

// ---------- Preparar Cidinho
// Datas relativas ao relogio em uso (o real ou o fixo de relogio()), para o teste valer em qualquer dia.
const iso = (minAtras) => new Date(Date.now() - minAtras * 60000).toISOString();
let seq = 0;
const fala = (papel, texto, minAtras) => ({ id: ++seq, telefone: '5535999990000', papel, texto, quando: iso(minAtras), msgid: 'm' + seq });
const aviso = (texto, horasAtras) => ({ fromMe: true, source: 'api', body: texto, timestamp: Math.floor((Date.now() - horasAtras * 3600000) / 1000) });
const CONF = (cod) => `✅ *Maria, seu RG está agendado: quinta, 27/11, às 14h30*\n📍 Câmara de Itanhandu\nCódigo: ${cod}\n\nLeve:`;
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
  assert.equal(r.caminho, 'fixa'); assert.match(r.resposta, /^Oi! Sou o \*Cidinho\*/); assert.deepEqual(r.eventos, ['menu']);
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
    assert.equal(r.caminho, 'fixa', t); assert.match(r.resposta, /quem atende sou eu, o \*Cidinho\*, assistente virtual/); assert.deepEqual(r.eventos, ['pediu_pessoa']);
  }
  const oi = await preparar(['atendente'], { historico: [fala('user', 'Bom dia', 5), fala('assistant', 'menu', 4)] });
  assert.equal(oi.caminho, 'fixa', 'cumprimento nao e problema');
  const com = await preparar(['atendente'], { historico: [fala('user', 'nao consigo agendar, diz cpf bloqueado', 5), fala('assistant', 'x', 4)] });
  assert.equal(com.caminho, 'ia'); assert.match(com.contexto, /quem resolve é você/); assert.deepEqual(com.eventos, ['pediu_pessoa', 'ia']);
  const convite = (await preparar(['atendente'])).resposta;
  const denovo = await preparar(['quero falar com atendente'], { historico: [fala('user', 'atendente', 5), fala('assistant', convite, 4)] });
  assert.equal(denovo.caminho, 'ia', 'o convite nao se repete');
});
await caso('Preparar: código escrito consulta (mesmo junto de "cancelar")', async () => {
  const a = await preparar(['CIN-ab12cd34']);
  assert.equal(a.caminho, 'agendamento'); assert.equal(a.acao, 'consultar'); assert.equal(a.protocolo, 'CIN-AB12CD34');
  const b = await preparar(['quero cancelar cin ab12cd34']);
  assert.equal(b.acao, 'consultar'); assert.equal(b.protocolo, 'CIN-AB12CD34');
});
await caso('Preparar: código em duas partes ou sem o CIN- também consulta', async () => {
  for (const t of ['CIN-AB12 CD34', 'cin-ab12-cd34', 'CIN \u2013 AB12CD34', 'ab12cd34', 'cin ab12cd34', 'meu código é CIN-AB12 CD34']) {
    const r = await preparar([t]);
    assert.equal(r.caminho, 'agendamento', t); assert.equal(r.acao, 'consultar', t); assert.equal(r.protocolo, 'CIN-AB12CD34', t);
  }
  assert.equal((await preparar(['oi', 'AB12CD34'])).protocolo, 'CIN-AB12CD34', 'codigo sozinho em uma das mensagens');
  assert.equal((await preparar(['CIN-ABCDEFGH'])).protocolo, 'CIN-ABCDEFGH', 'codigo so com letras, com o hifen');
});
await caso('Preparar: palavra de 8 letras depois de "cin" não é código', async () => {
  for (const t of ['cin primeira via é de graça?', 'a cin gratuita demora?', 'cin infantil precisa de quê', 'a cin custa 100?', 'dia 13 14h', 'obrigada', '35988887', 'CIN-AB12 quero cancelar', 'cin - como faço?']) {
    assert.equal((await preparar([t])).caminho, 'ia', t);
  }
});
await caso('Preparar: CANCELAR depois da consulta cancela; passada meia hora, não', async () => {
  const consulta = 'Seu RG (CIN-AB12CD34) está marcado para *quinta, 27/11, às 14h30*, na Câmara.\nPara cancelar, responda *CANCELAR*.';
  const r = await preparar(['cancelar'], { historico: [fala('user', 'CIN-AB12CD34', 6), fala('assistant', consulta, 5)] });
  assert.equal(r.caminho, 'agendamento'); assert.equal(r.acao, 'cancelar'); assert.equal(r.protocolo, 'CIN-AB12CD34');
  const sim = await preparar(['Sim, pode cancelar'], { historico: [fala('user', 'CIN-AB12CD34', 6), fala('assistant', consulta, 5)] });
  assert.equal(sim.acao, 'cancelar');
  for (const t of [['Cancele', 'Cancelar'], ['sim por favor'], ['Quero cancelar o meu agendamento'], ['pode cancelar sim, obrigada'], ['CANCELAR.']]) {
    const c = await preparar(t, { historico: [fala('user', 'CIN-AB12CD34', 6), fala('assistant', consulta, 5)] });
    assert.equal(c.acao, 'cancelar', t.join(' + '));
  }
  for (const t of ['não quero cancelar', 'ok obrigada', 'se eu cancelar perco a vaga?', 'cancelar o do meu filho']) {
    const c = await preparar([t], { historico: [fala('user', 'CIN-AB12CD34', 6), fala('assistant', consulta, 5)] });
    assert.notEqual(c.acao, 'cancelar', t);
  }
  const velho = await preparar(['cancelar'], { historico: [fala('user', 'CIN-AB12CD34', 41), fala('assistant', consulta, 40)] });
  assert.equal(velho.caminho, 'ia', 'sem pedido pendente e sem confirmacao no WhatsApp: a IA pede o codigo');
});
await caso('Preparar: "não vou poder ir" usa o código da confirmação recente', async () => {
  const r = await preparar(['Não vou poder ir amanhã'], { whats: [aviso(CONF('CIN-ZX98YU76'), 20)] });
  assert.equal(r.caminho, 'agendamento'); assert.equal(r.acao, 'consultar'); assert.equal(r.protocolo, 'CIN-ZX98YU76');
});
await caso('Preparar: mensagem citando a confirmação usa o código dela', async () => {
  const r = await preparar(['quero cancelar'], { citado: CONF('CIN-QW12ER34') });
  assert.equal(r.protocolo, 'CIN-QW12ER34');
});
await caso('Preparar: dois agendamentos no mesmo WhatsApp pedem o código', async () => {
  const r = await preparar(['quero cancelar'], { whats: [aviso(CONF('CIN-AAAAAAA1'), 30), aviso(CONF('CIN-BBBBBBB2'), 20)] });
  assert.equal(r.caminho, 'fixa'); assert.match(r.resposta, /mais de um agendamento/);
});
await caso('Preparar: opção 3 consulta direto com o código; sem código, texto fixo', async () => {
  const a = await preparar(['3'], { whats: [aviso(CONF('CIN-ZX98YU76'), 20)] });
  assert.equal(a.acao, 'consultar');
  const b = await preparar(['3']);
  assert.equal(b.caminho, 'fixa'); assert.match(b.resposta, /código do agendamento/);
});
await caso('Preparar: confirmação de mais de 8 dias não conta', async () => {
  const r = await preparar(['quero cancelar'], { whats: [aviso(CONF('CIN-ZX98YU76'), 24 * 9)] });
  assert.equal(r.caminho, 'ia');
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
  const r = await preparar(['Foi ótimo atendimento'], { whats: [aviso(CONF('CIN-ZX98YU76'), 30), aviso(lembrete, 2)], citado: 'Francisca, como foi o seu atendimento do RG? Conte no Google' });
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
const respostaAg = (acao, protocolo, resposta) => rodar('Resposta do agendamento', { nos: { 'Preparar Cidinho': [{ acao, protocolo }] }, input: [resposta] });
await caso('Resposta do agendamento: consulta, cancelamento, não achado e falha', async () => {
  const [c] = await respostaAg('consultar', 'CIN-AB12CD34', { ok: true, situacao: 'agendado', quando: 'quinta, 27/11, às 14h30', podeCancelar: true });
  assert.match(c.resposta, /\(CIN-AB12CD34\).*\*quinta, 27\/11, às 14h30\*/); assert.match(c.resposta, /responda \*CANCELAR\*/); assert.equal(c.evento, 'consulta');
  const [x] = await respostaAg('cancelar', 'CIN-AB12CD34', { ok: true, cancelado: true, situacao: 'cancelado', quando: 'quinta, 27/11, às 14h30' });
  assert.match(x.resposta, /foi \*cancelado\*\.\nA data das próximas vagas está no site: https/); assert.equal(x.evento, 'cancelamento');
  const [d] = await respostaAg('cancelar', 'CIN-AB12CD34', { ok: true, cancelado: true, situacao: 'cancelado', quando: 'quinta, 27/11, às 14h30', proximasVagas: 'segunda, 04/01, às 8h' });
  assert.match(d.resposta, /foi \*cancelado\*\.\nNovas vagas: segunda, 04\/01, às 8h\. https:\/\/cin\./);
  const [j] = await respostaAg('consultar', 'CIN-AB12CD34', { ok: true, situacao: 'cancelado', quando: 'quinta, 27/11, às 14h30', proximasVagas: 'segunda, 04/01, às 8h' });
  assert.match(j.resposta, /está \*cancelado\*\.\nNovas vagas: segunda, 04\/01/); assert.equal(j.evento, 'consulta');
  const [n] = await respostaAg('consultar', 'CIN-AB12CD34', { ok: false, motivo: 'nao_encontrado' });
  assert.match(n.resposta, /Não achei o agendamento CIN-AB12CD34/); assert.equal(n.evento, 'protocolo_nao_encontrado');
  const [f] = await respostaAg('consultar', 'CIN-AB12CD34', { error: { message: 'timeout' } });
  assert.equal(f.evento, 'falha_agendamento');
  const [p] = await respostaAg('cancelar', 'CIN-AB12CD34', { ok: false, motivo: 'nao_pode_cancelar', situacao: 'passou', quando: 'ontem' });
  assert.match(p.resposta, /já passou/); assert.equal(p.evento, 'cancelamento_recusado');
  const [t] = await respostaAg('consultar', 'CIN-AB12CD34', { ok: true, situacao: 'faltou', quando: 'terça, 01/12, às 15h' });
  assert.match(t.resposta, /2 meses[\s\S]*Secretaria de Desenvolvimento Econômico[\s\S]*Vá até lá[\s\S]*Rua Nicolau Scarpa, 332[\s\S]*\(35\) 3361-4523/);
  assert.doesNotMatch(t.resposta, /UAI|\blig(ue|ar)\b/i);
});

// ---------- Eventos
await caso('Eventos: resposta, caminho e falhas, sem texto nem telefone', async () => {
  const r = await rodar('Eventos', { nos: {
    'Preparar Cidinho': [{ eventos: ['protocolo_consulta'] }],
    'Hash do telefone': [{ telefoneHash: 'abcdef0123456789' }],
    'Enviar resposta do Cidinho': [{ error: { message: 'x' } }],
    'Resposta do agendamento': [{ evento: 'consulta' }],
  } });
  assert.deepEqual(r.map((x) => x.tipo), ['resposta', 'protocolo_consulta', 'falha_envio', 'consulta']);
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
