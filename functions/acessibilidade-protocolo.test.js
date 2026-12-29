"use strict";

// Erros de campo acessiveis e o que fica guardado no aparelho (auditoria de
// 16/10/2026, UX-01 e UX-02).
//
// UX-01: o erro so mudava a cor e mostrava a mensagem; o leitor de tela ouvia
// "corrija os campos em destaque" sem saber quais. UX-02: o protocolo ficava
// no aparelho para sempre, junto do nome; em celular emprestado, quem viesse
// depois via o codigo que, com CPF e nascimento, permitia cancelar.
//
// Desde 28/12/2026 o codigo nao existe mais para o cidadao: o aparelho guarda
// so o dia e a hora do horario marcado, e a chave de ver e cancelar e o celular
// informado ao marcar, que nao e guardado.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const sitePublico = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");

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

// Elemento minimo: classList e atributos.
function elemento(attrs = {}) {
  const classes = new Set();
  const atributos = { ...attrs };
  return {
    classList: {
      toggle: (c, ligar) => (ligar ? classes.add(c) : classes.delete(c)),
      contains: (c) => classes.has(c)
    },
    setAttribute: (k, v) => { atributos[k] = String(v); },
    getAttribute: (k) => (k in atributos ? atributos[k] : null),
    removeAttribute: (k) => { delete atributos[k]; },
    atributos
  };
}

const setErroCampo = (doc) => new Function("document", `${extrairFuncao(sitePublico, "setErroCampo")}; return setErroCampo;`)(doc);

// ---- UX-01 ------------------------------------------------------------------

test("campo com erro fica aria-invalid e descrito pela propria mensagem", () => {
  const input = elemento();
  const msg = elemento();
  const set = setErroCampo({ getElementById: (id) => ({ "inp-cpf": input, "erro-cpf": msg })[id] });
  set("inp-cpf", "erro-cpf", true);
  assert.equal(input.atributos["aria-invalid"], "true");
  assert.equal(input.atributos["aria-describedby"], "erro-cpf");
  assert.ok(input.classList.contains("erro") && msg.classList.contains("visivel"));
  set("inp-cpf", "erro-cpf", false);
  assert.equal(input.atributos["aria-invalid"], undefined);
  assert.equal(input.atributos["aria-describedby"], undefined, "Mensagem oculta tambem seria lida: sai junto.");
  assert.ok(!input.classList.contains("erro") && !msg.classList.contains("visivel"));
});

test("descricao que o campo ja tinha e preservada, sem duplicar a do erro", () => {
  const input = elemento({ "aria-describedby": "ajuda-cpf" });
  const set = setErroCampo({ getElementById: (id) => ({ "inp-cpf": input, "erro-cpf": elemento() })[id] });
  set("inp-cpf", "erro-cpf", true);
  set("inp-cpf", "erro-cpf", true);
  assert.equal(input.atributos["aria-describedby"], "ajuda-cpf erro-cpf");
  set("inp-cpf", "erro-cpf", false);
  assert.equal(input.atributos["aria-describedby"], "ajuda-cpf");
});

// Desde janeiro de 2027 os erros nao vem mais numa janela ("Corrija os campos
// CPF e Celular"): aparecem numa lista no alto do passo 1, uma linha por campo,
// e cada linha leva ao campo. A mensagem junto do campo diz como corrigir.

function caixaDeMentira() {
  return { hidden: true, innerHTML: "" };
}

