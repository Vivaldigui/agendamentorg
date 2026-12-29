"use strict";

// O que a pessoa leva da tela "Horário marcado" e o que o aparelho guarda.
//
// (O nome do arquivo e de quando existia o codigo do comprovante.) De 24/08 a
// 28/12/2026 o protocolo era a UNICA credencial de consulta e cancelamento, e
// o sistema nao entregava nada: quem fechasse a aba sem anotar o codigo perdia
// o acesso ao proprio agendamento, inclusive para cancelar e devolver a vaga.
// Por isso a tela mandava anotar e o aparelho guardava o codigo.
//
// Em 28/12/2026 o codigo saiu do site, a pedido do responsavel: as pessoas se
// confundiam e achavam que tinham de leva-lo no dia. A chave passou a ser o
// celular informado ao marcar, que a pessoa sabe de cor. O que sobrou para
// este arquivo segurar:
//   - a tela nao promete o que o sistema nao faz e diz o que a busca vai pedir;
//   - o aparelho lembra so o dia e a hora, e a falha do armazenamento nao
//     derruba a confirmacao de uma vaga conquistada;
//   - quem volta ao site reencontra o horario que marcou neste aparelho.
//
// Estes testes EXECUTAM as funcoes com um DOM minimo. Auditoria de 24/08
// demonstrou que oito defeitos injetados passavam por travas que so liam o
// texto do codigo; aqui o criterio e comportamento.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const raiz = path.resolve(__dirname, "..");
const sitePublico = fs.readFileSync(path.join(raiz, "public", "index.html"), "utf8");

function extrairFuncao(codigo, nome) {
  let inicio = codigo.indexOf(`function ${nome}(`);
  assert.notEqual(inicio, -1, `Funcao ${nome} nao encontrada.`);
  if (codigo.slice(inicio - 6, inicio) === "async ") inicio -= 6;
  const abre = codigo.indexOf("{", inicio);
  let nivel = 0;
  for (let i = abre; i < codigo.length; i++) {
    if (codigo[i] === "{") nivel++;
    if (codigo[i] === "}") {
      nivel--;
      if (nivel === 0) return codigo.slice(inicio, i + 1);
    }
  }
  throw new Error(`Fim de ${nome} nao encontrado.`);
}

function memoriaLocal() {
  const dados = {};
  return {
    setItem: (k, v) => { dados[k] = String(v); },
    getItem: (k) => (k in dados ? dados[k] : null),
    removeItem: (k) => { delete dados[k]; },
    _dados: dados
  };
}

// "Hoje" fixo: os agendamentos dos testes sao de 25/08/2026.
const HOJE_PADRAO = "2026-08-20";
const CHAVE = (sitePublico.match(/const CHAVE_ULTIMO_AGENDAMENTO = "([^"]+)"/) || [])[1];

function montarPersistencia(localStorage, hoje = HOJE_PADRAO) {
  const corpo = ["guardarAgendamentoLocalmente", "esquecerAgendamentoLocal", "dataISODoAgendamentoLocal", "lerAgendamentoLocal"]
    .map((n) => extrairFuncao(sitePublico, n)).join("\n");
  assert.ok(CHAVE, "CHAVE_ULTIMO_AGENDAMENTO nao encontrada.");
  return new Function("localStorage", "CHAVE_ULTIMO_AGENDAMENTO", "hojeISO",
    `${corpo}; return { guardar: guardarAgendamentoLocalmente, ler: lerAgendamentoLocal, esquecer: esquecerAgendamentoLocal };`
  )(localStorage, CHAVE, () => hoje);
}

// A caixa "Neste aparelho foi marcado o horário de ...", nas buscas de ver e
// de cancelar, montada com as funcoes reais da pagina.
function montarLembrete(localStorage, alvos, hoje = HOJE_PADRAO) {
  const corpo = ["esquecerAgendamentoLocal", "dataISODoAgendamentoLocal", "guardarAgendamentoLocalmente", "lerAgendamentoLocal",
    "dataFalada", "diaEMes", "diaCurto", "horaFalada", "mostrarLembreteDoAparelho"]
    .map((n) => extrairFuncao(sitePublico, n)).join("\n");
  return new Function("document", "localStorage", "CHAVE_ULTIMO_AGENDAMENTO", "textoSeguro", "hojeISO",
    `${corpo}; return mostrarLembreteDoAparelho;`
  )({ getElementById: (id) => alvos[id] || null }, localStorage, CHAVE, (t) => String(t), () => hoje);
}

