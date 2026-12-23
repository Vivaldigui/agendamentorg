"use strict";

// Consultar e cancelar no site. Ate dezembro de 2026 a tela pedia o telefone a
// quem nao achasse o codigo, e o servidor so aceita o codigo: a pessoa tentava,
// recebia "nao encontrado" e nao tinha como saber por que.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const site = fs.readFileSync(path.resolve(__dirname, "..", "public", "index.html"), "utf8");

function extrairFuncao(nome) {
  let inicio = site.indexOf(`function ${nome}(`);
  assert.notEqual(inicio, -1, `Funcao ${nome} nao encontrada.`);
  let nivel = 0;
  for (let i = site.indexOf("{", site.indexOf(")", inicio)); i < site.length; i++) {
    if (site[i] === "{") nivel++;
    if (site[i] === "}" && --nivel === 0) {
      if (site.slice(inicio - 6, inicio) === "async ") inicio -= 6;
      return site.slice(inicio, i + 1);
    }
  }
  throw new Error(`Fim de ${nome} nao encontrado.`);
}

// Monta a funcao real com os nomes que ela espera encontrar na pagina.
function montar(nome, ambiente = {}, outras = []) {
  const chaves = Object.keys(ambiente);
  return new Function(...chaves, [...outras.map(extrairFuncao), extrairFuncao(nome), `return ${nome};`].join("\n"))(
    ...chaves.map((chave) => ambiente[chave])
  );
}

function pagina(ids) {
  const campos = Object.fromEntries(ids.map((id) => [id, { value: "", innerHTML: "", style: {}, disabled: false }]));
  return { campos, document: { getElementById: (id) => campos[id] || null } };
}

const TEXTO_SEGURO = (valor) => String(valor || "");
const FALHA = ["codigoErroFunctions", "explicarFalhaLocalizar"];

// ---------------------------------------------------------------- formato do codigo
test("o codigo vale do jeito que a pessoa copiou ou digitou", () => {
  const normalizar = montar("normalizarCodigoComprovante");
  for (const digitado of [
    "CIN-7K2M9QXA", "cin-7k2m9qxa", "CIN 7K2M9QXA", "cin7k2m9qxa", "7K2M9QXA", " 7k2m 9qxa ",
    "CIN – 7K2M9QXA", "Código: CIN-7K2M9QXA", "*CIN-7K2M9QXA*", "código CIN-7K2M9QXA às 09:20"
  ]) assert.equal(normalizar(digitado), "CIN-7K2M9QXA", digitado);
});

test("o que nao e codigo vai como foi digitado", () => {
  const normalizar = montar("normalizarCodigoComprovante");
  assert.equal(normalizar(" (35) 99999-1234 "), "(35) 99999-1234");
  assert.equal(normalizar("35040397"), "35040397", "Oito numeros sao telefone, nao codigo.");
  assert.equal(normalizar("CIN-7K2M"), "CIN-7K2M");
  assert.equal(normalizar(""), "");
  assert.equal(normalizar(undefined), "");
});

// ---------------------------------------------------------------- preenchimento
function preencher(codigos, inicial = {}) {
  const { campos, document } = pagina(["cons-fator", "cancelar-fator"]);
  for (const [id, valor] of Object.entries(inicial)) campos[id].value = valor;
  let guardado = null;
  const rodar = new Function("document", "lerAgendamentoLocal",
    `let codigoPreenchidoPeloSite = ""; ${extrairFuncao("preencherCodigoSalvo")}; return preencherCodigoSalvo;`
  )(document, () => guardado);
  for (const codigo of codigos) {
    guardado = codigo ? { protocolo: codigo } : null;
    rodar();
  }
  return [campos["cons-fator"].value, campos["cancelar-fator"].value];
}

test("o codigo guardado no aparelho entra sozinho nos dois formularios", () => {
  assert.deepEqual(preencher(["CIN-AAAA1111"]), ["CIN-AAAA1111", "CIN-AAAA1111"]);
  assert.deepEqual(preencher([null]), ["", ""]);
});

test("o codigo que a pessoa digitou nao e trocado", () => {
  assert.deepEqual(preencher(["CIN-AAAA1111"], { "cons-fator": "CIN-ZZZZ9999" }), ["CIN-ZZZZ9999", "CIN-AAAA1111"]);
});

test("um agendamento novo troca o codigo que o site tinha posto; esquecer limpa", () => {
  assert.deepEqual(preencher(["CIN-AAAA1111", "CIN-BBBB2222"]), ["CIN-BBBB2222", "CIN-BBBB2222"]);
  assert.deepEqual(preencher(["CIN-AAAA1111", null]), ["", ""]);
  assert.match(extrairFuncao("esquecerAgendamentoNesteAparelho"), /esquecerAgendamentoLocal\(\);[\s\S]*preencherCodigoSalvo\(\);/);
});

test("da consulta para o cancelamento vai o codigo consultado, nao o ultimo do aparelho", () => {
  const { campos, document } = pagina(["cons-cpf", "cons-nasc", "cons-fator", "cancelar-cpf", "cancelar-nasc", "cancelar-fator"]);
  Object.assign(campos["cons-cpf"], { value: "123.456.789-09" });
  Object.assign(campos["cons-nasc"], { value: "01/01/1980" });
  Object.assign(campos["cons-fator"], { value: "CIN-ZZZZ9999" });
  // Abrir a aba poe no campo o codigo do ultimo agendamento feito no aparelho.
  montar("irCancelarComDadosConsulta", {
    document, abrirAbaCancelar: () => { campos["cancelar-fator"].value = "CIN-AAAA1111"; }
  })();
  assert.deepEqual(
    ["cancelar-cpf", "cancelar-nasc", "cancelar-fator"].map((id) => campos[id].value),
    ["123.456.789-09", "01/01/1980", "CIN-ZZZZ9999"]
  );
});

