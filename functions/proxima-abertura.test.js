"use strict";

// Quantas vagas a proxima abertura traz e para quais dias (janeiro de 2027).
// A tela sem vaga do site passou a dizer "Serao 50 vagas, para os dias 4 a 8 de
// janeiro". O numero so pode aparecer quando o servidor sabe mesmo o que vai
// publicar: prometer vaga que nao vem e pior do que mostrar so a data.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { proximaAberturaPublica } = require("./proxima-abertura");
const { normalizarAutomacaoSemanal } = require("./agenda-automation");
const { normalizarGradesAtendimento } = require("./agenda-grade");

// A grade em vigor desde 04/01/2027: cinco horarios, duas vagas cada.
const GRADE_2027 = [{
  inicio: "2027-01-04",
  horarios: ["14:30", "15:00", "15:30", "16:00", "16:30"].map((hora) => ({ hora, vagas: 2 }))
}];

function agenda({ abre = "04/01/2027", automacao = { diasSemana: [1, 2, 3, 4, 5] }, grades = GRADE_2027, dias = [] } = {}) {
  return {
    dias,
    dataNovasVagas: abre,
    automacaoSemanal: normalizarAutomacaoSemanal(automacao),
    gradesAtendimento: normalizarGradesAtendimento(grades),
    horariosPorDiaSemana: {}
  };
}

test("semana cheia: cinco dias, dez vagas por dia", () => {
  assert.deepEqual(proximaAberturaPublica(agenda(), "2026-12-27"), {
    dataISO: "2027-01-04", de: "2027-01-04", ate: "2027-01-08", dias: 5, vagas: 50
  });
  // No proprio dia da abertura, antes das 8h, a promessa ainda vale.
  assert.equal(proximaAberturaPublica(agenda(), "2027-01-04").vagas, 50);
});

test("feriado e periodo bloqueado saem da conta e mudam o primeiro ou o ultimo dia", () => {
  const comFeriado = agenda({ automacao: { diasSemana: [1, 2, 3, 4, 5], datasBloqueadas: ["2027-01-04"] } });
  assert.deepEqual(proximaAberturaPublica(comFeriado, "2026-12-27"), {
    dataISO: "2027-01-04", de: "2027-01-05", ate: "2027-01-08", dias: 4, vagas: 40
  });
  const comPeriodo = agenda({ automacao: { diasSemana: [1, 2, 3, 4, 5], periodosBloqueados: [{ inicio: "2027-01-07", fim: "2027-01-20" }] } });
  assert.deepEqual(proximaAberturaPublica(comPeriodo, "2026-12-27"), {
    dataISO: "2027-01-04", de: "2027-01-04", ate: "2027-01-06", dias: 3, vagas: 30
  });
});

test("grade com vagas diferentes por dia da semana e somada dia a dia", () => {
  const grades = [{
    inicio: "2027-01-04",
    horarios: [{ hora: "14:30", vagas: 2 }, { hora: "15:00", vagas: 2 }],
    porDiaSemana: { "5": [{ hora: "09:00", vagas: 1 }], "3": [] }
  }];
  // Segunda, terca e quinta com 4 vagas; quarta sem atendimento; sexta com 1.
  assert.deepEqual(proximaAberturaPublica(agenda({ grades }), "2026-12-27"), {
    dataISO: "2027-01-04", de: "2027-01-04", ate: "2027-01-08", dias: 5, vagas: 13
  });
});

test("sem certeza do que vai ser publicado, nao promete numero", () => {
  const casos = {
    "automacao desligada": agenda({ automacao: { ativa: false } }),
    "aviso digitado a mao": agenda({ abre: "data a definir" }),
    "aviso vazio": agenda({ abre: "" }),
    "data que nao existe": agenda({ abre: "31/02/2027" }),
    "data que ja passou": agenda({ abre: "21/12/2026" }),
    "abertura fora da segunda": agenda({ abre: "05/01/2027" }),
    "semana pausada": agenda({ automacao: { diasSemana: [1, 2, 3, 4, 5], semanasPausadas: ["2027-01-04"] } }),
    "semana toda bloqueada": agenda({ automacao: { diasSemana: [1, 2, 3, 4, 5], periodosBloqueados: [{ inicio: "2027-01-01", fim: "2027-01-10" }] } }),
    "grade sem vaga": agenda({ grades: [{ inicio: "2027-01-04", horarios: [], porDiaSemana: { "1": [], "2": [], "3": [], "4": [], "5": [] } }] })
  };
  for (const [nome, caso] of Object.entries(casos)) {
    assert.equal(proximaAberturaPublica(caso, "2026-12-27"), null, nome);
  }
  for (const estranho of [null, undefined, "agenda", 7, {}]) {
    assert.equal(proximaAberturaPublica(estranho, "2026-12-27"), null, String(estranho));
  }
});

test("dia que a recepcao ja publicou a mao nao entra de novo na promessa", () => {
  const parcial = agenda({ dias: ["2027-01-06"] });
  assert.deepEqual(proximaAberturaPublica(parcial, "2026-12-27"), {
    dataISO: "2027-01-04", de: "2027-01-04", ate: "2027-01-08", dias: 4, vagas: 40
  });
  const tudo = agenda({ dias: ["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08"] });
  assert.equal(proximaAberturaPublica(tudo, "2026-12-27"), null);
});

test("a agenda publica leva a proxima abertura e o site le o campo", () => {
  const servidor = fs.readFileSync(path.join(__dirname, "index.js"), "utf8");
  assert.match(servidor, /proximaAbertura: proximaAberturaPublica\(agenda, hoje\),/);
  const site = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
  assert.match(site, /PROXIMA_ABERTURA = normalizarProximaAbertura\(cfg\.proximaAbertura\);/);
  // Nenhum dado de pessoa: so data, intervalo, numero de dias e de vagas.
  assert.deepEqual(Object.keys(proximaAberturaPublica(agenda(), "2026-12-27")).sort(), ["ate", "dataISO", "de", "dias", "vagas"]);
});