test("o site nao promete entrega automatica nem manda anotar codigo", () => {
  // Nao existe envio de comprovante no backend; a legenda antiga do campo de
  // telefone levava a pessoa a fechar a aba achando que receberia algo.
  assert.doesNotMatch(sitePublico, /para receber o comprovante/i);
  const comprovante = sitePublico.slice(sitePublico.indexOf('<div id="sucesso-docs"'), sitePublico.indexOf('<div class="secao" id="secao-levar">'));
  assert.ok(comprovante.length > 500, "tela de sucesso nao encontrada.");
  // O codigo saiu: nada para anotar, copiar ou levar.
  assert.doesNotMatch(comprovante, /ódigo|CIN-|protocolo|Copiar/);
  // A tela diz o que a busca vai pedir depois, com as mesmas palavras dos campos.
  assert.match(comprovante, /<p class="nota" id="nota-ver-depois">Para ver ou cancelar este horário depois, o site pede o CPF, a data de nascimento e o celular que você informou\.<\/p>/);
  // A confirmacao do WhatsApp pode demorar: a tela avisa, sem depender dela.
  assert.match(comprovante, /A confirmação chega pelo WhatsApp, do número <span class="nq">\(35\) 98421-5361<\/span>\./);
  assert.match(comprovante, /ela pode demorar mais de 1&nbsp;hora\./);
});

test("o horario marcado sobrevive ao fechamento da aba", () => {
  const ls = memoriaLocal();
  const api = montarPersistencia(ls);
  api.guardar({ dataISO: "2026-08-25", dataBR: "25/08/2026", hora: "14:30", nome: "Fulano", telefone: "(35) 99999-1234" });
  assert.deepEqual(api.ler(), { dataISO: "2026-08-25", hora: "14:30" });
  // Outra visita, com a pagina carregada de novo: a mesma leitura.
  assert.deepEqual(montarPersistencia(ls).ler(), { dataISO: "2026-08-25", hora: "14:30" });
});

test("sem dia ou sem hora nao ha o que guardar", () => {
  const ls = memoriaLocal();
  const api = montarPersistencia(ls);
  api.guardar({ dataBR: "25/08/2026", hora: "14:30" });
  api.guardar({ dataISO: "2026-08-25" });
  api.guardar({ protocolo: "CIN-ABC12345" });
  api.guardar(null);
  assert.equal(api.ler(), null);
  assert.deepEqual(Object.keys(ls._dados), []);
});

test("armazenamento indisponivel nao derruba o agendamento", () => {
  // Modo privativo, cota cheia ou cookies bloqueados. Perder o cache local e
  // aceitavel; quebrar a confirmacao de uma vaga conquistada, nao.
  const quebrado = {
    setItem: () => { throw new Error("QuotaExceededError"); },
    getItem: () => { throw new Error("SecurityError"); },
    removeItem: () => { throw new Error("SecurityError"); }
  };
  const api = montarPersistencia(quebrado);
  assert.doesNotThrow(() => api.guardar({ dataISO: "2026-08-25", hora: "14:30" }));
  assert.doesNotThrow(() => api.esquecer());
  assert.equal(api.ler(), null);
});

test("dado corrompido no armazenamento nao quebra a leitura", () => {
  const ls = memoriaLocal();
  ls.setItem(CHAVE, "{isto nao e json");
  assert.equal(montarPersistencia(ls).ler(), null);
  ls.setItem(CHAVE, "null");
  assert.equal(montarPersistencia(ls).ler(), null);
});

test("o comprovante da tela e um bilhete: dia, hora, lugar e nome, sem codigo", () => {
  const comprovante = sitePublico.slice(sitePublico.indexOf('<div id="sucesso-docs"'), sitePublico.indexOf('<div class="secao" id="secao-levar">'));
  const bilhete = /<div class="bilhete">([\s\S]*?)<!-- A data e a hora como o programa as guarda\. -->/.exec(comprovante);
  assert.ok(bilhete, "bilhete nao encontrado.");
  assert.match(bilhete[1], /<p class="quando" id="ticket-quando"><\/p>\s*<p class="hora-grande" id="ticket-hora"><\/p>/);
  assert.match(bilhete[1], /<b>Câmara Municipal de Itanhandu<\/b>Rua Eng\. Paulo Franco da Rosa, 298, Centro/);
  // O canhoto, depois do picote, leva so o nome.
  assert.match(bilhete[1], /<div class="furo" aria-hidden="true"><\/div>\s*<div class="parte">\s*<p><b id="ticket-nome"><\/b><\/p>\s*<\/div>/);
  assert.doesNotMatch(bilhete[1], /rotulo|codigo|ticket-protocolo|<button/);
  // Os dois botoes principais seguem os mesmos.
  assert.match(comprovante, /onclick="abrirOQueLevar\(\)">Ver o que levar<\/button>\s*<button type="button" class="btn-principal cinza" onclick="baixarComprovante\(\)">Guardar o comprovante<\/button>/);

  // escreverBilhete preenche o dia por extenso, a hora falada e o nome.
  const campos = { "ticket-quando": {}, "ticket-hora": {}, "ticket-nome": {} };
  new Function("document",
    `${["dataFalada", "diaEMes", "diaLongo", "horaFalada", "escreverBilhete"].map((n) => extrairFuncao(sitePublico, n)).join("\n")}; return escreverBilhete;`
  )({ getElementById: (id) => campos[id] })({ dataISO: "2026-08-25", hora: "14:30", nome: "Fulano de Tal", protocolo: "CIN-ABC12345" });
  assert.deepEqual(
    [campos["ticket-quando"].textContent, campos["ticket-hora"].textContent, campos["ticket-nome"].textContent],
    ["terça-feira, 25 de agosto", "14h30", "Fulano de Tal"]
  );
});

