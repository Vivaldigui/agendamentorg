"use strict";

// Ver e cancelar o horario no site. (O nome do arquivo e de quando a busca
// pedia o codigo do comprovante.)
//
// Ate dezembro de 2026 a tela pedia o telefone a quem nao achasse o codigo, e o
// servidor so aceitava o codigo: a pessoa tentava, recebia "nao encontrado" e
// nao tinha como saber por que. Em 28/12/2026 o codigo saiu do site, a pedido
// do responsavel, e a busca passou a pedir o celular informado ao marcar.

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

// ---------------------------------------------------------------- o celular da busca
test("o site nao guarda o celular nem poe nada sozinho nos campos da busca", () => {
  // O codigo era guardado no aparelho e entrava sozinho nos dois formularios.
  // O celular nao: e dado da pessoa, e ela sabe de cor.
  assert.doesNotMatch(site, /preencherCodigoSalvo|codigoPreenchidoPeloSite|normalizarCodigoComprovante/);
  const guardar = extrairFuncao("guardarAgendamentoLocalmente");
  assert.doesNotMatch(guardar, /telefone|celular|cpf|nome|protocolo/i);
  // Esquecer o horario neste aparelho nao mexe no que a pessoa digitou.
  assert.doesNotMatch(extrairFuncao("esquecerAgendamentoNesteAparelho"), /cons-fator|cancelar-fator/);
  assert.doesNotMatch(extrairFuncao("mostrarLembreteDoAparelho"), /\.value/);
});

test("da consulta para o cancelamento vai o celular consultado, nao o do ultimo horario marcado na pagina", () => {
  const { campos, document } = pagina(["cons-cpf", "cons-nasc", "cons-fator", "cancelar-cpf", "cancelar-nasc", "cancelar-fator"]);
  Object.assign(campos["cons-cpf"], { value: "123.456.789-09" });
  Object.assign(campos["cons-nasc"], { value: "01/01/1980" });
  Object.assign(campos["cons-fator"], { value: "(35) 98888-7777" });
  // Abrir a aba poe no campo o celular do ultimo agendamento feito nesta pagina.
  montar("irCancelarComDadosConsulta", {
    document, abrirAbaCancelar: () => { campos["cancelar-fator"].value = "(35) 99999-1234"; }
  })();
  assert.deepEqual(
    ["cancelar-cpf", "cancelar-nasc", "cancelar-fator"].map((id) => campos[id].value),
    ["123.456.789-09", "01/01/1980", "(35) 98888-7777"]
  );
});

test("quem ja tem horario e toca em Ver meu horário leva os tres dados do passo 1", () => {
  const { campos, document } = pagina(["inp-cpf", "inp-nasc", "inp-tel", "cons-cpf", "cons-nasc", "cons-fator"]);
  Object.assign(campos["inp-cpf"], { value: "123.456.789-09" });
  Object.assign(campos["inp-nasc"], { value: "01/01/1980" });
  Object.assign(campos["inp-tel"], { value: "(35) 99999-1234" });
  let abriu = 0;
  montar("verHorarioComDadosDoPasso1", { document, abrirAbaConsultar: () => { abriu++; } })();
  assert.equal(abriu, 1);
  assert.deepEqual(
    ["cons-cpf", "cons-nasc", "cons-fator"].map((id) => campos[id].value),
    ["123.456.789-09", "01/01/1980", "(35) 99999-1234"]
  );
});

// ---------------------------------------------------------------- o que a pessoa le quando nao acha
function falha(codigo, acao = "consultar", mensagem = "Texto cru do servidor") {
  const html = montar("htmlFalhaLocalizar", { textoSeguro: TEXTO_SEGURO }, FALHA)(
    Object.assign(new Error(mensagem), { code: `functions/${codigo}` }), acao
  );
  assert.match(html, /role="alert"/);
  assert.doesNotMatch(html, /Texto cru do servidor/, codigo);
  return html;
}

