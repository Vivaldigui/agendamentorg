"use strict";

// Itens menores da auditoria de 16/10/2026: BUG-02 (contagem publica), BUG-04
// (nascimento implausivel) e LGPD-04 (consentimento do convite de avaliacao).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const grade = require("./agenda-grade");
const cache = require("./agenda-cache-publica");

const raiz = path.resolve(__dirname, "..");
const backend = fs.readFileSync(path.join(__dirname, "index.js"), "utf8");
const sitePublico = fs.readFileSync(path.join(raiz, "public", "index.html"), "utf8");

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

// ---- BUG-02 -----------------------------------------------------------------

// As funcoes de horario de verdade, com o relogio parado em `agora`.
const ANTECEDENCIA_MIN = Number(/const ANTECEDENCIA_MINIMA_AGENDAMENTO_MIN = (\d+);/.exec(backend)[1]);
function montarHorarios(agora) {
  const nomes = ["dataHoraAgendamentoInput", "horarioAgendamentoFuturo", "horarioAceitaAgendamento", "checarDisponibilidade", "validarAgendamentoPublicoFuturo"];
  class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
  return new Function(
    "ANTECEDENCIA_MINIMA_AGENDAMENTO_MIN", "agoraSaoPauloInput", "hojeSaoPauloISO", "horarioPertenceAgenda", "HttpsError",
    `${nomes.map((nome) => extrairFuncao(backend, nome)).join("; ")}; return { ${nomes.join(", ")} };`
  )(ANTECEDENCIA_MIN, () => agora, () => agora.slice(0, 10), () => true, HttpsError);
}

function montarDisponibilidade(vagas, agendamentos, agora = "2026-10-16T10:00") {
  const snap = (id, dados) => ({ id, exists: dados !== undefined, data: () => dados });
  const db = {
    collection: (colecao) => ({
      where: () => ({ get: async () => ({ docs: Object.entries(vagas).map(([id, d]) => snap(id, d)) }) }),
      doc: (id) => ({ colecao, id })
    }),
    getAll: async (...refs) => refs.map((r) => snap(r.id, agendamentos[r.id]))
  };
  const agenda = {
    dias: ["2026-10-20"],
    horariosPorDiaSemana: {},
    gradesAtendimento: grade.normalizarGradesAtendimento([{ inicio: "2026-10-01", horarios: [{ hora: "14:30", vagas: 1 }, { hora: "15:00", vagas: 2 }] }]),
    publicacaoDatas: {},
    automacaoSemanal: { ativa: false }
  };
  const ativo = new Function(`${extrairFuncao(backend, "agendamentoEstaAtivo")}; return agendamentoEstaAtivo;`)();
  const ocupacao = new Function("agendamentoEstaAtivo", `${extrairFuncao(backend, "slotRepresentaOcupacaoAtual")}; return slotRepresentaOcupacaoAtual;`)(ativo);
  return new Function(
    "db", "carregarAgenda", "agoraSaoPauloInput", "hojeSaoPauloISO", "vagaContaNoSite", "horariosParaData",
    "gradeDetalhadaParaData", "horarioAceitaAgendamento", "fimAtualizacaoRapida", "cacheControlAgendaPublica",
    "slotRepresentaOcupacaoAtual", "proximaAberturaPublica",
    `${extrairFuncao(backend, "carregarDisponibilidadePublica")}; return carregarDisponibilidadePublica;`
  )(
    db, async () => agenda, () => agora, () => agora.slice(0, 10),
    new Function(`${extrairFuncao(backend, "vagaContaNoSite")}; return vagaContaNoSite;`)(),
    grade.horariosParaData, grade.gradeDetalhadaParaData, montarHorarios(agora).horarioAceitaAgendamento,
    cache.fimAtualizacaoRapida, cache.cacheControlAgendaPublica, ocupacao,
    require("./proxima-abertura").proximaAberturaPublica
  );
}