test("a lista do alto diz quais campos corrigir e leva a cada um", () => {
  const caixa = caixaDeMentira();
  const escrever = new Function("document", "textoSeguro",
    `${extrairFuncao(sitePublico, "tituloDoResumoDeErros")}; ${extrairFuncao(sitePublico, "escreverResumoDeErros")}; return escreverResumoDeErros;`
  )({ getElementById: () => caixa }, (t) => String(t).replace(/</g, "&lt;"));

  escrever("erros-dados", [{ alvo: "inp-cpf", resumo: "CPF: digite os 11 números" }]);
  assert.equal(caixa.hidden, false);
  assert.match(caixa.innerHTML, /Falta corrigir 1 campo</);
  assert.match(caixa.innerHTML, /<a href="#inp-cpf" onclick="return irAoCampoComErro\('inp-cpf'\)">CPF: digite os 11 números<\/a>/);

  escrever("erros-dados", [
    { alvo: "inp-nome", resumo: "Nome completo: digite o nome" },
    { alvo: "inp-tel", resumo: "Celular: digite o número com o DDD" },
    { alvo: "aceite-lgpd", resumo: "Marque a caixa para concordar" }
  ]);
  assert.match(caixa.innerHTML, /Falta corrigir 3 campos</);
  assert.equal((caixa.innerHTML.match(/<li /g) || []).length, 3);

  // Sem erro, a lista some e nao deixa texto para o leitor de tela.
  escrever("erros-dados", []);
  assert.deepEqual([caixa.hidden, caixa.innerHTML], [true, ""]);

  // A caixa e anunciada quando aparece e pode receber o foco.
  assert.match(sitePublico, /<div class="aviso falha so-preencher" id="erros-dados" role="alert" tabindex="-1" hidden><\/div>/);
});

test("cada erro tem a linha da lista e a mensagem do campo, que diz como corrigir", () => {
  const bloco = /const ERROS_DOS_DADOS = (\{[\s\S]*?\n    \});/.exec(sitePublico);
  assert.ok(bloco, "ERROS_DOS_DADOS nao encontrado.");
  const erros = new Function(`return ${bloco[1]};`)();
  for (const [nome, erro] of Object.entries(erros)) {
    assert.ok(erro.resumo && erro.texto, nome);
    assert.doesNotMatch(`${erro.resumo} ${erro.texto}`, /inválid|incorret|em destaque/i, `${nome}: a mensagem diz o que fazer, nao so que esta errado`);
  }
  // A data de nascimento distingue o que a pessoa errou.
  const classificar = new Function("ERROS_DOS_DADOS", "converterDataISO", "hojeISO",
    `${extrairFuncao(sitePublico, "erroDoNascimento")}; return erroDoNascimento;`
  )(erros, (br) => {
    const p = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(br);
    if (!p) return "";
    const d = new Date(Date.UTC(+p[3], +p[2] - 1, +p[1]));
    return d.getUTCDate() === +p[1] && d.getUTCMonth() === +p[2] - 1 ? `${p[3]}-${p[2]}-${p[1]}` : "";
  }, () => "2027-01-04");
  assert.equal(classificar("10/05"), erros.nascIncompleta);
  assert.equal(classificar("31/02/1980"), erros.nascInexistente);
  assert.equal(classificar("10/05/2030"), erros.nascFutura);
  assert.equal(classificar("10/05/1880"), erros.nascAntiga);
});

