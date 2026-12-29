"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  TEXTO_MAXIMO,
  lerPedido,
  limparConversas,
  limparMensagens,
  criarServicoConversas,
  agendaDaConversa,
  criarTetoEmMemoria,
  conversaNoRegistro
} = require("./whatsapp-conversas");

const CONFIG = { webhookUrl: "https://n8n.exemplo.test/webhook/cin-whatsapp-conversas", token: "t".repeat(40) };
const CHAT = "553599990000@c.us";

// Um n8n de mentira: guarda os pedidos e devolve a resposta combinada.
function n8nFalso(status, corpo) {
  const pedidos = [];
  const fetchImpl = async (url, opcoes) => {
    pedidos.push({ url, cabecalhos: opcoes.headers, corpo: JSON.parse(opcoes.body), metodo: opcoes.method });
    return { status, json: async () => (corpo === "nao-json" ? Promise.reject(new Error("html")) : corpo) };
  };
  return { pedidos, servico: criarServicoConversas({ fetchImpl }) };
}

async function recusa(promessa, codigo, motivo) {
  await assert.rejects(promessa, (erro) => {
    assert.equal(erro.codigo, codigo);
    assert.equal(erro.motivo, motivo);
    return true;
  });
}

test("pedido: so as quatro acoes", () => {
  for (const acao of ["", "apagar", "CONVERSAS", null, 7, {}]) {
    assert.throws(() => lerPedido({ acao }), (e) => e.codigo === "invalid-argument" && e.motivo === "pedido");
  }
  assert.throws(() => lerPedido(null), (e) => e.codigo === "invalid-argument");
  assert.throws(() => lerPedido("conversas"), (e) => e.codigo === "invalid-argument");
});

test("pedido: a lista nao leva conversa nem texto, e os numeros ficam na faixa", () => {
  assert.deepEqual(lerPedido({ acao: "conversas" }), { acao: "conversas", limite: 30, pulo: 0 });
  assert.deepEqual(
    lerPedido({ acao: "conversas", limite: 9999, pulo: -4, chatId: CHAT, texto: "x", url: "https://outro" }),
    { acao: "conversas", limite: 50, pulo: 0 }
  );
  assert.deepEqual(lerPedido({ acao: "conversas", limite: "12", pulo: "30.9" }), { acao: "conversas", limite: 12, pulo: 30 });
  assert.equal(lerPedido({ acao: "conversas", limite: "abc" }).limite, 30);
  assert.equal(lerPedido({ acao: "conversas", pulo: 1e9 }).pulo, 5000);
});

test("pedido: conversa so com pessoa (numero ou LID), nunca grupo, status ou caminho", () => {
  const ruins = ["", "120363000000000000@g.us", "status@broadcast", "5535999990000", "5535999990000@c.us/messages",
    "../sessions@c.us", "5535999990000@C.US", " 5535999990000@c.us", "5535999990000@c.us\n", "1234567@c.us", 5535999990000, null, ["5535999990000@c.us"]];
  for (const chatId of ruins) {
    for (const acao of ["mensagens", "enviar", "retomar"]) {
      assert.throws(() => lerPedido({ acao, chatId, texto: "oi" }), (e) => e.codigo === "invalid-argument" && e.motivo === "pedido", `${acao} ${chatId}`);
    }
  }
  assert.deepEqual(lerPedido({ acao: "mensagens", chatId: CHAT }), { acao: "mensagens", chatId: CHAT, limite: 50, pulo: 0, comAgenda: false });
  assert.deepEqual(
    lerPedido({ acao: "mensagens", chatId: "111111111111111@lid", limite: 500, pulo: 50, comAgenda: true, texto: "x" }),
    { acao: "mensagens", chatId: "111111111111111@lid", limite: 100, pulo: 50, comAgenda: true }
  );
  assert.equal(lerPedido({ acao: "mensagens", chatId: CHAT, comAgenda: "true" }).comAgenda, false);
  assert.deepEqual(lerPedido({ acao: "retomar", chatId: CHAT, texto: "x" }), { acao: "retomar", chatId: CHAT });
});

