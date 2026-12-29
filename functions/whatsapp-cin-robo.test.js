"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const {
  tokenConfere,
  sha256Hex,
  situacaoDoAgendamento,
  criarServicoRoboAgendamento
} = require("./whatsapp-cin-robo");
const { telefoneDocId } = require("./limites-agendamento");

const TOKEN = "t".repeat(40);
const HASH = sha256Hex(TOKEN);
const TEL = "5535998765432";
const AG = {
  nome: "MARIA da silva",
  cpf: "123.456.789-09",
  telefone: "(35) 99876-5432",
  dataISO: "2026-11-27",
  hora: "14:30",
  protocolo: "CIN-AB12CD34",
  status: "agendado",
  ativo: true,
  slotId: "2026-11-27_14:30"
};
const cpfDocId = (cpf) => "cpf_" + crypto.createHash("sha256").update(cpf).digest("hex");
const ativo = (d) => d.ativo !== false && !["cancelado", "cancelado_cidadao", "cancelado_camara"].includes(d.status);

// Firestore falso: colecao/documento e transacao com leituras antes das escritas.
function ambiente({ futuro = true, dataNovasVagas } = {}) {
  const registros = new Map();
  const referencia = (path) => ({ id: path.split("/").at(-1), path });
  const snapshot = (ref) => ({ id: ref.id, ref, exists: registros.has(ref.path), data: () => registros.get(ref.path) });
  const db = {
    collection(nome) {
      return {
        // O robo nao procura mais por campo: so le documentos pelo id.
        where() { throw new Error("o robo nao deve consultar por campo"); },
        doc(id) {
          const ref = referencia(`${nome}/${id}`);
          return { ...ref, get: async () => snapshot(ref) };
        }
      };
    },
    async runTransaction(fn) {
      const escritas = [];
      const r = await fn({
        async get(ref) { assert.equal(escritas.length, 0, "leituras antes das escritas"); return snapshot(ref); },
        set(ref, dados, opcoes) { escritas.push(() => registros.set(ref.path, opcoes && opcoes.merge ? { ...registros.get(ref.path), ...dados } : dados)); },
        delete(ref) { escritas.push(() => registros.delete(ref.path)); }
      });
      escritas.forEach((e) => e());
      return r;
    }
  };
  const servico = criarServicoRoboAgendamento({
    db,
    hashTokenEsperado: HASH,
    cpfDocId,
    agendamentoEstaAtivo: ativo,
    horarioFuturo: () => futuro,
    hojeISO: () => "2026-11-22",
    dataNovasVagas,
    agora: () => new Date("2026-11-22T15:00:00Z")
  });
  return { registros, servico };
}

// Grava o agendamento como o site grava: o documento, a vaga, o indice do CPF e
// o indice do celular (telefones_agendados), que e por onde o robo acha.
function agendar(registros, id, dados = {}) {
  const ag = { ...AG, ...dados };
  registros.set(`dados_cidadaos/${id}`, ag);
  registros.set(`vagas_ocupadas/${ag.slotId}`, { agendamentoId: id });
  const cpfNum = ag.cpf.replace(/\D/g, "");
  registros.set(`cpfs_agendados/${cpfDocId(cpfNum)}`, { agendamentoId: id });
  const indice = `telefones_agendados/${telefoneDocId(ag.telefone.replace(/\D/g, ""))}`;
  const ids = (registros.get(indice) || { agendamentoIds: [] }).agendamentoIds;
  registros.set(indice, { agendamentoIds: [...ids, id] });
  return ag;
}

function pedido(corpo, token = TOKEN) {
  const saida = {};
  const req = { method: "POST", body: corpo, get: (h) => (h.toLowerCase() === "x-cin-robo" ? token : undefined) };
  const res = {
    set() { return res; },
    status(s) { saida.status = s; return res; },
    json(j) { saida.json = j; return res; }
  };
  return { req, res, saida };
}

test("token: confere pelo SHA-256 e recusa vazio, curto ou hash ausente", () => {
  assert.equal(tokenConfere(TOKEN, HASH), true);
  assert.equal(tokenConfere(TOKEN, HASH.toUpperCase()), true);
  assert.equal(tokenConfere("x".repeat(40), HASH), false);
  assert.equal(tokenConfere("curto", sha256Hex("curto")), false);
  assert.equal(tokenConfere(TOKEN, ""), false, "sem hash configurado, nada passa");
  assert.equal(tokenConfere(undefined, HASH), false);
});