test("as duas validacoes mostram a lista do alto, sem janela e sem aviso generico", () => {
  const avancar = extrairFuncao(sitePublico, "avancarParaDatas");
  assert.match(avancar, /mostrarErrosDosDados\(erros\);/);
  assert.match(avancar, /focarConteudo\("erros-dados"\)/);
  // So falta a caixa de concordar: o foco vai para ela.
  assert.match(avancar, /if \(erros\.length === 1 && semAceite\) destacarAceitesPendentes\(\);/);
  // Na conferencia os campos nao estao na tela: a pessoa volta ao passo 1 e a
  // mesma validacao mostra o que falta.
  const confirmar = extrairFuncao(sitePublico, "confirmarAgendamento");
  assert.match(confirmar, /if \(!val\) \{[\s\S]*?voltarParaDados\(\);\s*await avancarParaDatas\(\);\s*return;/);
  for (const corpo of [avancar, confirmar]) {
    assert.doesNotMatch(corpo, /Corrija os campos|aviso\(mensagemCamposComErro/);
  }
  assert.doesNotMatch(sitePublico, /function mensagemCamposComErro/);
});

test("erro corrigido some na hora, do campo e da lista", () => {
  const rever = extrairFuncao(sitePublico, "reverErroDoCampo");
  assert.match(rever, /definirErroDoCampo\(`inp-\$\{campo\}`, `erro-\$\{campo\}`, ""\);/);
  assert.match(rever, /tirarDoResumoDeErros\("erros-dados", `inp-\$\{campo\}`\);/);
  assert.match(extrairFuncao(sitePublico, "ativarRevisaoDeErros"), /addEventListener\("input", \(\) => reverErroDoCampo\(campo\)\)/);
  assert.match(extrairFuncao(sitePublico, "limparErroAceite"), /tirarDoResumoDeErros\("erros-dados", id\);/);
});

test("o estado civil saiu do formulario: e perguntado em O que levar e nao e enviado", () => {
  // Antes era obrigatorio no passo 1 so para escolher a certidao. Agora a
  // pergunta fica junto da lista de documentos, depois de marcar.
  const formulario = sitePublico.slice(sitePublico.indexOf('<div id="dados-pessoais"'), sitePublico.indexOf('<div id="sucesso-docs"'));
  assert.doesNotMatch(formulario, /estado-civil/);
  const levar = sitePublico.slice(sitePublico.indexOf('<div class="secao" id="secao-levar">'), sitePublico.indexOf('<div class="secao" id="secao-consultar">'));
  assert.match(levar, /<fieldset class="estado-civil" id="pergunta-estado-civil" aria-describedby="estado-civil-ajuda">/);
  assert.match(levar, /A resposta só escolhe a certidão\. Ela não é enviada nem guardada\./);
  assert.equal((levar.match(/name="estado-civil"/g) || []).length, 5);
  const avancar = extrairFuncao(sitePublico, "avancarParaDatas");
  const confirmar = extrairFuncao(sitePublico, "confirmarAgendamento");
  assert.doesNotMatch(avancar + confirmar, /estado-civil|estadoCivil/, "nao e exigido para marcar nem vai para o servidor");
});

// ---- UX-02 ------------------------------------------------------------------

function memoria() {
  const mapa = new Map();
  return {
    setItem: (k, v) => mapa.set(k, String(v)),
    getItem: (k) => (mapa.has(k) ? mapa.get(k) : null),
    removeItem: (k) => mapa.delete(k),
    mapa
  };
}

function persistencia(ls, hoje) {
  const chave = /const CHAVE_ULTIMO_AGENDAMENTO = "([^"]+)"/.exec(sitePublico)[1];
  const corpo = ["guardarAgendamentoLocalmente", "esquecerAgendamentoLocal", "dataISODoAgendamentoLocal", "lerAgendamentoLocal"]
    .map((n) => extrairFuncao(sitePublico, n)).join("\n");
  return new Function("localStorage", "CHAVE_ULTIMO_AGENDAMENTO", "hojeISO",
    `${corpo}; return { guardar: guardarAgendamentoLocalmente, ler: lerAgendamentoLocal };`
  )(ls, chave, () => hoje);
}

test("o aparelho guarda so o dia e a hora: nem nome, nem codigo, nem celular", () => {
  const ls = memoria();
  persistencia(ls, "2026-10-16").guardar({
    protocolo: "CIN-ABC12345", dataISO: "2026-10-20", dataBR: "20/10/2026", hora: "14:30",
    nome: "Maria da Silva", telefone: "(35) 99876-5432", cpf: "123.456.789-09"
  });
  const bruto = [...ls.mapa.values()][0];
  assert.doesNotMatch(bruto, /Maria|CIN-|99876|123\.456/);
  assert.deepEqual(Object.keys(JSON.parse(bruto)).sort(), ["dataISO", "guardadoEm", "hora"]);
  assert.match(bruto, /"dataISO":"2026-10-20"/);
});

