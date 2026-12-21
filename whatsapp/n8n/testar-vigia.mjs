// Testa, sem n8n, a decisao do vigia (cin-whatsapp-vigia.json): o que vira mensagem ao
// responsavel, o que nao vira, e quando a sessao do WhatsApp e reiniciada sozinha.
//
// Uso: node whatsapp/n8n/testar-vigia.mjs
import assert from 'node:assert/strict';
import { abrirFluxo, caso, fim, relogio } from './rodar-no.mjs';

const { rodar, condicao, destinos } = abrirFluxo('cin-whatsapp-vigia.json');
const MEIO_DIA = '2026-12-22T15:00:00Z'; // terca, 12h em Sao Paulo
const evento = (tipo, pessoa, minAtras) => {
  const em = new Date(Date.now() - minAtras * 60000);
  return { tipo, pessoa, dia: em.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }), createdAt: em.toISOString() };
};
async function decidir({ sessao = 'WORKING', eventos = [], disjuntor = false, site = true, estatico = {}, corpo } = {}) {
  const [r] = await rodar('Decidir', { estatico, nos: {
    'Sessão do WhatsApp': [sessao ? { status: sessao } : { error: { message: 'timeout' } }],
    'Eventos recentes': eventos.length ? eventos : [{}],
    'Situação dos avisos': [{ ok: true, disjuntor, enviadosHoje: 3 }],
    'Agenda do site': [site ? { dias: [] } : { error: { message: '503' } }],
    ...(corpo ? { 'Rodar agora': [{ body: corpo }] } : {}),
  } });
  return r;
}
// Como o no "Marcar avisado": o motivo so fica marcado depois de enviado.
const marcar = (estatico, r) => { estatico.avisado = estatico.avisado || {}; for (const m of r.motivos) estatico.avisado[m] = Date.now(); };