// ---------------------------------------------------------------- o que a pessoa le quando nao acha
function falha(codigo, acao = "consultar", fator = "CIN-7K2M9QXA", mensagem = "Texto cru do servidor") {
  const html = montar("htmlFalhaLocalizar", { textoSeguro: TEXTO_SEGURO }, FALHA)(
    Object.assign(new Error(mensagem), { code: `functions/${codigo}` }), acao, fator
  );
  assert.match(html, /role="alert"/);
  assert.doesNotMatch(html, /Texto cru do servidor/, codigo);
  return html;
}

test("nao encontrado: ensina a conferir e, na consulta, onde ver a entrega", () => {
  const html = falha("not-found");
  assert.match(html, /Nenhum agendamento encontrado/);
  assert.match(html, /Confira o código, o CPF e a data de nascimento/);
  assert.match(html, /href="https:\/\/cidadao\.mg\.gov\.br\/"/);
  assert.doesNotMatch(falha("not-found", "cancelar"), /cidadao\.mg/);
});

test("quem digitou o telefone fica sabendo que faltou o codigo", () => {
  assert.match(falha("not-found", "consultar", "(35) 99999-1234"), /você digitou só números[\s\S]*começa com CIN-/);
  assert.doesNotMatch(falha("not-found", "consultar", "CIN-7K2M9QXA"), /só números/);
});

test("cada falha do servidor vira uma orientacao com acento", () => {
  assert.match(falha("failed-precondition"), /O horário deste agendamento já passou/);
  assert.match(falha("failed-precondition", "cancelar"), /Não dá mais para cancelar pelo site/);
  assert.match(falha("invalid-argument"), /CPF ou data de nascimento incorretos/);
  assert.match(falha("resource-exhausted"), /Aguarde alguns minutos/);
  assert.match(falha("permission-denied"), /Não foi possível verificar a segurança[\s\S]*Recarregue a página/);
  assert.match(falha("unavailable"), /O servidor está demorando para responder/);
  assert.match(falha("internal", "consultar", "CIN-7K2M9QXA", "INTERNAL"), /Não foi possível consultar agora/);
});

// ---------------------------------------------------------------- consulta de ponta a ponta
async function consultar(responder) {
  const { campos, document } = pagina(["cons-cpf", "cons-nasc", "cons-fator", "resultado-consulta", "btnConsultar"]);
  campos["cons-cpf"].value = "123.456.789-09";
  campos["cons-nasc"].value = "01/01/1980";
  campos["cons-fator"].value = "cin 7k2m9qxa";
  campos.btnConsultar.innerHTML = "Buscar Meu Horário";
  const enviados = [];
  await montar("consultarAgendamento", {
    document, textoSeguro: TEXTO_SEGURO, aviso: () => {}, AVISO_SEM_CODIGO: "", HTML_LOADING: "", MAPS_CAMARA: "",
    ultimaConsultaAgendamento: null, converterDataISO: () => "1980-01-01", erroTransiente: () => false,
    tentarRefreshAppCheck: async () => {}, console: { warn() {} },
    chamarFuncao: async (nome, dados) => { enviados.push([nome, dados]); return responder(); }
  }, [...FALHA, "htmlFalhaLocalizar", "normalizarCodigoComprovante"])();
  return { campos, enviados };
}

test("achou: mostra o horario, corrige o codigo no campo e devolve o botao", async () => {
  const { campos, enviados } = await consultar(() => ({
    data: { agendamento: { nome: "Pessoa Teste", dataBR: "08/01/2027", hora: "09:20", protocolo: "CIN-7K2M9QXA" } }
  }));
  assert.deepEqual(enviados, [["consultarAgendamentoCidadao", {
    cpf: "123.456.789-09", nascimento: "1980-01-01", fatorExtra: "CIN-7K2M9QXA"
  }]]);
  assert.match(campos["resultado-consulta"].innerHTML, /08\/01\/2027 às 09:20/);
  assert.equal(campos["cons-fator"].value, "CIN-7K2M9QXA");
  // O botao ficava em "BUSCANDO..." depois de achar, e nao dava para consultar outro.
  assert.deepEqual([campos.btnConsultar.disabled, campos.btnConsultar.innerHTML], [false, "Buscar Meu Horário"]);
});

test("nao achou: explica e devolve o botao", async () => {
  const { campos } = await consultar(() => { throw Object.assign(new Error("Nenhum"), { code: "functions/not-found" }); });
  assert.match(campos["resultado-consulta"].innerHTML, /Nenhum agendamento encontrado/);
  assert.deepEqual([campos.btnConsultar.disabled, campos.btnConsultar.innerHTML], [false, "Buscar Meu Horário"]);
});

test("a tela nao pede mais o telefone no lugar do codigo", () => {
  assert.doesNotMatch(site, /informe o telefone do agendamento/i);
  assert.equal(site.split("(começa com CIN-. Está no comprovante e na confirmação que mandamos pelo WhatsApp.)").length - 1, 2);
});