test("BUG-02: vaga de agendamento cancelado nao conta como ocupada no site", async () => {
  const carregar = montarDisponibilidade({
    "2026-10-20_14:30": { dataISO: "2026-10-20", hora: "14:30", agendamentoId: "CANCELADO" },
    "2026-10-20_15:00": { dataISO: "2026-10-20", hora: "15:00", agendamentoId: "ATIVO" },
    "2026-10-20_15:00_2": { dataISO: "2026-10-20", hora: "15:00" }
  }, {
    CANCELADO: { status: "cancelado_cidadao", ativo: false },
    ATIVO: { status: "agendado" }
  });
  const { payload } = await carregar();
  const horarios = Object.fromEntries(payload.dias[0].horarios.map((h) => [h.hora, h.vagas]));
  assert.equal(horarios["14:30"], 1, "Cancelado libera a vaga, como na transacao.");
  assert.equal(horarios["15:00"], 0, "Ativo e vaga sem agendamentoId (legado) continuam ocupando.");
});

test("BUG-02: agendamento apagado conta como livre; manual nao conta no site", async () => {
  const carregar = montarDisponibilidade({
    "2026-10-20_14:30": { dataISO: "2026-10-20", hora: "14:30", agendamentoId: "SUMIU" },
    "manual_X": { dataISO: "2026-10-20", hora: "15:00", agendamentoId: "X", origem: "manual", contabilizaVaga: false }
  }, { X: { status: "agendado" } });
  const { payload } = await carregar();
  assert.equal(payload.totalVagasRestantes, 3);
});

// ---- Vaga desmarcada em cima da hora (21/12/2026) ----------------------------
//
// Quem cancelava minutos antes devolvia a vaga para o site, e outra pessoa podia
// leva-la sem tempo de se organizar. Com menos de 3 horas ela nao aparece mais.

test("vaga desmarcada so volta para o site com 3 horas ou mais pela frente", async () => {
  assert.equal(ANTECEDENCIA_MIN, 180);
  const canceladas = {
    "2026-10-20_14:30": { dataISO: "2026-10-20", hora: "14:30", agendamentoId: "C1" },
    "2026-10-20_15:00": { dataISO: "2026-10-20", hora: "15:00", agendamentoId: "ATIVO" }
  };
  const agendamentos = { C1: { status: "cancelado_cidadao", ativo: false }, ATIVO: { status: "agendado" } };
  const vagasAs = async (hora) => {
    const { payload } = await montarDisponibilidade(canceladas, agendamentos, `2026-10-20T${hora}`)();
    const dia = payload.dias[0];
    assert.equal(dia.vagas, payload.totalVagasRestantes);
    assert.equal(dia.lotado, dia.vagas === 0);
    return dia.horarios.map((h) => h.vagas);
  };
  assert.deepEqual(await vagasAs("08:35"), [1, 1], "Desmarcou no lembrete: ainda da tempo.");
  assert.deepEqual(await vagasAs("11:29"), [1, 1]);
  assert.deepEqual(await vagasAs("11:30"), [0, 1], "14:30 saiu da grade; 15:00 ainda nao.");
  assert.deepEqual(await vagasAs("12:00"), [0, 0]);
  assert.deepEqual(await vagasAs("14:07"), [0, 0], "Cancelou 23 minutos antes: nao aparece.");
});

test("a reserva tambem e recusada dentro das 3 horas, e a agenda de amanha nao muda", () => {
  const recusa = (agora, dataISO, hora) => {
    try { montarHorarios(agora).checarDisponibilidade({}, dataISO, hora); return ""; } catch (e) { return `${e.code}: ${e.message}`; }
  };
  assert.equal(recusa("2026-10-20T11:29", "2026-10-20", "14:30"), "");
  assert.match(recusa("2026-10-20T11:30", "2026-10-20", "14:30"), /^failed-precondition: Faltam menos de 3 horas/);
  assert.match(recusa("2026-10-20T14:30", "2026-10-20", "14:30"), /^failed-precondition: Este horario ja passou/);
  assert.equal(recusa("2026-10-20T14:30", "2026-10-21", "14:30"), "");
  // Virada do dia: 23h de hoje para 1h e 3h de amanha.
  assert.match(recusa("2026-10-20T23:00", "2026-10-21", "01:00"), /Faltam menos de 3 horas/);
  assert.equal(recusa("2026-10-20T23:00", "2026-10-21", "03:00"), "");
  // A transacao da reserva usa a mesma checagem.
  assert.match(backend, /checarDisponibilidade\(agendaTransacao, dataISO, hora\);/);
});