test("situacao: agendado, passou, atendido, faltou, cancelado", () => {
  assert.equal(situacaoDoAgendamento({ status: "agendado" }, true, true), "agendado");
  assert.equal(situacaoDoAgendamento({ status: "remarcado" }, true, false), "passou");
  assert.equal(situacaoDoAgendamento({ status: "compareceu" }, true, false), "atendido");
  assert.equal(situacaoDoAgendamento({ status: "nao_compareceu" }, true, false), "faltou");
  assert.equal(situacaoDoAgendamento({ status: "cancelado_cidadao" }, false, true), "cancelado");
});

test("consulta: acha pelo celular de quem escreve; sem CPF nem nome inteiro na resposta", async () => {
  const { registros, servico } = ambiente();
  agendar(registros, "ag1");
  const r = await servico.consultar({ telefone: TEL });
  assert.deepEqual(r, {
    ok: true, situacao: "agendado", dataISO: "2026-11-27", hora: "14:30",
    quando: "sexta, 27/11, às 14h30", primeiroNome: "Maria", podeCancelar: true, quantos: 1
  });
  assert.equal(JSON.stringify(r).includes("123"), false, "nada do CPF");
  assert.equal(JSON.stringify(r).includes("CIN-"), false, "o codigo nao vai na resposta");
});

test("consulta: outro celular nao acha nada, e o indice nao vale sozinho", async () => {
  const { registros, servico } = ambiente();
  agendar(registros, "ag1");
  assert.deepEqual(await servico.consultar({ telefone: "5535911112222" }), { ok: false, motivo: "nao_encontrado" });
  assert.deepEqual(await servico.consultar({ telefone: "" }), { ok: false, motivo: "nao_encontrado" });
  // Indice de outro celular apontando para este agendamento: o telefone do
  // documento e conferido de novo, e nada aparece.
  registros.set(`telefones_agendados/${telefoneDocId("35911112222")}`, { agendamentoIds: ["ag1"] });
  assert.deepEqual(await servico.consultar({ telefone: "5535911112222" }), { ok: false, motivo: "nao_encontrado" });
  // Indice apontando para documento que nao existe mais.
  registros.set(`telefones_agendados/${telefoneDocId("35911113333")}`, { agendamentoIds: ["sumiu"] });
  assert.deepEqual(await servico.consultar({ telefone: "5535911113333" }), { ok: false, motivo: "nao_encontrado" });
});

test("consulta: dois horarios no mesmo celular vem em lista, do mais proximo ao mais distante", async () => {
  const { registros, servico } = ambiente();
  agendar(registros, "ag2", { nome: "João Pedro", cpf: "987.654.321-00", hora: "15:00", slotId: "2026-11-27_15:00" });
  agendar(registros, "ag1");
  const r = await servico.consultar({ telefone: TEL });
  assert.equal(r.ok, true);
  assert.equal(r.quantos, 2);
  assert.deepEqual(r.lista.map((a) => [a.primeiroNome, a.quando]), [
    ["Maria", "sexta, 27/11, às 14h30"],
    ["João", "sexta, 27/11, às 15h"]
  ]);
  assert.equal(r.primeiroNome, "Maria", "os campos de cima sao os do primeiro da lista");
});

test("consulta: sem horario valendo, a resposta diz como ficou o mais recente", async () => {
  const { registros, servico } = ambiente();
  agendar(registros, "ag1", { status: "cancelado_cidadao", ativo: false });
  const r = await servico.consultar({ telefone: TEL });
  assert.equal(r.ok, true);
  assert.equal(r.situacao, "cancelado");
  assert.equal(r.quantos, 0);
  assert.equal("lista" in r, false);
});

test("cancelamento: libera a vaga e o CPF, marca canceladoPor whatsapp", async () => {
  const { registros, servico } = ambiente();
  agendar(registros, "ag1");
  const r = await servico.cancelar({ telefone: TEL, quando: "sexta, 27/11, às 14h30" });
  assert.equal(r.ok, true);
  assert.equal(r.cancelado, true);
  assert.equal(r.quando, "sexta, 27/11, às 14h30");
  const ag = registros.get("dados_cidadaos/ag1");
  assert.equal(ag.status, "cancelado_cidadao");
  assert.equal(ag.canceladoPor, "whatsapp");
  assert.equal(ag.ativo, false);
  assert.equal(registros.has("vagas_ocupadas/2026-11-27_14:30"), false, "vaga liberada");
  assert.equal(registros.has(`cpfs_agendados/${cpfDocId("12345678909")}`), false, "CPF liberado");
  const deNovo = await servico.cancelar({ telefone: TEL, quando: "sexta, 27/11, às 14h30" });
  assert.equal(deNovo.ok, false);
  assert.equal(deNovo.motivo, "nao_pode_cancelar");
  assert.equal(deNovo.situacao, "cancelado");
});