test("quem volta ao site reencontra o horario marcado neste aparelho, nas duas buscas", () => {
  const ls = memoriaLocal();
  montarPersistencia(ls).guardar({ dataISO: "2026-08-25", hora: "14:30" });
  const alvos = {
    "lembrete-aparelho": { innerHTML: "", style: {} },
    "lembrete-aparelho-cancelar": { innerHTML: "", style: {} }
  };
  montarLembrete(ls, alvos)();
  for (const [id, alvo] of Object.entries(alvos)) {
    assert.match(alvo.innerHTML, /Neste aparelho foi marcado o horário de <strong>terça, 25 de agosto, às\u00a014h30<\/strong>\./, id);
    // A lembranca nao e a consulta: a pessoa ainda preenche os campos.
    assert.match(alvo.innerHTML, /Para conferir ou cancelar, preencha os campos\./, id);
    assert.doesNotMatch(alvo.innerHTML, /CIN-|ódigo|já está no campo/, id);
    assert.equal(alvo.style.display, "block", id);
  }
  // As duas caixas existem na pagina, cada uma na sua busca.
  for (const id of Object.keys(alvos)) assert.match(sitePublico, new RegExp(`<p id="${id}" class="lembrete-aparelho"></p>`));
});

test("sem nada guardado, ou depois do atendimento, o lembrete nao aparece", () => {
  const vazio = { "lembrete-aparelho": { innerHTML: "resto", style: { display: "block" } } };
  montarLembrete(memoriaLocal(), vazio)();
  assert.deepEqual([vazio["lembrete-aparelho"].innerHTML, vazio["lembrete-aparelho"].style.display], ["", "none"]);

  const ls = memoriaLocal();
  montarPersistencia(ls).guardar({ dataISO: "2026-08-25", hora: "14:30" });
  const depois = { "lembrete-aparelho": { innerHTML: "resto", style: { display: "block" } } };
  montarLembrete(ls, depois, "2026-08-26")();
  assert.deepEqual([depois["lembrete-aparelho"].innerHTML, depois["lembrete-aparelho"].style.display], ["", "none"]);
  assert.deepEqual(Object.keys(ls._dados), [], "passado o dia, o registro sai do aparelho");
});

test("o aparelho guarda o horario no momento em que o comprovante aparece", () => {
  const inicio = sitePublico.indexOf("escreverBilhete(ultimoAgendamentoConfirmado);");
  assert.notEqual(inicio, -1);
  const trecho = sitePublico.slice(inicio, sitePublico.indexOf('document.getElementById("sucesso-docs").style.display = "block";', inicio));
  assert.ok(trecho.length > 0 && trecho.length < 900, "o comprovante e a guarda ficaram longe um do outro.");
  assert.match(trecho, /guardarAgendamentoLocalmente\(ultimoAgendamentoConfirmado\);/,
    "Guardar tem de acontecer junto de exibir, ou quem recarrega a pagina perde a lembranca.");
  // O que vai para a memoria da pagina tambem nao leva o codigo.
  const confirmado = /ultimoAgendamentoConfirmado = \{([\s\S]*?)\};/.exec(sitePublico.slice(sitePublico.indexOf("// Sucesso!")));
  assert.ok(confirmado, "ultimoAgendamentoConfirmado nao encontrado.");
  assert.doesNotMatch(confirmado[1], /protocolo/);
  assert.match(confirmado[1], /telefone: tel,/, "o celular fica na pagina para o atalho de cancelar.");
});