test("nao encontrado: ensina a conferir os tres dados e, na consulta, onde ver a entrega", () => {
  const html = falha("not-found");
  assert.match(html, /Nenhum agendamento encontrado/);
  assert.match(html, /Confira o CPF, a data de nascimento e o celular\./);
  // De quem e cada dado: quem marca para um filho ou para a mae erra aqui.
  assert.match(html, /O CPF e a data são de quem vai fazer o RG\. O celular é o que foi informado ao marcar o horário\./);
  assert.match(html, /href="https:\/\/cidadao\.mg\.gov\.br\/"/);
  assert.doesNotMatch(falha("not-found", "cancelar"), /cidadao\.mg/);
  assert.doesNotMatch(html + falha("not-found", "cancelar"), /ódigo|CIN-/);
});

test("nao encontrado e uma resposta so: a tela nao diz qual dos tres dados nao bateu", () => {
  // O servidor responde igual para CPF sem horario e para celular errado. Se a
  // tela distinguisse, confirmaria a quem tenta adivinhar que o CPF tem horario.
  const explicar = montar("explicarFalhaLocalizar", {}, ["codigoErroFunctions"]);
  const erro = (mensagem) => Object.assign(new Error(mensagem), { code: "functions/not-found" });
  assert.deepEqual(explicar(erro("Nenhum agendamento encontrado com os dados informados."), "consultar"),
    explicar(erro("qualquer outro texto"), "consultar"));
  // A funcao nao recebe o que a pessoa digitou: nao tem como comentar o campo.
  assert.match(extrairFuncao("explicarFalhaLocalizar"), /^function explicarFalhaLocalizar\(erroObj, acao\) \{/);
  assert.match(extrairFuncao("htmlFalhaLocalizar"), /^function htmlFalhaLocalizar\(erroObj, acao\) \{/);
});

test("cada falha do servidor vira uma orientacao com acento", () => {
  assert.match(falha("failed-precondition"), /O horário deste agendamento já passou/);
  assert.match(falha("failed-precondition", "cancelar"), /Não dá mais para cancelar pelo site/);
  assert.match(falha("invalid-argument"), /CPF ou data de nascimento incorretos/);
  assert.match(falha("resource-exhausted"), /Aguarde alguns minutos/);
  assert.match(falha("permission-denied"), /Não foi possível verificar a segurança[\s\S]*Recarregue a página/);
  assert.match(falha("unavailable"), /O servidor está demorando para responder/);
  assert.match(falha("internal", "consultar", "INTERNAL"), /Não foi possível consultar agora/);
});

// ---------------------------------------------------------------- consulta de ponta a ponta
async function consultar(responder) {
  const { campos, document } = pagina(["cons-cpf", "cons-nasc", "cons-fator", "resultado-consulta", "falha-consulta", "btnConsultar"]);
  campos["cons-cpf"].value = "123.456.789-09";
  campos["cons-nasc"].value = "01/01/1980";
  campos["cons-fator"].value = " (35) 99999-1234 ";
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
  }, [...FALHA, "htmlFalhaLocalizar", "botaoEmEspera", ...BILHETE, "htmlHorarioAchado"])();
  return { campos, enviados, telas };
}