test("pedido: a resposta e texto de 1 a 1500 letras", () => {
  assert.throws(() => lerPedido({ acao: "enviar", chatId: CHAT }), (e) => e.motivo === "texto_vazio");
  assert.throws(() => lerPedido({ acao: "enviar", chatId: CHAT, texto: " \n\t " }), (e) => e.motivo === "texto_vazio");
  assert.throws(() => lerPedido({ acao: "enviar", chatId: CHAT, texto: { toString: () => "oi" } }), (e) => e.motivo === "texto_vazio");
  assert.throws(() => lerPedido({ acao: "enviar", chatId: CHAT, texto: "a".repeat(TEXTO_MAXIMO + 1) }), (e) => e.motivo === "texto_longo");
  assert.equal(lerPedido({ acao: "enviar", chatId: CHAT, texto: "a".repeat(TEXTO_MAXIMO) }).texto.length, TEXTO_MAXIMO);
  assert.deepEqual(
    lerPedido({ acao: "enviar", chatId: CHAT, texto: "  Bom dia!\r\nPode vir às 15h.\r  ", limite: 3 }),
    { acao: "enviar", chatId: CHAT, texto: "Bom dia!\nPode vir às 15h." }
  );
});

test("lista: o painel recebe so os campos conhecidos, com tamanho limitado", () => {
  const r = limparConversas({
    conversas: [
      { id: CHAT, nome: "Maria", telefone: "5535999990000", quando: 1798567200000, ultima: { texto: "Bom dia", origem: "pessoa", extra: 1 }, picture: "https://pps.whatsapp.net/x.jpg", _chat: {} },
      { id: "111111111111111@lid", nome: 12, telefone: "35999990000", quando: "1798567200000", ultima: { texto: "x".repeat(400), origem: "robo" } },
      { id: "120363000000000000@g.us", nome: "Grupo" },
      { id: CHAT.replace("9999", "8888"), nome: "N".repeat(200), quando: -5, ultima: null },
      null,
      "texto"
    ],
    temMais: "sim",
    segredo: "x"
  });
  assert.deepEqual(Object.keys(r), ["conversas", "temMais"]);
  assert.equal(r.temMais, false);
  assert.equal(r.conversas.length, 3);
  assert.deepEqual(r.conversas[0], { id: CHAT, nome: "Maria", telefone: "5535999990000", quando: 1798567200000, ultima: { texto: "Bom dia", origem: "pessoa" } });
  assert.deepEqual(r.conversas[1], { id: "111111111111111@lid", nome: "", telefone: "", quando: 1798567200000, ultima: { texto: "x".repeat(160), origem: "pessoa" } });
  assert.equal(r.conversas[2].nome.length, 80);
  assert.equal(r.conversas[2].quando, 0);
  assert.equal(r.conversas[2].ultima, null);
  assert.deepEqual(limparConversas(null), { conversas: [], temMais: false });
  assert.deepEqual(limparConversas({ conversas: "x", temMais: true }), { conversas: [], temMais: true });
  assert.equal(limparConversas({ conversas: Array.from({ length: 80 }, (_, i) => ({ id: `55359999${String(i).padStart(4, "0")}@c.us` })) }).conversas.length, 50);
});