test("cancelamento: vaga e CPF ja reapontados para outro agendamento ficam (B5)", async () => {
  const { registros, servico } = ambiente();
  agendar(registros, "ag1");
  registros.set("vagas_ocupadas/2026-11-27_14:30", { agendamentoId: "ag2" });
  registros.set(`cpfs_agendados/${cpfDocId("12345678909")}`, { agendamentoId: "ag2" });
  const r = await servico.cancelar({ telefone: TEL });
  assert.equal(r.ok, true);
  assert.deepEqual(registros.get("vagas_ocupadas/2026-11-27_14:30"), { agendamentoId: "ag2" });
  assert.deepEqual(registros.get(`cpfs_agendados/${cpfDocId("12345678909")}`), { agendamentoId: "ag2" });
});

test("cancelamento: horario que ja passou nao cancela", async () => {
  const { registros, servico } = ambiente({ futuro: false });
  agendar(registros, "ag1");
  const r = await servico.cancelar({ telefone: TEL });
  assert.equal(r.ok, false);
  assert.equal(r.motivo, "nao_pode_cancelar");
  assert.equal(r.situacao, "passou");
  assert.equal(registros.get("dados_cidadaos/ag1").status, "agendado");
});

test("cancelamento: outro celular nao cancela o horario de ninguem", async () => {
  const { registros, servico } = ambiente();
  agendar(registros, "ag1");
  registros.set(`telefones_agendados/${telefoneDocId("35911112222")}`, { agendamentoIds: ["ag1"] });
  const r = await servico.cancelar({ telefone: "5535911112222", quando: "sexta, 27/11, às 14h30" });
  assert.deepEqual(r, { ok: false, motivo: "nao_encontrado" });
  assert.equal(registros.get("dados_cidadaos/ag1").status, "agendado");
});

test("cancelamento: o CANCELAR vale so para o horario que a conversa mostrou", async () => {
  const { registros, servico } = ambiente();
  agendar(registros, "ag1");
  // A pessoa viu outro dia na conversa (o horario mudou depois): nada e cancelado.
  const r = await servico.cancelar({ telefone: TEL, quando: "quinta, 26/11, às 9h" });
  assert.deepEqual(r, { ok: false, motivo: "nao_encontrado" });
  assert.equal(registros.get("dados_cidadaos/ag1").status, "agendado");
  // Do jeito que o n8n devolve: outra caixa e espaco sobrando ainda conferem.
  const certo = await servico.cancelar({ telefone: TEL, quando: " Sexta, 27/11,  ÀS 14h30 " });
  assert.equal(certo.cancelado, true);
});

test("cancelamento: com dois horarios no celular, so cancela o que foi apontado", async () => {
  const { registros, servico } = ambiente();
  agendar(registros, "ag1");
  agendar(registros, "ag2", { nome: "João Pedro", cpf: "987.654.321-00", hora: "15:00", slotId: "2026-11-27_15:00" });
  const semApontar = await servico.cancelar({ telefone: TEL });
  assert.equal(semApontar.ok, false);
  assert.equal(semApontar.motivo, "varios");
  assert.equal(semApontar.quantos, 2);
  assert.equal(registros.get("dados_cidadaos/ag1").status, "agendado");
  assert.equal(registros.get("dados_cidadaos/ag2").status, "agendado");

  const r = await servico.cancelar({ telefone: TEL, quando: "sexta, 27/11, às 15h", nome: "joao" });
  assert.equal(r.cancelado, true);
  assert.equal(r.primeiroNome, "João");
  assert.equal(registros.get("dados_cidadaos/ag2").status, "cancelado_cidadao");
  assert.equal(registros.get("dados_cidadaos/ag1").status, "agendado", "o outro horario fica");
  assert.equal(registros.has("vagas_ocupadas/2026-11-27_14:30"), true);
});