test("achou: manda o celular como foi digitado, mostra o horario em bilhete e devolve o botao", async () => {
  const { campos, enviados, telas } = await consultar(() => ({
    data: { agendamento: { nome: "Pessoa Teste", dataISO: "2027-01-08", dataBR: "08/01/2027", hora: "09:20", protocolo: "CIN-7K2M9QXA" } }
  }));
  // So os espacos das pontas saem: quem compara os numeros e o servidor.
  assert.deepEqual(enviados, [["consultarAgendamentoCidadao", {
    cpf: "123.456.789-09", nascimento: "1980-01-01", fatorExtra: "(35) 99999-1234"
  }]]);
  // Desde janeiro de 2027 o horario achado e um bilhete, com o dia por extenso.
  const bilhete = campos["resultado-consulta"].innerHTML;
  assert.match(bilhete, /<p class="quando">sexta-feira, 8 de janeiro<\/p><p class="hora-grande">09h20<\/p>/);
  assert.match(bilhete, /Pessoa Teste/);
  // O servidor ainda devolve o protocolo (a recepcao usa); a tela nao mostra.
  assert.doesNotMatch(bilhete, /CIN-7K2M9QXA|ódigo/);
  assert.equal(campos["falha-consulta"].innerHTML, "");
  // O que a pessoa digitou fica como ela digitou.
  assert.equal(campos["cons-fator"].value, " (35) 99999-1234 ");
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
  // O bilhete inteiro tem o canhoto com o nome; nenhum dos dois mostra o codigo.
  const inteiro = htmlBilhete({ nome: "A B", dataISO: "2027-01-07", hora: "15:00", protocolo: "CIN-7K2M9QXA" });
  assert.match(inteiro, /<div class="furo" aria-hidden="true"><\/div><div class="parte"><p><b>A B<\/b><\/p><\/div><\/div>$/);
  assert.doesNotMatch(inteiro, /CIN-7K2M9QXA|rotulo|codigo/);
  // Na decisao de cancelar o bilhete e pequeno: o dia, a hora e de quem e.
  const mini = htmlBilhete({ nome: "A B", dataISO: "2027-01-07", hora: "15:00", protocolo: "CIN-7K2M9QXA" }, { mini: true });
  assert.match(mini, /<div class="bilhete mini">/);
  assert.match(mini, /<b>A B<\/b>Câmara Municipal de Itanhandu/);
  assert.doesNotMatch(mini, /CIN-7K2M9QXA|furo/);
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
    ["fator", "Celular informado ao marcar: digite o número com o DDD"]
  ]);
  assert.deepEqual(errosDaBusca("111.111.111-11", "31/02/1980", "(35) 99999-1234").map((e) => e.texto),
    [erros.cpfInexistente.texto, erros.nascInexistente.texto]);
  assert.deepEqual(errosDaBusca("123.456.789-09", "01/01/1980", "(35) 99999-1234"), []);
  // Celular com 11 digitos ou fixo com 10, com ou sem mascara.
  for (const numero of ["35999991234", "(35) 3504-0397", "35 9 9999 1234"]) {
    assert.deepEqual(errosDaBusca("123.456.789-09", "01/01/1980", numero), [], numero);
  }
  // Numero pela metade, sem DDD ou comprido demais nao vai ao servidor: a
  // resposta seria "nao encontrado", que nao pode dizer que o erro esta nele.
  for (const numero of ["99999-1234", "999991234", "(35) 9999", "+55 35 99999-1234", "CIN-7K2M9QXA", "meu celular"]) {
    assert.deepEqual(errosDaBusca("123.456.789-09", "01/01/1980", numero).map((e) => e.campo), ["fator"], numero);
  }
  // A mensagem do campo diz como corrigir, com exemplo.
  assert.equal(erros.celularDaBusca.texto, "Digite o celular com o DDD. Por exemplo: (35) 99999-0000");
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
async function cancelar(respostas, { agora = 1000, expiraEm = 2000, guardado = { dataISO: "2027-01-08", hora: "15:00" } } = {}) {
  const { campos, document } = pagina(["btnCancelarDeVez", "btnFicar", "falha-decisao"]);
  const achado = {
    ag: { nome: "Pessoa Teste", dataISO: "2027-01-08", hora: "15:00", protocolo: "CIN-7K2M9QXA" },
    token: "a".repeat(64), expiraEm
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
    lerAgendamentoLocal: () => guardado,
    esquecerAgendamentoLocal: () => { fatos.esquecido++; },
    mostrarHorarioCancelado: (ag) => { fatos.cancelado = ag; },
    mostrarPrazoDeCancelarVencido: () => { fatos.vencido++; }
  }, [...FALHA, "htmlFalhaLocalizar", "erroTransiente", "pedidoDeCancelamentoExpirou", "erroDeRedeAoCancelar"])();
  return { campos, achado, fatos };
}

