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
  const campos = Object.fromEntries(ids.map((id) => [id, {
    value: "", innerHTML: "", style: {}, disabled: false, setAttribute() {}, removeAttribute() {}
  }]));
  return { campos, document: { getElementById: (id) => campos[id] || null } };
}

const TEXTO_SEGURO = (valor) => String(valor || "");
const FALHA = ["codigoErroFunctions", "explicarFalhaLocalizar"];
// O que o bilhete de um horario achado usa para escrever o dia e a hora.
const BILHETE = ["dataFalada", "diaEMes", "diaLongo", "horaFalada", "htmlBilhete"];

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
  const { campos, document } = pagina(["cons-cpf", "cons-nasc", "cons-fator", "resultado-consulta", "falha-consulta", "btnConsultar"]);
  campos["cons-cpf"].value = "123.456.789-09";
  campos["cons-nasc"].value = "01/01/1980";
  campos["cons-fator"].value = "cin 7k2m9qxa";
  campos.btnConsultar.innerHTML = "Procurar meu horário";
  const enviados = [];
  const telas = [];
  await montar("consultarAgendamento", {
    document, textoSeguro: TEXTO_SEGURO, MAPS_CAMARA: "", ultimaConsultaAgendamento: null,
    converterDataISO: () => "1980-01-01", erroTransiente: () => false,
    tentarRefreshAppCheck: async () => {}, console: { warn() {} },
    // A validacao dos campos tem o teste dela, mais abaixo.
    buscaValida: () => true, nomearAba: () => {},
    mostrarResultadoDaBusca: (...argumentos) => telas.push(argumentos),
    chamarFuncao: async (nome, dados) => { enviados.push([nome, dados]); return responder(); }
  }, [...FALHA, "htmlFalhaLocalizar", "normalizarCodigoComprovante", "botaoEmEspera", ...BILHETE, "htmlHorarioAchado"])();
  return { campos, enviados, telas };
}

test("achou: mostra o horario em bilhete, corrige o codigo no campo e devolve o botao", async () => {
  const { campos, enviados, telas } = await consultar(() => ({
    data: { agendamento: { nome: "Pessoa Teste", dataISO: "2027-01-08", dataBR: "08/01/2027", hora: "09:20", protocolo: "CIN-7K2M9QXA" } }
  }));
  assert.deepEqual(enviados, [["consultarAgendamentoCidadao", {
    cpf: "123.456.789-09", nascimento: "1980-01-01", fatorExtra: "CIN-7K2M9QXA"
  }]]);
  // Desde janeiro de 2027 o horario achado e um bilhete, com o dia por extenso.
  const bilhete = campos["resultado-consulta"].innerHTML;
  assert.match(bilhete, /<p class="quando">sexta-feira, 8 de janeiro<\/p><p class="hora-grande">09h20<\/p>/);
  assert.match(bilhete, /Pessoa Teste/);
  assert.match(bilhete, /Código do comprovante<\/p><p class="codigo"><b>CIN-7K2M9QXA<\/b>/);
  assert.equal(campos["falha-consulta"].innerHTML, "");
  assert.equal(campos["cons-fator"].value, "CIN-7K2M9QXA");
  // O botao ficava em "BUSCANDO..." depois de achar, e nao dava para consultar outro.
  assert.deepEqual([campos.btnConsultar.disabled, campos.btnConsultar.innerHTML], [false, "Procurar meu horário"]);
  // A busca sai da tela e o foco vai para o titulo do horario achado.
  assert.deepEqual(telas, [["secao-consultar", true, "titulo-achado"]]);
});

test("nao achou: explica no alto da busca e devolve o botao", async () => {
  const { campos, telas } = await consultar(() => { throw Object.assign(new Error("Nenhum"), { code: "functions/not-found" }); });
  assert.match(campos["falha-consulta"].innerHTML, /Nenhum agendamento encontrado/);
  assert.equal(campos["resultado-consulta"].innerHTML, "");
  assert.deepEqual([campos.btnConsultar.disabled, campos.btnConsultar.innerHTML], [false, "Procurar meu horário"]);
  assert.deepEqual(telas, [["secao-consultar", false, "falha-consulta"]]);
});