test("cancelamento: dois horarios na mesma hora pedem o nome; nome igual nao cancela", async () => {
  const { registros, servico } = ambiente();
  agendar(registros, "ag1");
  agendar(registros, "ag2", { nome: "João Pedro", cpf: "987.654.321-00", slotId: "2026-11-27_14:30_2" });
  const soHora = await servico.cancelar({ telefone: TEL, quando: "sexta, 27/11, às 14h30" });
  assert.equal(soHora.motivo, "varios");
  const comNome = await servico.cancelar({ telefone: TEL, quando: "sexta, 27/11, às 14h30", nome: "Maria" });
  assert.equal(comNome.cancelado, true);
  assert.equal(registros.get("dados_cidadaos/ag2").status, "agendado");

  const outro = ambiente();
  agendar(outro.registros, "ag1");
  agendar(outro.registros, "ag2", { nome: "Maria Clara", cpf: "987.654.321-00", slotId: "2026-11-27_14:30_2" });
  const iguais = await outro.servico.cancelar({ telefone: TEL, quando: "sexta, 27/11, às 14h30", nome: "Maria" });
  assert.equal(iguais.motivo, "varios", "sem como distinguir, a pessoa cancela pelo site");
  assert.equal(outro.registros.get("dados_cidadaos/ag1").status, "agendado");
  assert.equal(outro.registros.get("dados_cidadaos/ag2").status, "agendado");
});

test("cancelado: a resposta leva a data das proximas vagas, sem depender dela", async () => {
  const pedir = async (acao, dataNovasVagas) => {
    const { registros, servico } = ambiente({ dataNovasVagas });
    agendar(registros, "ag1");
    const p = pedido({ acao, telefone: TEL });
    await servico.atender(p.req, p.res);
    assert.equal(p.saida.status, 200);
    assert.equal(registros.get("dados_cidadaos/ag1").status, acao === "cancelar" ? "cancelado_cidadao" : "agendado");
    return p.saida.json;
  };
  const comData = await pedir("cancelar", async () => "30/11/2026");
  assert.deepEqual([comData.cancelado, comData.proximasVagas], [true, "segunda, 30/11, às 8h"]);
  // O cancelamento ja foi feito: falha ao ler a data nao pode virar erro para a pessoa.
  const semData = await pedir("cancelar", async () => { throw new Error("fora do ar"); });
  assert.deepEqual([semData.cancelado, semData.proximasVagas], [true, ""]);
  assert.equal((await pedir("cancelar", undefined)).proximasVagas, "");
  assert.equal("proximasVagas" in (await pedir("consultar", async () => "30/11/2026")), false, "quem esta marcado nao precisa dela");
});

test("http: token, metodo e acao; status do disjuntor e dos envios do dia", async () => {
  const { registros, servico } = ambiente();
  agendar(registros, "ag1");
  registros.set("whatsapp_controle/disjuntor", { ativo: true });
  registros.set("whatsapp_controle/dia_2026-11-22", { enviados: 7 });

  let p = pedido({ acao: "consultar", telefone: TEL }, "errado".repeat(8));
  await servico.atender(p.req, p.res);
  assert.equal(p.saida.status, 401);

  p = pedido({ acao: "apagar" });
  await servico.atender(p.req, p.res);
  assert.equal(p.saida.status, 400);

  p = pedido({ acao: "consultar", telefone: "(35) 99876-5432" });
  await servico.atender(p.req, p.res);
  assert.equal(p.saida.status, 200);
  assert.equal(p.saida.json.situacao, "agendado");

  p = pedido({ acao: "status" });
  await servico.atender(p.req, p.res);
  assert.deepEqual(p.saida.json, { ok: true, disjuntor: true, enviadosHoje: 7 });

  const get = pedido({});
  get.req.method = "GET";
  await servico.atender(get.req, get.res);
  assert.equal(get.saida.status, 405);
});

test("http: o fluxo antigo do n8n ainda manda o codigo, e ele e ignorado", async () => {
  const { registros, servico } = ambiente();
  agendar(registros, "ag1");
  // Codigo de outro agendamento, celular certo: vale o celular.
  let p = pedido({ acao: "consultar", protocolo: "CIN-ZZZZZZZZ", telefone: TEL });
  await servico.atender(p.req, p.res);
  assert.equal(p.saida.json.situacao, "agendado");
  // Codigo certo, celular de outra pessoa: nao acha.
  p = pedido({ acao: "cancelar", protocolo: "CIN-AB12CD34", telefone: "5535911112222" });
  await servico.atender(p.req, p.res);
  assert.deepEqual(p.saida.json, { ok: false, motivo: "nao_encontrado" });
  assert.equal(registros.get("dados_cidadaos/ag1").status, "agendado");
  // O cancelamento do fluxo antigo, sem "quando", ainda funciona com um horario so.
  p = pedido({ acao: "cancelar", protocolo: "CIN-AB12CD34", telefone: TEL });
  await servico.atender(p.req, p.res);
  assert.equal(p.saida.json.cancelado, true);
});