test("cancelou: a vaga volta, o horario guardado sai do aparelho e a tela muda", async () => {
  const { achado, fatos } = await cancelar([]);
  assert.deepEqual(fatos.enviados, [["cancelarAgendamentoCidadao", { token: achado.token }]]);
  assert.deepEqual(fatos.vagaDevolvida, ["2027-01-08", "15:00"]);
  assert.equal(fatos.esquecido, 1);
  assert.equal(fatos.cancelado, achado.ag);
  // O horario de outra pessoa, marcado no mesmo aparelho, fica.
  assert.equal((await cancelar([], { guardado: { dataISO: "2027-01-08", hora: "09:20" } })).fatos.esquecido, 0);
  assert.equal((await cancelar([], { guardado: { dataISO: "2027-01-07", hora: "15:00" } })).fatos.esquecido, 0);
  assert.equal((await cancelar([], { guardado: null })).fatos.esquecido, 0);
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

test("as duas buscas pedem o celular informado ao marcar, com a dica embaixo do nome do campo", () => {
  assert.doesNotMatch(site, /informe o telefone do agendamento/i);
  assert.doesNotMatch(site, /Começa com CIN-/);
  assert.equal(site.split(">Com o DDD. É o número que você deu quando marcou o horário.</span>").length - 1, 2);
  for (const [id, tecla] of [["cons-fator", "search"], ["cancelar-fator", "search"]]) {
    const campo = new RegExp(`<input id="${id}"([^>]*)/>`).exec(site);
    assert.ok(campo, id);
    // Teclado de numeros e mascara de telefone. Cabem 20 caracteres, para o
    // numero colado com +55 entrar inteiro antes de ser arrumado.
    assert.match(campo[1], /type="tel"/, id);
    assert.match(campo[1], /maxlength="20"/, id);
    assert.match(campo[1], /oninput="mascaraCelularDaBusca\(this\)"/, id);
    assert.match(campo[1], /autocomplete="tel"/, id);
    assert.match(campo[1], new RegExp(`enterkeyhint="${tecla}"`), id);
  }
});

test("numero colado com +55 ou com 0 antes do DDD vira o numero do passo 1", () => {
  const mascara = montar("mascaraCelularDaBusca", {}, ["mascaraTel"]);
  const escrever = (valor) => { const campo = { value: valor }; mascara(campo); return campo.value; };
  for (const colado of ["+55 35 99999-1234", "+5535999991234", "5535999991234", "035 99999-1234", "+55 (035) 99999-1234", "35999991234", "(35) 99999-1234"]) {
    assert.equal(escrever(colado), "(35) 99999-1234", colado);
  }
  // DDD 55 existe (Rio Grande do Sul): numero de 11 digitos nao perde o DDD.
  assert.equal(escrever("55999991234"), "(55) 99999-1234");
  assert.equal(escrever("+55 55 99999-1234"), "(55) 99999-1234");
  // Fixo, com 10 digitos, e numero pela metade ficam como foram digitados.
  assert.equal(escrever("3535040397"), "(35) 3504-0397");
  assert.equal(escrever("359"), "(35) 9");
  // Digito a mais nao entra: sobram os 11 primeiros, como no campo do passo 1.
  assert.equal(escrever("359999912349"), "(35) 99999-1234");
  // Digitando de um em um, o numero aparece igual ao do passo 1 a cada tecla.
  const tel = montar("mascaraTel");
  let aqui = "", la = "";
  for (const digito of "35999991234") {
    const a = { value: aqui + digito }; mascara(a); aqui = a.value;
    const b = { value: la + digito }; tel(b); la = b.value;
    assert.equal(aqui, la, digito);
  }
});