test("o bilhete escreve o dia por extenso e, sem a data do servidor, a data como veio", () => {
  const htmlBilhete = montar("htmlBilhete", { textoSeguro: TEXTO_SEGURO }, BILHETE.slice(0, -1));
  assert.match(htmlBilhete({ nome: "A B", dataISO: "2027-01-07", hora: "15:00" }), /<p class="quando">quinta-feira, 7 de janeiro<\/p><p class="hora-grande">15h<\/p>/);
  assert.match(htmlBilhete({ nome: "A B", dataBR: "07/01/2027", hora: "15:30" }), /<p class="quando">07\/01\/2027<\/p><p class="hora-grande">15h30<\/p>/);
  // Na decisao de cancelar o bilhete e pequeno: o dia, a hora e de quem e, sem o codigo.
  const mini = htmlBilhete({ nome: "A B", dataISO: "2027-01-07", hora: "15:00", protocolo: "CIN-7K2M9QXA" }, { mini: true });
  assert.match(mini, /<div class="bilhete mini">/);
  assert.match(mini, /<b>A B<\/b>Câmara Municipal de Itanhandu/);
  assert.doesNotMatch(mini, /CIN-7K2M9QXA/);
});

// ---------------------------------------------------------------- o que falta corrigir antes de procurar
function validacaoDaBusca() {
  const erros = new Function(`return ${/const ERROS_DOS_DADOS = (\{[\s\S]*?\n    \});/.exec(site)[1]};`)();
  const errosDaBusca = new Function("ERROS_DOS_DADOS", "hojeISO",
    [...["limparCPF", "cpfValido", "dataISOValida", "converterDataISO", "erroDoNascimento", "errosDaBusca"].map(extrairFuncao),
      "return errosDaBusca;"].join("\n")
  )(erros, () => "2027-01-04");
  return { erros, errosDaBusca };
}