test("mensagens: so texto, quem escreveu, tipo e situacao conhecidos", () => {
  const r = limparMensagens({
    mensagens: [
      { id: "m1", quando: 1798567200000, origem: "pessoa", tipo: "texto", texto: "oi", situacao: "", media: { url: "http://x" }, _data: {} },
      { id: "m2", quando: 1798567260000, origem: "sistema", tipo: "áudio", texto: "", situacao: "read" },
      { id: "m3", quando: 1798567320000, origem: "admin", tipo: "<script>", texto: 42, situacao: "lida" },
      { id: "sem-data", quando: 0, origem: "pessoa", tipo: "texto", texto: "x" },
      null
    ],
    temMais: true,
    telefone: "5535999990000",
    pausadoAte: "2026-12-30T18:00:00.000Z",
    saiu: true,
    conversa: "5535999990000"
  });
  assert.deepEqual(Object.keys(r), ["mensagens", "temMais", "telefone", "pausadoAte", "saiu"]);
  assert.deepEqual(r.mensagens, [
    { id: "m1", quando: 1798567200000, origem: "pessoa", tipo: "texto", texto: "oi", situacao: "" },
    { id: "m2", quando: 1798567260000, origem: "sistema", tipo: "áudio", texto: "", situacao: "read" },
    { id: "m3", quando: 1798567320000, origem: "pessoa", tipo: "mídia", texto: "", situacao: "" }
  ]);
  assert.equal(r.temMais, true);
  assert.equal(r.telefone, "5535999990000");
  assert.equal(r.pausadoAte, "2026-12-30T18:00:00.000Z");
  assert.equal(r.saiu, true);

  const vazio = limparMensagens({ mensagens: [], telefone: "chat_x", pausadoAte: "amanha", saiu: "true" });
  assert.deepEqual(vazio, { mensagens: [], temMais: false, telefone: "", pausadoAte: "", saiu: false });
  assert.deepEqual(limparMensagens(undefined), { mensagens: [], temMais: false, telefone: "", pausadoAte: "", saiu: false });
  const muitas = limparMensagens({ mensagens: Array.from({ length: 130 }, (_, i) => ({ id: `m${i}`, quando: 1798567200000 + i, texto: "x".repeat(5000) })) });
  assert.equal(muitas.mensagens.length, 100);
  assert.equal(muitas.mensagens[99].id, "m129", "ficam as mais novas");
  assert.equal(muitas.mensagens[0].texto.length, 4000);
});

test("servico: manda ao fluxo so os campos da acao, com o token no cabecalho", async () => {
  const lista = n8nFalso(200, { conversas: [{ id: CHAT, nome: "Maria", quando: 1798567200000 }], temMais: false });
  const r = await lista.servico.atender(CONFIG, lerPedido({ acao: "conversas", limite: 20 }));
  assert.equal(r.conversas.length, 1);
  assert.deepEqual(lista.pedidos, [{
    url: CONFIG.webhookUrl,
    metodo: "POST",
    cabecalhos: { "Content-Type": "application/json", "X-Cin-Token": CONFIG.token },
    corpo: { acao: "conversas", limite: 20, pulo: 0 }
  }]);

  const conversa = n8nFalso(200, { mensagens: [{ id: "m1", quando: 1798567200000, origem: "pessoa", tipo: "texto", texto: "oi" }], telefone: "5535999990000" });
  const m = await conversa.servico.atender(CONFIG, lerPedido({ acao: "mensagens", chatId: CHAT, comAgenda: true }));
  assert.equal(m.mensagens[0].texto, "oi");
  assert.deepEqual(conversa.pedidos[0].corpo, { acao: "mensagens", chatId: CHAT, limite: 50, pulo: 0 }, "comAgenda nao vai ao n8n");

  const envio = n8nFalso(200, { enviado: true, mensagemId: "true_553599990000@c.us_3EB0", pausadoAte: "2026-12-30T18:00:00.000Z" });
  const e = await envio.servico.atender(CONFIG, lerPedido({ acao: "enviar", chatId: CHAT, texto: " Pode vir. " }));
  assert.deepEqual(e, { enviado: true, mensagemId: "true_553599990000@c.us_3EB0", pausadoAte: "2026-12-30T18:00:00.000Z" });
  assert.deepEqual(envio.pedidos[0].corpo, { acao: "enviar", chatId: CHAT, texto: "Pode vir." });

  const volta = n8nFalso(200, { ok: true });
  assert.deepEqual(await volta.servico.atender(CONFIG, lerPedido({ acao: "retomar", chatId: CHAT })), { ok: true });
  assert.deepEqual(volta.pedidos[0].corpo, { acao: "retomar", chatId: CHAT });
});

test("servico: sem confirmacao do fluxo, o envio nao e dado como feito", async () => {
  await recusa(n8nFalso(200, { enviado: false }).servico.atender(CONFIG, lerPedido({ acao: "enviar", chatId: CHAT, texto: "oi" })), "unavailable", "whatsapp");
  await recusa(n8nFalso(200, {}).servico.atender(CONFIG, lerPedido({ acao: "enviar", chatId: CHAT, texto: "oi" })), "unavailable", "whatsapp");
  await recusa(n8nFalso(200, { ok: "true" }).servico.atender(CONFIG, lerPedido({ acao: "retomar", chatId: CHAT })), "unavailable", "whatsapp");
  // Enviou, mas a pausa do robo nao foi gravada: o painel recebe pausadoAte vazio e avisa.
  const semPausa = await n8nFalso(200, { enviado: true, mensagemId: "x", pausadoAte: "" }).servico.atender(CONFIG, lerPedido({ acao: "enviar", chatId: CHAT, texto: "oi" }));
  assert.equal(semPausa.pausadoAte, "");
});