await caso('Dia normal: nenhuma mensagem, mesmo com reconexão, silêncio e pedido de atendente', async () => {
  relogio(MEIO_DIA);
  const r = await decidir({ eventos: [evento('sessao_starting', '', 30), evento('sessao_working', '', 30), evento('empresa', '', 20), evento('pediu_pessoa', 'a', 15), evento('silencio_repetido', 'b', 10), evento('teto', 'c', 5), evento('falha_ia', 'a', 5), evento('ia', 'a', 5), evento('resposta', 'a', 5)] });
  assert.equal(r.enviar, false); assert.equal(r.reiniciar, false); assert.deepEqual(r.motivos, []); assert.equal(r.pessoasHoje, 1); assert.equal(r.hoje.empresa, 1);
});
await caso('Linha em risco: avisa uma vez por aviso da operadora', async () => {
  relogio(MEIO_DIA);
  const estatico = {};
  const eventos = [evento('linha_em_risco', '', 3)];
  const r = await decidir({ eventos, estatico });
  assert.equal(r.enviar, true); assert.deepEqual(r.motivos, ['linha']); assert.match(r.texto, /recarga no \(35\) 98421-5361/);
  marcar(estatico, r);
  assert.equal((await decidir({ eventos, estatico })).enviar, false, 'o mesmo aviso nao repete');
  relogio('2026-12-23T16:00:00Z');
  assert.equal((await decidir({ eventos, estatico })).enviar, false, 'nem no dia seguinte');
  assert.equal((await decidir({ eventos: [evento('linha_em_risco', '', 2)], estatico })).enviar, true, 'aviso novo da operadora avisa de novo');
});
await caso('Madrugada: espera as 7h para avisar', async () => {
  relogio('2026-12-22T06:00:00Z'); // 3h em Sao Paulo
  const estatico = {};
  const eventos = [evento('linha_em_risco', '', 60)];
  const r = await decidir({ eventos, estatico });
  assert.equal(r.enviar, false); assert.deepEqual(r.motivos, ['linha']);
  relogio('2026-12-22T10:03:00Z'); // 7h03
  assert.equal((await decidir({ eventos, estatico })).enviar, true);
  relogio('2026-12-23T01:03:00Z'); // 22h03
  assert.equal((await decidir({ eventos, estatico: {} })).enviar, false);
});
await caso('IA parada: só com várias falhas de mais de uma pessoa', async () => {
  relogio(MEIO_DIA);
  const falha = (p, min) => [evento('ia', p, min), evento('falha_ia', p, min)];
  assert.equal((await decidir({ eventos: [...falha('a', 50), ...falha('a', 40), ...falha('a', 30), ...falha('a', 20)] })).enviar, false, 'uma pessoa so');
  assert.equal((await decidir({ eventos: [...falha('a', 50), ...falha('b', 40)] })).enviar, false, 'duas falhas');
  const r = await decidir({ eventos: [...falha('a', 50), ...falha('a', 40), ...falha('b', 30)] });
  assert.equal(r.enviar, true); assert.match(r.texto, /2 pessoas[\s\S]*console\.anthropic\.com/);
  const boas = Array.from({ length: 8 }, (_, i) => evento('ia', 'p' + i, 10 + i));
  assert.equal((await decidir({ eventos: [...falha('a', 50), ...falha('a', 40), ...falha('b', 30), ...boas] })).enviar, false, 'a maioria respondeu');
});
await caso('Avisos parados: avisa e repete só no dia seguinte', async () => {
  relogio(MEIO_DIA);
  const estatico = {};
  const r = await decidir({ disjuntor: true, estatico });
  assert.equal(r.enviar, true); assert.match(r.texto, /whatsapp_controle\/disjuntor/);
  marcar(estatico, r);
  assert.equal((await decidir({ disjuntor: true, estatico })).enviar, false);
  relogio('2026-12-23T15:10:00Z');
  assert.equal((await decidir({ disjuntor: true, estatico })).enviar, true);
});
await caso('Site: duas rodadas sem resposta, ou três pessoas com erro na mesma manhã', async () => {
  relogio(MEIO_DIA);
  const estatico = {};
  assert.equal((await decidir({ site: false, estatico })).enviar, false, 'uma oscilacao nao conta');
  assert.match((await decidir({ site: false, estatico })).texto, /site do agendamento não está respondendo/);
  assert.equal((await decidir({ site: true, estatico })).enviar, false, 'voltou');
  assert.equal(estatico.siteFora, 0);
  assert.equal((await decidir({ eventos: [evento('problema_site', 'a', 30), evento('problema_site', 'a', 20), evento('problema_site', 'b', 10)] })).enviar, false);
  assert.match((await decidir({ eventos: [evento('problema_site', 'a', 30), evento('problema_site', 'b', 20), evento('problema_site', 'c', 10)] })).texto, /3 pessoas relataram erro/);
});
await caso('Sessão parada: reinicia na segunda rodada, sem mensagem, com intervalo e limite por dia', async () => {
  relogio(MEIO_DIA);
  const estatico = {};
  assert.equal((await decidir({ sessao: 'FAILED', estatico })).reiniciar, false);
  const r = await decidir({ sessao: 'FAILED', estatico });
  assert.equal(r.reiniciar, true); assert.equal(r.enviar, false);
  assert.equal((await decidir({ sessao: 'FAILED', estatico })).reiniciar, false, 'espera 25 min para tentar de novo');
  estatico.reinicios.vezes = 6; estatico.reinicios.ultimo = 0;
  assert.equal((await decidir({ sessao: 'FAILED', estatico })).reiniciar, false, 'limite do dia');
  await decidir({ sessao: 'WORKING', estatico });
  assert.equal(estatico.parada, 0);
  for (const s of ['SCAN_QR_CODE', '']) {
    const e = {};
    await decidir({ sessao: s, estatico: e });
    assert.equal((await decidir({ sessao: s, estatico: e })).reiniciar, false, 'reiniciar nao resolve: ' + (s || 'WAHA sem resposta'));
  }
});
await caso('Dois problemas saem numa mensagem só', async () => {
  relogio(MEIO_DIA);
  const r = await decidir({ disjuntor: true, eventos: [evento('linha_em_risco', '', 3)] });
  assert.deepEqual(r.motivos, ['linha', 'avisos']); assert.equal(r.texto.match(/precisa de você/g).length, 1);
});
await caso('Simular: mostra a decisão sem enviar, reiniciar nem gravar', async () => {
  relogio(MEIO_DIA);
  const estatico = { parada: 5 };
  const antes = JSON.stringify(estatico);
  const r = await decidir({ sessao: 'FAILED', disjuntor: true, estatico, corpo: { simular: true } });
  assert.equal(r.simulado, true); assert.deepEqual(r.motivos, ['avisos']); assert.equal(r.enviar, false); assert.equal(r.reiniciar, false);
  assert.equal(JSON.stringify(estatico), antes);
});
await caso('Ligações: só "enviar" chega ao celular do responsável; envio com erro não marca', async () => {
  assert.equal(condicao('Avisar?', { nos: { Decidir: [{ enviar: false }] } }), false);
  assert.deepEqual(destinos('Avisar?', 0), ['Número do responsável']); assert.deepEqual(destinos('Avisar?', 1), ['Resultado']);
  relogio(MEIO_DIA);
  const estatico = {};
  await rodar('Marcar avisado', { estatico, nos: { Decidir: [{ motivos: ['linha'] }] }, input: [{ error: { message: 'x' } }] });
  assert.deepEqual(estatico, {});
  await rodar('Marcar avisado', { estatico, nos: { Decidir: [{ motivos: ['linha'] }] }, input: [{ id: '1' }] });
  assert.deepEqual(Object.keys(estatico.avisado), ['linha']);
});

fim();
