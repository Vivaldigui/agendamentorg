"use strict";

// Conversas do WhatsApp no painel da recepcao: a callable conversasWhatsappAdmin.
//
// O que se prova aqui, rodando o codigo de verdade de index.js com um n8n e um
// Firestore de mentira:
//   - so admin ativo chama, e quem tem conversas: false no cadastro fica de
//     fora sem ser tratado como "acesso revogado";
//   - pedido torto nao sai do servidor;
//   - o texto da conversa nunca vai para o Firestore nem para o log do servidor;
//   - a resposta enviada fica registrada (quem, quando, final do numero, tamanho);
//   - cada falha chega ao painel com um motivo que ele sabe explicar.
// As regras de cada campo estao em whatsapp-conversas.test.js.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const modulo = require("./whatsapp-conversas");
const backend = fs.readFileSync(path.join(__dirname, "index.js"), "utf8");

const TOKEN = "s".repeat(48);
const CHAT = "553599990000@c.us";
const ADMIN = "recepcao@camara.gov.br";

function extrairFuncao(codigo, nome) {
  const marcador = new RegExp(`(?:async )?function ${nome}\\(`).exec(codigo);
  assert.ok(marcador, `Funcao ${nome} nao encontrada.`);
  let nivel = 0;
  for (let i = codigo.indexOf("{", codigo.indexOf(")", marcador.index)); i < codigo.length; i++) {
    if (codigo[i] === "{") nivel++;
    if (codigo[i] === "}" && --nivel === 0) return codigo.slice(marcador.index, i + 1);
  }
  throw new Error(`Fim da funcao ${nome} nao encontrado.`);
}

// Do primeiro "const" do bloco das conversas ate o fim da callable.
function extrairBloco(codigo) {
  const inicio = codigo.indexOf("const whatsappCinConversasUrl = defineString(");
  const fim = codigo.indexOf("\nexports.listarLogsAdmin =");
  assert.ok(inicio !== -1 && fim > inicio, "Bloco das conversas nao encontrado.");
  return codigo.slice(inicio, fim);
}