test("depois da data do atendimento o horario sai do aparelho sozinho", () => {
  const ls = memoria();
  persistencia(ls, "2026-10-16").guardar({ dataISO: "2026-10-20", hora: "14:30" });
  assert.deepEqual(persistencia(ls, "2026-10-20").ler(), { dataISO: "2026-10-20", hora: "14:30" }, "No dia do atendimento ainda vale.");
  assert.equal(persistencia(ls, "2026-10-21").ler(), null);
  assert.equal(ls.mapa.size, 0, "Removido, nao so escondido.");
});

test("registro antigo, so com dataBR, tambem expira", () => {
  const ls = memoria();
  const chave = /const CHAVE_ULTIMO_AGENDAMENTO = "([^"]+)"/.exec(sitePublico)[1];
  ls.setItem(chave, JSON.stringify({ protocolo: "CIN-OLD", dataBR: "25/08/2026", hora: "14:30", nome: "Fulano" }));
  assert.equal(persistencia(ls, "2026-10-16").ler(), null);
  assert.equal(ls.mapa.size, 0);
});

test("registro de antes de 28/12/2026: o codigo sai do aparelho na primeira leitura", () => {
  const ls = memoria();
  const chave = /const CHAVE_ULTIMO_AGENDAMENTO = "([^"]+)"/.exec(sitePublico)[1];
  ls.setItem(chave, JSON.stringify({ protocolo: "CIN-ABC12345", dataISO: "2027-01-05", dataBR: "05/01/2027", hora: "09:00", guardadoEm: 1 }));
  assert.deepEqual(persistencia(ls, "2027-01-04").ler(), { dataISO: "2027-01-05", hora: "09:00" }, "o horario continua lembrado");
  assert.doesNotMatch(ls.getItem(chave), /CIN-|protocolo/, "o codigo nao fica no aparelho");
  // Sem dia ou sem hora nao ha o que lembrar: o registro sai.
  ls.setItem(chave, JSON.stringify({ protocolo: "CIN-ABC12345", dataISO: "2027-01-05" }));
  assert.equal(persistencia(ls, "2027-01-04").ler(), null);
  assert.equal(ls.mapa.size, 0);
});

test("a pessoa pode esquecer o horario neste aparelho; cancelar pelo site tambem apaga", () => {
  const lembrete = extrairFuncao(sitePublico, "mostrarLembreteDoAparelho");
  assert.match(lembrete, /onclick="esquecerAgendamentoNesteAparelho\(\)"[^>]*>Esquecer neste aparelho<\/button>/);
  // O botao usa a peca .link, que ja tem altura de toque.
  assert.match(lembrete, /<button type="button" class="link" onclick="esquecerAgendamentoNesteAparelho\(\)">/);
  const alturaDoLink = /\.link \{[^}]*min-height: (\d+)px;/.exec(sitePublico);
  assert.ok(alturaDoLink && Number(alturaDoLink[1]) >= 44, "Alvo de toque com altura minima.");
  const esquecer = extrairFuncao(sitePublico, "esquecerAgendamentoNesteAparelho");
  assert.match(esquecer, /esquecerAgendamentoLocal\(\)/);
  assert.match(esquecer, /aviso\(/);
  // Esquecer nao cancela nada: a mensagem diz isso.
  assert.match(esquecer, /O agendamento continua valendo/);
  // O cancelamento vive no botao vermelho da decisao (cancelarDeVez): cancelado
  // o horario que o aparelho guardava, a lembranca sai junto.
  const cancelar = extrairFuncao(sitePublico, "cancelarDeVez");
  assert.match(cancelar, /await chamarFuncao\("cancelarAgendamentoCidadao", \{ token \}\);/);
  assert.match(cancelar, /local\.dataISO === ag\.dataISO && local\.hora === ag\.hora\) esquecerAgendamentoLocal\(\)/);
});
