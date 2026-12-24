"use strict";

// O prazo do bloqueio por falta esta escrito em nove lugares: a conta do
// servidor, o aviso e o aceite do agendamento, as duvidas, o guia, o painel e o
// robo do WhatsApp. Em 23/12/2026 ele passou de 6 para 2 meses. Se um deles
// ficar para tras, a pessoa le um prazo e o sistema aplica outro.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const raiz = path.resolve(__dirname, "..");
const ler = (...partes) => fs.readFileSync(path.join(raiz, ...partes), "utf8").replace(/\r\n/g, "\n");
const servidor = ler("functions", "index.js");
const MESES = Number(/const BLOQUEIO_FALTA_MESES = (\d+);/.exec(servidor)[1]);
const POR_EXTENSO = ["zero", "um", "dois", "três", "quatro", "cinco", "seis"];

const TEXTOS = {
  "aceite e aviso do agendamento": ["public", "index.html"],
  "duvidas": ["public", "duvidas.html"],
  "painel": ["public", "recepcao.js"],
  "guia (fonte)": ["editorial", "conteudo", "guia", "consultar-ou-cancelar.md"],
  "guia (pagina)": ["public", "cin", "consultar-ou-cancelar", "index.html"],
  "fatos do guia": ["editorial", "dados", "servico.json"],
  "base do robo": ["whatsapp", "robo", "conhecimento.md"],
  "instrucoes do robo": ["whatsapp", "robo", "prompt.md"],
  "resposta pronta do robo": ["whatsapp", "n8n", "codigo-entrada", "resposta-do-agendamento.js"],
  "robo publicado (IA)": ["whatsapp", "robo", "cidinho.json"],
  "robo publicado (entrada)": ["whatsapp", "n8n", "cin-whatsapp-entrada.json"]
};

// Trechos "N meses" que falam do bloqueio: a frase, ou a anterior, cita falta,
// bloqueio ou a volta a agendar. A retencao da LGPD tem outro prazo e fica fora.
function prazosDoBloqueio(texto) {
  const achados = [];
  const numero = new RegExp(`(\\d+|${POR_EXTENSO.slice(1).join("|")})(?:\\*\\*)? m[eê]s(?:es)?`, "gi");
  for (const m of texto.matchAll(numero)) {
    const antes = texto.slice(Math.max(0, m.index - 160), m.index);
    if (!/falt|bloque|novo agendamento|comparecimento/i.test(antes) || /LGPD|atendimentos realizados|identificadores|retenc/i.test(antes.slice(-120))) continue;
    const valor = /^\d+$/.test(m[1]) ? Number(m[1]) : POR_EXTENSO.indexOf(m[1].toLowerCase());
    achados.push({ valor, trecho: (antes.slice(-60) + m[0]).replace(/\s+/g, " ") });
  }
  return achados;
}

test("todos os textos dizem o prazo que o servidor aplica", () => {
  assert.equal(MESES, 2);
  for (const [onde, partes] of Object.entries(TEXTOS)) {
    // Em servico.json o prazo antigo aparece entre parenteses, como historico.
    const achados = prazosDoBloqueio(ler(...partes).replace(/\(eram \d+ até [\d/]+\)/g, ""));
    assert.ok(achados.length > 0, `${onde}: o prazo do bloqueio sumiu do texto.`);
    for (const { valor, trecho } of achados) assert.equal(valor, MESES, `${onde}: "${trecho}"`);
  }
});

test("o aceite curto diz o prazo", () => {
  // Fica colado a "LGPD", trecho que a busca acima pula de proposito.
  assert.ok(ler("public", "index.html").includes(`Se eu faltar sem cancelar, fico ${MESES}&nbsp;meses sem agendar.`));
});

test("a verificacao acusa um texto que ficou com o prazo antigo", () => {
  const [errado] = prazosDoBloqueio("Quem falta sem cancelar fica com o agendamento bloqueado por 6 meses.");
  assert.equal(errado.valor, 6);
  const [extenso] = prazosDoBloqueio("A falta sem aviso bloqueia novo agendamento por seis meses.");
  assert.equal(extenso.valor, 6);
  assert.deepEqual(prazosDoBloqueio("12 atendimentos realizados nos últimos 6 meses (pela LGPD)."), []);
});

test("encurtar o bloqueio nao mexe na retencao da LGPD", () => {
  assert.match(servidor, /const LGPD_RETENCAO_MESES = 6;/);
});