test("servico: cada recusa do fluxo vira um motivo que o painel sabe explicar", async () => {
  const pedido = lerPedido({ acao: "enviar", chatId: CHAT, texto: "oi" });
  await recusa(n8nFalso(409, { erro: "sem_conversa" }).servico.atender(CONFIG, pedido), "failed-precondition", "sem_conversa");
  await recusa(n8nFalso(400, { erro: "texto_invalido" }).servico.atender(CONFIG, pedido), "invalid-argument", "pedido");
  await recusa(n8nFalso(401, { erro: "nao_autorizado" }).servico.atender(CONFIG, pedido), "internal", "configuracao");
  await recusa(n8nFalso(502, { erro: "waha", detalhe: "500 - sessao parada" }).servico.atender(CONFIG, pedido), "unavailable", "whatsapp");
  await recusa(n8nFalso(404, { message: "webhook not registered" }).servico.atender(CONFIG, pedido), "unavailable", "sem_resposta");
  await recusa(n8nFalso(200, "nao-json").servico.atender(CONFIG, pedido), "unavailable", "sem_resposta");
  await recusa(n8nFalso(200, [{ conversas: [] }]).servico.atender(CONFIG, lerPedido({ acao: "conversas" })), "unavailable", "sem_resposta");
  const caido = criarServicoConversas({ fetchImpl: async () => { throw new TypeError("fetch failed"); } });
  await recusa(caido.atender(CONFIG, pedido), "unavailable", "sem_resposta");
});

test("servico: desiste quando o fluxo demora, sem deixar o painel esperando", async () => {
  const lento = criarServicoConversas({
    tempoMs: 30,
    fetchImpl: (url, opcoes) => new Promise((_, rejeitar) => {
      opcoes.signal.addEventListener("abort", () => rejeitar(Object.assign(new Error("aborted"), { name: "AbortError" })));
    })
  });
  await recusa(lento.atender(CONFIG, lerPedido({ acao: "conversas" })), "unavailable", "sem_resposta");
});

test("servico: sem endereco https ou sem token, nada sai do servidor", async () => {
  const { servico, pedidos } = n8nFalso(200, { conversas: [] });
  const pedido = lerPedido({ acao: "conversas" });
  for (const config of [
    {}, null,
    { webhookUrl: "http://n8n.exemplo.test/webhook/x", token: CONFIG.token },
    { webhookUrl: "", token: CONFIG.token },
    { webhookUrl: CONFIG.webhookUrl, token: "curto" },
    { webhookUrl: CONFIG.webhookUrl, token: `${"t".repeat(40)}\nX-Outro: 1` }
  ]) {
    await recusa(servico.atender(config, pedido), "internal", "configuracao");
  }
  assert.equal(pedidos.length, 0);
});

test("nenhuma mensagem de erro carrega o token nem o texto da conversa", async () => {
  const pedido = lerPedido({ acao: "enviar", chatId: CHAT, texto: "meu CPF é 123.456.789-09" });
  for (const [status, corpo] of [[502, { erro: "waha", detalhe: "x".repeat(900) }], [400, { erro: "y".repeat(900) }], [500, {}], [409, {}]]) {
    await assert.rejects(n8nFalso(status, corpo).servico.atender(CONFIG, pedido), (erro) => {
      assert.ok(erro.message.length <= 220, erro.message.length);
      assert.ok(!erro.message.includes(CONFIG.token));
      assert.ok(!erro.message.includes("123.456"));
      return true;
    });
  }
});

test("registro do painel: so o final do numero", () => {
  assert.equal(conversaNoRegistro("553599990000@c.us"), "WhatsApp final 0000");
  assert.equal(conversaNoRegistro("111111111112345@lid"), "WhatsApp final 2345");
  assert.equal(conversaNoRegistro(""), "WhatsApp");
  assert.equal(conversaNoRegistro(null), "WhatsApp");
});