class ErroFalso extends Error {
  constructor(code, message, details) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

// Monta a callable com tudo o que ela usa. "n8n" recebe cada pedido e devolve
// { status, corpo }; "consulta" faz as vezes da consulta do robo pelo celular.
function montar({
  admins = { [ADMIN]: { ativo: true } },
  n8n = () => ({ status: 200, corpo: {} }),
  consulta = async () => ({ ok: false, motivo: "nao_encontrado" }),
  teto = async () => {},
  falhaNoRegistro = false
} = {}) {
  const visto = { n8n: [], consultas: [], tetos: [], registros: [], avisos: [], erros: [] };
  const db = {
    collection: (colecao) => ({
      doc: (id) => ({ get: async () => ({ exists: admins[id] !== undefined, data: () => admins[id] }) }),
      add: async (dados) => {
        if (falhaNoRegistro) throw new Error("firestore fora do ar");
        visto.registros.push({ colecao, dados });
      }
    })
  };
  const fetchImpl = async (url, opcoes) => {
    const pedido = { url, cabecalhos: opcoes.headers, corpo: JSON.parse(opcoes.body) };
    visto.n8n.push(pedido);
    const { status, corpo } = n8n(pedido.corpo);
    return { status, json: async () => corpo };
  };
  let capturado = null;
  const assertAdmin = new Function("db", "HttpsError", `${extrairFuncao(backend, "assertAdmin")}; return assertAdmin;`)(db, ErroFalso);

  new Function(
    "exports", "onCall", "callableOptions", "defineString", "whatsappCinToken", "HttpsError", "db", "FieldValue", "console",
    "assertAdmin", "aplicarRateLimitComFingerprint",
    "lerPedidoConversas", "criarServicoConversas", "agendaDaConversa", "criarTetoEmMemoria", "conversaNoRegistro",
    "criarServicoRoboAgendamento", "cpfDocId", "agendamentoEstaAtivo", "horarioAgendamentoFuturo", "hojeSaoPauloISO", "lerDataNovasVagas",
    extrairBloco(backend)
  )(
    {}, (opcoes, handler) => { capturado = { opcoes, handler }; }, { cors: ["https://cin.exemplo.test"], maxInstances: 10, timeoutSeconds: 120 },
    (_nome, opcoes) => ({ value: () => opcoes.default }), { value: () => TOKEN }, ErroFalso, db, { serverTimestamp: () => "TS" },
    { warn: (...a) => visto.avisos.push(a.join(" ")), error: (...a) => visto.erros.push(a.join(" ")), log: () => {} },
    assertAdmin, async (...argumentos) => { visto.tetos.push(argumentos); await teto(...argumentos); },
    modulo.lerPedido, (opcoes) => modulo.criarServicoConversas({ ...opcoes, fetchImpl }), modulo.agendaDaConversa, modulo.criarTetoEmMemoria, modulo.conversaNoRegistro,
    (dependencias) => ({ consultar: async (pedido) => { visto.consultas.push({ pedido, dependencias }); return consulta(pedido); } }),
    () => "cpf", () => true, () => true, () => "2027-01-04", async () => ""
  );

  assert.ok(capturado, "Callable nao capturada.");
  const chamar = (data, token = { email: ADMIN, email_verified: true }) => capturado.handler({ data, auth: token ? { token } : undefined });
  return { chamar, visto, opcoes: capturado.opcoes };
}

async function recusa(promessa, codigo, motivo) {
  await assert.rejects(promessa, (erro) => {
    assert.equal(erro.code, codigo);
    assert.equal(erro.details && erro.details.motivo, motivo);
    return true;
  });
}

const MENSAGENS = {
  mensagens: [
    { id: "m1", quando: 1798545600000, origem: "pessoa", tipo: "texto", texto: "Bom dia, meu CPF é 123.456.789-09", situacao: "" },
    { id: "m2", quando: 1798545660000, origem: "sistema", tipo: "texto", texto: "Olá!", situacao: "read" }
  ],
  temMais: false,
  telefone: "5535999990000",
  pausadoAte: "",
  saiu: false
};

test("so admin ativo ve as conversas; conversas: false fica de fora sem perder a sessao do painel", async () => {
  const { chamar, visto } = montar({
    admins: { [ADMIN]: { ativo: true }, "fora@camara.gov.br": { ativo: true, conversas: false }, "inativo@camara.gov.br": { ativo: false } }
  });
  for (const token of [null, { email: ADMIN, email_verified: false }, { email: "ninguem@camara.gov.br", email_verified: true }, { email: "inativo@camara.gov.br", email_verified: true }]) {
    await assert.rejects(chamar({ acao: "conversas" }, token), (erro) => erro.code === "permission-denied" && !erro.details);
  }
  // No painel, permission-denied encerra a sessao como "acesso revogado". Quem so
  // nao ve as conversas continua admin: o codigo e outro e leva o motivo.
  await recusa(chamar({ acao: "conversas" }, { email: "fora@camara.gov.br", email_verified: true }), "failed-precondition", "sem_acesso");
  await recusa(chamar({ acao: "enviar", chatId: CHAT, texto: "oi" }, { email: "fora@camara.gov.br", email_verified: true }), "failed-precondition", "sem_acesso");
  assert.equal(visto.n8n.length, 0);
  assert.equal(visto.registros.length, 0);
});

test("as outras telas do painel nao mudam: conversas: false so vale para as conversas", async () => {
  const db = { collection: () => ({ doc: () => ({ get: async () => ({ exists: true, data: () => ({ ativo: true, conversas: false }) }) }) }) };
  const assertAdmin = new Function("db", "HttpsError", `${extrairFuncao(backend, "assertAdmin")}; return assertAdmin;`)(db, ErroFalso);
  const pedido = { auth: { token: { email: ADMIN, email_verified: true } } };
  assert.equal(await assertAdmin(pedido), ADMIN);
  assert.equal(await assertAdmin(pedido, {}), ADMIN);
  await assert.rejects(assertAdmin(pedido, { conversas: true }), (erro) => erro.code === "failed-precondition");
});

test("pedido torto nao sai do servidor", async () => {
  const { chamar, visto } = montar();
  for (const [dados, motivo] of [
    [{ acao: "apagar" }, "pedido"],
    [null, "pedido"],
    [{ acao: "mensagens", chatId: "120363000000000000@g.us" }, "pedido"],
    [{ acao: "enviar", chatId: CHAT, texto: "   " }, "texto_vazio"],
    [{ acao: "enviar", chatId: CHAT, texto: "x".repeat(1501) }, "texto_longo"]
  ]) {
    await recusa(chamar(dados), "invalid-argument", motivo);
  }
  assert.equal(visto.n8n.length, 0);
  assert.equal(visto.tetos.length, 0);
});

test("lista e conversa: vao ao fluxo com o segredo e voltam so com o que a tela mostra", async () => {
  const { chamar, visto } = montar({
    n8n: (pedido) => (pedido.acao === "conversas"
      ? { status: 200, corpo: { conversas: [{ id: CHAT, nome: "Maria", telefone: "5535999990000", quando: 1798545600000, ultima: { texto: "oi", origem: "pessoa" }, foto: "https://x/y.jpg" }, { id: "0@c.us", nome: "WhatsApp" }], temMais: true } }
      : { status: 200, corpo: { ...MENSAGENS, _cru: { segredo: 1 } } })
  });
  const lista = await chamar({ acao: "conversas", limite: 30 });
  assert.deepEqual(lista, { conversas: [{ id: CHAT, nome: "Maria", telefone: "5535999990000", quando: 1798545600000, ultima: { texto: "oi", origem: "pessoa" } }], temMais: true });

  const conversa = await chamar({ acao: "mensagens", chatId: CHAT });
  assert.deepEqual(Object.keys(conversa).sort(), ["mensagens", "pausadoAte", "saiu", "telefone", "temMais"]);
  assert.equal(conversa.mensagens.length, 2);

  assert.equal(visto.n8n.length, 2);
  for (const pedido of visto.n8n) {
    assert.equal(pedido.url, "https://camara-itanhandu-n8n.kip816.easypanel.host/webhook/cin-whatsapp-conversas");
    assert.equal(pedido.cabecalhos["X-Cin-Token"], TOKEN);
  }
  assert.deepEqual(visto.n8n[1].corpo, { acao: "mensagens", chatId: CHAT, limite: 50, pulo: 0 });
  // Ler nao escreve nada: nem teto no Firestore, nem registro, nem consulta de agenda.
  assert.deepEqual([visto.tetos.length, visto.registros.length, visto.consultas.length], [0, 0, 0]);
});

test("o quadro do agendamento vem da consulta do robo pelo celular da conversa", async () => {
  const marcado = { ok: true, situacao: "agendado", dataISO: "2027-01-04", hora: "09:00", quando: "segunda, 4 de janeiro, às 9h", primeiroNome: "Maria", podeCancelar: true, quantos: 1 };
  const { chamar, visto } = montar({ n8n: () => ({ status: 200, corpo: MENSAGENS }), consulta: async () => marcado });
  const conversa = await chamar({ acao: "mensagens", chatId: CHAT, comAgenda: true });
  assert.deepEqual(conversa.agenda, { situacao: "agendado", quando: "segunda, 4 de janeiro, às 9h", primeiroNome: "Maria", quantos: 1 });
  // O celular e o que o fluxo devolveu (com o nono digito), nao o id da conversa.
  assert.deepEqual(visto.consultas.map((c) => c.pedido), [{ telefone: "5535999990000" }]);
  // Esta consulta nunca atende o robo: sem resumo de segredo, o caminho do n8n recusa tudo.
  assert.equal(visto.consultas[0].dependencias.hashTokenEsperado, "");
  // comAgenda nao segue para o fluxo.
  assert.equal(visto.n8n[0].corpo.comAgenda, undefined);

  const semHorario = montar({ n8n: () => ({ status: 200, corpo: MENSAGENS }) });
  assert.deepEqual((await semHorario.chamar({ acao: "mensagens", chatId: CHAT, comAgenda: true })).agenda, { situacao: "nenhum" });
});

test("sem celular ou com a consulta fora do ar, a conversa abre do mesmo jeito, sem o quadro", async () => {
  const semCelular = montar({ n8n: () => ({ status: 200, corpo: { ...MENSAGENS, telefone: "" } }) });
  const a = await semCelular.chamar({ acao: "mensagens", chatId: CHAT, comAgenda: true });
  assert.equal(a.agenda, null);
  assert.equal(a.mensagens.length, 2);
  assert.equal(semCelular.visto.consultas.length, 0);

  const foraDoAr = montar({ n8n: () => ({ status: 200, corpo: MENSAGENS }), consulta: async () => { throw new Error("DEADLINE_EXCEEDED"); } });
  const b = await foraDoAr.chamar({ acao: "mensagens", chatId: CHAT, comAgenda: true });
  assert.equal(b.agenda, null);
  assert.equal(b.mensagens.length, 2);
  assert.equal(foraDoAr.visto.avisos.length, 1);
});

test("responder: passa pelo teto do Firestore e deixa registro sem o texto", async () => {
  const texto = "Pode vir amanhã às 9h, dona Maria. CPF 123.456.789-09 confere.";
  const { chamar, visto } = montar({ n8n: () => ({ status: 200, corpo: { enviado: true, mensagemId: "true_553599990000@c.us_ABC", pausadoAte: "2027-01-05T12:00:00.000Z" } }) });
  const r = await chamar({ acao: "enviar", chatId: CHAT, texto });
  assert.deepEqual(r, { enviado: true, mensagemId: "true_553599990000@c.us_ABC", pausadoAte: "2027-01-05T12:00:00.000Z" });
  assert.deepEqual(visto.tetos, [[ADMIN, "conversas_whatsapp_escrita", 30, 300000]]);
  assert.deepEqual(visto.n8n[0].corpo, { acao: "enviar", chatId: CHAT, texto });

  assert.equal(visto.registros.length, 1);
  const { colecao, dados } = visto.registros[0];
  assert.equal(colecao, "logs_admin");
  assert.equal(dados.acao, "whatsapp_conversa_resposta");
  assert.equal(dados.adminEmail, ADMIN);
  assert.deepEqual(dados.detalhes, { conversa: "WhatsApp final 0000", tamanho: texto.length });
  assert.equal(dados.criadoEm, "TS");
  assert.match(dados.criado, /^\d{4}-\d{2}-\d{2}T/);
  const gravado = JSON.stringify(dados);
  for (const proibido of ["Maria", "123.456", "amanhã", CHAT, "553599990000", "agendamentoId", "protocolo"]) {
    assert.ok(!gravado.includes(proibido), proibido);
  }
});

test("devolver ao robo: tambem passa pelo teto e fica registrado", async () => {
  const { chamar, visto } = montar({ n8n: () => ({ status: 200, corpo: { ok: true } }) });
  assert.deepEqual(await chamar({ acao: "retomar", chatId: CHAT }), { ok: true });
  assert.equal(visto.tetos.length, 1);
  assert.equal(visto.registros[0].dados.acao, "whatsapp_conversa_devolvida");
  assert.deepEqual(visto.registros[0].dados.detalhes, { conversa: "WhatsApp final 0000" });
});

test("a mensagem ja saiu: falha ao registrar nao vira erro para quem enviou", async () => {
  const { chamar, visto } = montar({ n8n: () => ({ status: 200, corpo: { enviado: true, mensagemId: "x", pausadoAte: "" } }), falhaNoRegistro: true });
  const r = await chamar({ acao: "enviar", chatId: CHAT, texto: "oi" });
  assert.equal(r.enviado, true);
  assert.equal(visto.erros.length, 1);
});

test("envio que falhou nao deixa registro de resposta enviada", async () => {
  for (const [status, corpo, codigo, motivo] of [
    [409, { erro: "sem_conversa" }, "failed-precondition", "sem_conversa"],
    [502, { erro: "waha", detalhe: "Request failed with status code 500" }, "unavailable", "whatsapp"],
    [200, { enviado: false }, "unavailable", "whatsapp"],
    [504, null, "unavailable", "sem_resposta"],
    [401, { erro: "nao_autorizado" }, "internal", "configuracao"]
  ]) {
    const { chamar, visto } = montar({ n8n: () => ({ status, corpo }) });
    await recusa(chamar({ acao: "enviar", chatId: CHAT, texto: "meu segredo 123.456.789-09" }), codigo, motivo);
    assert.equal(visto.registros.length, 0, String(status));
    // O aviso no log do servidor diz a acao e o motivo, sem texto e sem numero.
    assert.equal(visto.avisos.length, 1, String(status));
    assert.ok(visto.avisos[0].includes(`"motivo":"${motivo}"`), visto.avisos[0]);
    for (const proibido of ["meu segredo", "123.456", CHAT, "553599990000", TOKEN]) {
      assert.ok(!visto.avisos[0].includes(proibido), proibido);
    }
  }
});

test("teto: leitura na memoria (60 por minuto), escrita no Firestore; o estouro chega como 'muitas'", async () => {
  const leitura = montar({ n8n: () => ({ status: 200, corpo: { conversas: [] } }) });
  for (let i = 0; i < 60; i++) await leitura.chamar({ acao: "conversas" });
  await recusa(leitura.chamar({ acao: "conversas" }), "resource-exhausted", "muitas");
  await recusa(leitura.chamar({ acao: "mensagens", chatId: CHAT }), "resource-exhausted", "muitas");
  assert.equal(leitura.visto.n8n.length, 60);
  assert.equal(leitura.visto.tetos.length, 0, "ler nao grava teto no Firestore");

  const escrita = montar({ teto: async () => { throw new ErroFalso("resource-exhausted", "Muitas tentativas em pouco tempo."); } });
  await recusa(escrita.chamar({ acao: "enviar", chatId: CHAT, texto: "oi" }), "resource-exhausted", "muitas");
  assert.equal(escrita.visto.n8n.length, 0, "barrado antes de falar com o fluxo");

  const firestoreFora = montar({ teto: async () => { throw new Error("UNAVAILABLE"); } });
  await assert.rejects(firestoreFora.chamar({ acao: "enviar", chatId: CHAT, texto: "oi" }), /UNAVAILABLE/);
  assert.equal(firestoreFora.visto.n8n.length, 0, "sem conseguir contar, nao envia");
});

test("a callable leva o segredo do n8n, fecha em 60 s e mora ao lado das outras do painel", () => {
  const { opcoes } = montar();
  assert.equal(opcoes.timeoutSeconds, 60);
  assert.equal(opcoes.secrets.length, 1);
  assert.equal(opcoes.secrets[0].value(), TOKEN);
  assert.deepEqual(opcoes.cors, ["https://cin.exemplo.test"]);
  assert.equal(opcoes.region, undefined, "mesma regiao das outras callables do painel: recepcao.js usa firebase.functions() sem regiao");

  const bloco = extrairBloco(backend);
  assert.match(bloco, /const adminEmail = await assertAdmin\(request, \{ conversas: true \}\);/);
  assert.match(bloco, /aceitarLocal: process\.env\.FUNCTIONS_EMULATOR === "true"/);
  // O endereco padrao do fluxo das conversas fica no mesmo n8n da fila de avisos.
  const servidor = (nome) => new URL(new RegExp(`defineString\\("${nome}", \\{\\s*default: "([^"]+)"`).exec(backend)[1]).origin;
  assert.equal(servidor("WHATSAPP_CIN_CONVERSAS_URL"), servidor("WHATSAPP_CIN_WEBHOOK_URL"));
  // Nada das conversas e gravado: a unica escrita do bloco e o registro da acao.
  assert.deepEqual(bloco.match(/db\.collection\("[a-z_]+"\)/g), ['db.collection("logs_admin")']);
});