test("consultar e cancelar continuam valendo ate a hora do atendimento", () => {
  const agendamento = { dataISO: "2026-10-20", hora: "14:30" };
  assert.doesNotThrow(() => montarHorarios("2026-10-20T14:07").validarAgendamentoPublicoFuturo(agendamento));
  assert.throws(() => montarHorarios("2026-10-20T14:30").validarAgendamentoPublicoFuturo(agendamento));
  // O cancelamento pelo WhatsApp tambem usa so "ainda nao passou".
  assert.match(backend, /horarioFuturo: horarioAgendamentoFuturo,/);
});

// ---- BUG-04 -----------------------------------------------------------------

test("BUG-04: backend recusa nascimento no futuro ou antes de 1900", () => {
  const criar = backend.slice(backend.indexOf("exports.criarAgendamentoCidadao"), backend.indexOf("exports.prepararCancelamentoCidadao"));
  assert.match(criar, /if \(dataNasc > hojeSaoPauloISO\(\) \|\| dataNasc < "1900-01-01"\) \{\s*throw new HttpsError\("invalid-argument", "Informe a data de nascimento corretamente\."\);/);
  assert.doesNotMatch(backend, /validarIdadeMinimaAgendamento/, "A funcao vazia saiu.");
});

test("BUG-04: site recusa as mesmas datas antes de enviar", () => {
  const valida = new Function(
    "converterDataISO", "hojeISO",
    `${extrairFuncao(sitePublico, "nascimentoAgendamentoValido")}; return nascimentoAgendamentoValido;`
  )((br) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(br); return m ? `${m[3]}-${m[2]}-${m[1]}` : ""; }, () => "2026-10-16");
  assert.equal(valida("17/05/1980"), "1980-05-17");
  assert.equal(valida("16/10/2026"), "2026-10-16");
  assert.equal(valida("17/10/2026"), "");
  assert.equal(valida("31/12/1899"), "");
});

// ---- LGPD-04 ----------------------------------------------------------------

test("LGPD-04: desde 15/11/2026 so a declaracao obrigatoria, que tambem vale como aceite do convite e do WhatsApp", () => {
  // Pedido do responsavel em 15/11/2026: tirar as caixas do convite por e-mail
  // e do WhatsApp e deixar so a declaracao, que passa a dizer as duas coisas.
  assert.doesNotMatch(sitePublico, /id="aceite-avaliacao"/, "Sem caixa propria do convite.");
  assert.doesNotMatch(sitePublico, /id="aceite-whatsapp"/, "Sem caixa propria do WhatsApp.");
  assert.match(extrairFuncao(sitePublico, "destacarAceitesPendentes"), /\["aceite-lgpd"\]/, "So a declaracao e obrigatoria.");
  assert.match(sitePublico, /aceiteAvaliacao: Boolean\(email\) && \(document\.getElementById\("aceite-lgpd"\) \|\| \{\}\)\.checked === true/);
  assert.match(sitePublico, /aceiteWhatsapp: \(document\.getElementById\("aceite-lgpd"\) \|\| \{\}\)\.checked === true/);
});

test("LGPD-04: backend grava o consentimento so com caixa marcada e e-mail", () => {
  const criar = backend.slice(backend.indexOf("exports.criarAgendamentoCidadao"), backend.indexOf("exports.prepararCancelamentoCidadao"));
  assert.match(criar, /const consentimentoAvaliacao = dadosRequisicao\.aceiteAvaliacao === true && Boolean\(email\);/);
  assert.match(criar, /\.\.\.\(consentimentoAvaliacao \? \{ consentimentoAvaliacao: true, consentimentoAvaliacaoEm: criado \} : \{\}\)/);
  const avaliacao = fs.readFileSync(path.join(__dirname, "avaliacao-google.js"), "utf8");
  assert.match(avaliacao, /dados\.consentimentoAvaliacao === true;/);
});