test("servico: endereco local so e aceito no emulador, e so 127.0.0.1 ou localhost", async () => {
  const pedido = lerPedido({ acao: "conversas" });
  const local = { webhookUrl: "http://127.0.0.1:5053/webhook/cin-whatsapp-conversas", token: CONFIG.token };
  const pedidos = [];
  const fetchImpl = async (url) => { pedidos.push(url); return { status: 200, json: async () => ({ conversas: [] }) }; };

  await recusa(criarServicoConversas({ fetchImpl }).atender(local, pedido), "internal", "configuracao");
  assert.equal(pedidos.length, 0);

  const noEmulador = criarServicoConversas({ fetchImpl, aceitarLocal: true });
  assert.deepEqual(await noEmulador.atender(local, pedido), { conversas: [], temMais: false });
  assert.deepEqual(await noEmulador.atender({ ...local, webhookUrl: "http://localhost:5053/x" }, pedido), { conversas: [], temMais: false });
  assert.equal(pedidos.length, 2);
  for (const webhookUrl of [
    "http://10.0.0.5:5053/x", "http://127.0.0.1.exemplo.test:5053/x", "http://localhost.exemplo.test:80/x",
    "http://127.0.0.1/x", "http://usuario@127.0.0.1:5053/x", "ftp://127.0.0.1:5053/x"
  ]) {
    await recusa(noEmulador.atender({ ...local, webhookUrl }, pedido), "internal", "configuracao");
  }
  assert.equal(pedidos.length, 2);
});

test("agenda da conversa: so o que a tela mostra, e nada quando nao deu para saber", () => {
  assert.deepEqual(
    agendaDaConversa({ ok: true, situacao: "agendado", dataISO: "2027-01-04", hora: "09:00", quando: "segunda, 4 de janeiro, às 9h", primeiroNome: "Maria", podeCancelar: true, quantos: 1 }),
    { situacao: "agendado", quando: "segunda, 4 de janeiro, às 9h", primeiroNome: "Maria", quantos: 1 }
  );
  // Dois horarios no mesmo celular: a lista com os nomes nao vai ao painel.
  const dois = agendaDaConversa({ ok: true, situacao: "agendado", quando: "segunda", primeiroNome: "Maria", quantos: 2, lista: [{ primeiroNome: "Maria" }, { primeiroNome: "Jose" }] });
  assert.equal(dois.quantos, 2);
  assert.equal(dois.lista, undefined);
  for (const situacao of ["passou", "atendido", "faltou", "cancelado"]) {
    assert.equal(agendaDaConversa({ ok: true, situacao, quando: "x", primeiroNome: "y", quantos: 0 }).situacao, situacao);
  }
  assert.deepEqual(agendaDaConversa({ ok: false, motivo: "nao_encontrado" }), { situacao: "nenhum" });
  for (const ruim of [null, undefined, "texto", {}, { ok: false, motivo: "erro" }, { ok: true, situacao: "inventada" }, { ok: "true", situacao: "agendado" }]) {
    assert.equal(agendaDaConversa(ruim), null, JSON.stringify(ruim));
  }
  const cortado = agendaDaConversa({ ok: true, situacao: "agendado", quando: "q".repeat(500), primeiroNome: "n".repeat(500), quantos: 99 });
  assert.equal(cortado.quando.length, 80);
  assert.equal(cortado.primeiroNome.length, 40);
  assert.equal(cortado.quantos, 9);
});

test("teto de leituras: conta por pessoa, libera quando a janela passa e nao cresce sem fim", () => {
  let relogio = 1000;
  const passa = criarTetoEmMemoria({ limite: 3, janelaMs: 60000, agora: () => relogio, maximoDeChaves: 2 });
  assert.deepEqual([passa("a"), passa("a"), passa("a"), passa("a")], [true, true, true, false]);
  assert.equal(passa("b"), true, "o teto de uma pessoa nao segura a outra");
  relogio += 59999;
  assert.equal(passa("a"), false);
  relogio += 2;
  assert.equal(passa("a"), true, "passada a janela, volta a passar");

  // Com mais pessoas do que cabe, sai a que nao aparece ha mais tempo.
  assert.equal(passa("c"), true);
  relogio += 1;
  assert.deepEqual([passa("b"), passa("b"), passa("b")], [true, true, true], "b foi esquecida e recomeca do zero");
});