test("campo errado nao vai ao servidor: a busca diz o que corrigir, na ordem da tela", () => {
  const { erros, errosDaBusca } = validacaoDaBusca();
  assert.deepEqual(errosDaBusca("", "", "").map((e) => [e.campo, e.resumo]), [
    ["cpf", "CPF: digite os 11 números"],
    ["nasc", "Data de nascimento: digite dia, mês e ano"],
    ["fator", "Código do comprovante: digite o código"]
  ]);
  assert.deepEqual(errosDaBusca("111.111.111-11", "31/02/1980", "CIN-7K2M9QXA").map((e) => e.texto),
    [erros.cpfInexistente.texto, erros.nascInexistente.texto]);
  assert.deepEqual(errosDaBusca("123.456.789-09", "01/01/1980", "CIN-7K2M9QXA"), []);
  // Agendamento antigo, de antes do codigo, abre com o telefone: o formato do
  // codigo nao e exigido aqui, e quem responde e o servidor.
  assert.deepEqual(errosDaBusca("123.456.789-09", "01/01/1980", "(35) 99999-1234"), []);
  // As duas buscas validam antes de chamar o servidor, sem janela de aviso.
  for (const [funcao, acao] of [["consultarAgendamento", "consultar"], ["buscarParaCancelar", "cancelar"]]) {
    const corpo = extrairFuncao(funcao);
    const valida = corpo.indexOf(`if (!buscaValida("${acao}")) return;`);
    assert.ok(valida > 0 && valida < corpo.indexOf("chamarFuncao("), funcao);
    assert.doesNotMatch(corpo, /\baviso\(/, funcao);
  }
});

// ---------------------------------------------------------------- cancelar: a decisao e uma pagina
test("a decisao de cancelar mostra o horario e dois botoes; so o vermelho cancela", () => {
  const decisao = extrairFuncao("mostrarDecisaoDeCancelar");
  assert.match(decisao, /<h2 class="titulo foco-etapa" id="titulo-decisao" tabindex="-1">Cancelar este horário\?<\/h2>/);
  assert.match(decisao, /class="btn-principal cinza" id="btnFicar" onclick="ficarComMeuHorario\(\)">Ficar com meu horário<\/button>\s*<button type="button" class="btn-principal vermelho" id="btnCancelarDeVez" onclick="cancelarDeVez\(\)">Cancelar meu horário<\/button>/);
  // Achar o horario nao cancela nada: o envio do cancelamento so existe no botao vermelho.
  assert.equal(extrairFuncao("buscarParaCancelar").includes("cancelarAgendamentoCidadao"), false);
  assert.equal(extrairFuncao("ficarComMeuHorario").includes("chamarFuncao"), false);
  assert.equal(site.split('chamarFuncao("cancelarAgendamentoCidadao"').length - 1, 1);
  // Nao ha mais janela "Deseja realmente cancelar?" por cima da pagina.
  assert.doesNotMatch(site, /Deseja realmente cancelar/);
  // O prazo vem do servidor e e contado pelo relogio dele.
  assert.match(decisao, /achado\.expiraEm - agoraServidorMs\(\)/);
  // O Voltar da decisao e o mesmo que ficar com o horario.
  assert.match(extrairFuncao("voltarDaConsulta"), /if \(cancelando && cancelamentoAchado\) \{ ficarComMeuHorario\(\); return; \}/);
});

const EXPIRADA = "Solicitacao de cancelamento expirada. Localize o agendamento novamente.";

// respostas: uma por envio, na ordem. ["codigo", "mensagem"] falha; sem item, o servidor cancela.
async function cancelar(respostas, { agora = 1000, expiraEm = 2000, guardado = "CIN-7K2M9QXA" } = {}) {
  const { campos, document } = pagina(["btnCancelarDeVez", "btnFicar", "falha-decisao"]);
  const achado = {
    ag: { nome: "Pessoa Teste", dataISO: "2027-01-08", hora: "15:00", protocolo: "CIN-7K2M9QXA" },
    token: "a".repeat(64), expiraEm, fator: "CIN-7K2M9QXA"
  };
  const fatos = { enviados: [], cancelado: null, vencido: 0, esquecido: 0, vagaDevolvida: null };
  const fila = [...respostas];
  await montar("cancelarDeVez", {
    document, cancelamentoAchado: achado, timerDoCancelamento: null, textoSeguro: TEXTO_SEGURO,
    agoraServidorMs: () => agora, console: { warn() {} }, window: { scrollTo() {} }, focarConteudo: () => {},
    // A espera entre as tentativas nao atrasa o teste.
    setTimeout: (fn) => fn(), clearTimeout: () => {},
    botaoEmEspera: (btn) => { btn.disabled = true; return () => { btn.disabled = false; }; },
    chamarFuncao: async (nome, dados) => {
      fatos.enviados.push([nome, dados]);
      const falha = fila.shift();
      if (falha) throw Object.assign(new Error(falha[1] || falha[0]), { code: `functions/${falha[0]}` });
      return { data: { cancelado: true } };
    },
    desmarcarSlotIndisponivelLocalmente: (dataISO, hora) => { fatos.vagaDevolvida = [dataISO, hora]; },
    lerAgendamentoLocal: () => (guardado ? { protocolo: guardado } : null),
    esquecerAgendamentoLocal: () => { fatos.esquecido++; },
    mostrarHorarioCancelado: (ag) => { fatos.cancelado = ag; },
    mostrarPrazoDeCancelarVencido: () => { fatos.vencido++; }
  }, [...FALHA, "htmlFalhaLocalizar", "erroTransiente", "pedidoDeCancelamentoExpirou", "erroDeRedeAoCancelar"])();
  return { campos, achado, fatos };
}

test("cancelou: a vaga volta, o codigo guardado sai do aparelho e a tela muda", async () => {
  const { achado, fatos } = await cancelar([]);
  assert.deepEqual(fatos.enviados, [["cancelarAgendamentoCidadao", { token: achado.token }]]);
  assert.deepEqual(fatos.vagaDevolvida, ["2027-01-08", "15:00"]);
  assert.equal(fatos.esquecido, 1);
  assert.equal(fatos.cancelado, achado.ag);
  // O codigo de outro agendamento, guardado no mesmo aparelho, fica.
  assert.equal((await cancelar([], { guardado: "CIN-OUTRO999" })).fatos.esquecido, 0);
});

test("prazo vencido no relogio do servidor: nada e enviado", async () => {
  const { fatos } = await cancelar([], { agora: 2000, expiraEm: 2000 });
  assert.deepEqual([fatos.enviados.length, fatos.vencido, fatos.cancelado], [0, 1, null]);
});

test("o servidor diz que o pedido expirou: nao repete e nao cancela", async () => {
  const { fatos } = await cancelar([["deadline-exceeded", EXPIRADA]]);
  assert.deepEqual([fatos.enviados.length, fatos.vencido, fatos.cancelado, fatos.esquecido], [1, 1, null, 0]);
  const semFalhaAntes = (await cancelar([["not-found", EXPIRADA]])).fatos;
  assert.deepEqual([semFalhaAntes.enviados.length, semFalhaAntes.vencido, semFalhaAntes.cancelado], [1, 1, null]);
});

test("a internet cai depois de o servidor cancelar: a repeticao reconhece que valeu", async () => {
  // O servidor apaga o pedido na mesma transacao em que cancela. "Pedido nao
  // encontrado" logo depois de uma falha de rede, com o prazo ainda valendo,
  // so pode ser o envio anterior que deu certo.
  const { achado, fatos } = await cancelar([["unavailable"], ["not-found", EXPIRADA]]);
  assert.deepEqual(fatos.enviados.map(([, dados]) => dados.token), [achado.token, achado.token]);
  assert.equal(fatos.cancelado, achado.ag);
  assert.deepEqual([fatos.esquecido, fatos.vencido], [1, 0]);
  // Com o prazo vencido essa conclusao nao vale: o pedido pode ter sido apagado por velhice.
  const vencendo = (await cancelar([["unavailable"], ["not-found", EXPIRADA]], { agora: 1000, expiraEm: 1000.5 })).fatos;
  assert.equal(vencendo.enviados.length, 2);
});

test("a internet cai duas vezes: a tela nao diz que cancelou nem que nao cancelou", async () => {
  // deadline-exceeded sem o texto do servidor e so a internet que nao respondeu a tempo.
  const { campos, achado, fatos } = await cancelar([["unavailable"], ["deadline-exceeded", "deadline-exceeded"]]);
  assert.equal(fatos.enviados.length, 2);
  assert.match(campos["falha-decisao"].innerHTML, /Não sabemos se o horário foi cancelado/);
  assert.match(campos["falha-decisao"].innerHTML, /o site confere o mesmo pedido/);
  assert.deepEqual([fatos.cancelado, fatos.esquecido, fatos.vencido, achado.incerto], [null, 0, 0, true]);
  // Os dois botoes voltam: a pessoa pode conferir de novo ou ficar com o horario.
  assert.deepEqual([campos.btnCancelarDeVez.disabled, campos.btnFicar.disabled], [false, false]);
});

test("a tela nao pede mais o telefone no lugar do codigo", () => {
  assert.doesNotMatch(site, /informe o telefone do agendamento/i);
  // A dica fica embaixo do nome do campo, nos dois formularios.
  assert.equal(site.split(">Começa com CIN-. Está no comprovante e na confirmação que mandamos pelo WhatsApp.</span>").length - 1, 2);
});
