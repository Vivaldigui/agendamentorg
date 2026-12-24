"use strict";

// O que a IA do WhatsApp sabe sobre as vagas. Ela recebe a resposta de
// /api/agenda-publica; ate 23/12/2026 o texto era montado com outro formato, e
// com vaga aberta a IA lia "undefined: [object Object]" no lugar dos horarios.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const robo = path.join(__dirname, "..", "whatsapp", "robo");
const ler = (arquivo) => fs.readFileSync(path.join(robo, arquivo), "utf8").replace(/\r\n/g, "\n");
const nucleo = import("../whatsapp/robo/nucleo.mjs");
const as = (texto) => Date.parse(`${texto}-03:00`);
const horario = (hora, vagas) => ({ hora, disponivel: vagas > 0, vagas });
const ABERTA = {
  totalVagasRestantes: 3,
  dataNovasVagas: "11/01/2027",
  dias: [
    { dataISO: "2027-01-05", vagas: 0, lotado: true, horarios: [horario("14:30", 0)] },
    { dataISO: "2027-01-06", vagas: 3, lotado: false, horarios: [horario("14:30", 2), horario("14:45", 0), horario("15:00", 1)] }
  ]
};
const FECHADA = { totalVagasRestantes: 0, dias: [], dataNovasVagas: "04/01/2027" };

test("com vaga, a IA recebe o dia da semana e so os horarios livres", async () => {
  const { blocoAgenda } = await nucleo;
  const texto = blocoAgenda(ABERTA, as("2027-01-04T09:00:00"));
  assert.match(texto, /3 vaga\(s\) restante\(s\)\. Dias com vaga: quarta, 06\/01: 14:30, 15:00\./);
  assert.match(texto, /Próxima abertura de vagas: segunda, 11\/01, às 8h\./);
  assert.doesNotMatch(texto, /undefined|object|05\/01|14:45/);
});

test("sem vaga, a IA recebe a data certa; data vencida nao vira proxima abertura", async () => {
  const { blocoAgenda } = await nucleo;
  assert.match(blocoAgenda(FECHADA, as("2026-12-23T21:00:00")), /Nenhum dia com vaga\. Próxima abertura de vagas: segunda, 04\/01, às 8h\. Antes dessa data não abre vaga nova\.$/);
  assert.match(blocoAgenda(FECHADA, as("2027-01-04T07:59:59")), /segunda, 04\/01, às 8h/);
  for (const [data, agora] of [["04/01/2027", "2027-01-04T08:00:00"], ["01/06/2026", "2026-12-23T21:00:00"], ["", "2026-12-23T21:00:00"]]) {
    const texto = blocoAgenda({ ...FECHADA, dataNovasVagas: data }, as(agora));
    assert.match(texto, /Próxima abertura de vagas: sem data marcada; quando for marcada, aparece no site\.$/, data);
  }
  assert.equal(blocoAgenda(null), "", "site fora do ar: segue sem a agenda");
});

test("a bateria usa a agenda no formato do site", async () => {
  const { blocoAgenda } = await nucleo;
  const { vagasDoCaso } = await import("../whatsapp/robo/conferir.mjs");
  const agora = as("2026-12-23T21:00:00");
  const caso = vagasDoCaso({ totalVagasRestantes: 1, dias: [{ data: "DIA+1", horarios: ["14:30"] }], dataNovasVagas: "OUTRA_SEGUNDA" }, agora);
  assert.match(blocoAgenda(caso, agora), /Dias com vaga: quinta, 24\/12: 14:30\. Próxima abertura de vagas: segunda, 04\/01, às 8h\./);
  assert.equal(vagasDoCaso({ dataNovasVagas: "PROXIMA_SEGUNDA" }, agora).dataNovasVagas, "28/12/2026");
  assert.equal(vagasDoCaso(undefined), undefined);
});

test("o robo nao promete vaga toda segunda nem manda ligar para a Secretaria", () => {
  const prompt = ler("prompt.md");
  const base = ler("conhecimento.md");
  assert.match(prompt, /Nunca diga que abre toda segunda/);
  assert.match(prompt, /antes dessa data[^\n]*comece com "Não"/);
  assert.doesNotMatch(prompt.replace("Nunca diga que abre toda segunda", ""), /toda segunda|segunda, às 8h/i);
  assert.doesNotMatch(base, /toda segunda|próxima segunda|segunda-feira seguinte/i);
  assert.match(prompt, /também faz RG\. Vá até lá para se informar: Rua Nicolau Scarpa, 332, Centro, das 8h às 17h\. Telefone: \(35\) 3361-4523\."[^\n]*Nunca mande ligar/);
  assert.doesNotMatch(base.replace("nunca ligar", ""), /\blig(ue|ar)\b/i);
});

test("o fluxo gerado leva as instrucoes, a base e o nucleo de agora", () => {
  const no = JSON.parse(ler("cidinho.json")).nodes.find((item) => item.name === "Montar pedido");
  const codigo = no.parameters.jsCode;
  for (const arquivo of ["prompt.md", "conhecimento.md"]) {
    assert.ok(codigo.includes(JSON.stringify(ler(arquivo))), `${arquivo} mudou: rode node whatsapp/robo/montar-cidinho.mjs`);
  }
  assert.ok(codigo.includes(ler("nucleo.mjs").replace(/^export /gm, "")), "nucleo.mjs mudou: rode node whatsapp/robo/montar-cidinho.mjs");
});
