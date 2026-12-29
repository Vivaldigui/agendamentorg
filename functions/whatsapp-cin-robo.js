"use strict";

// Consulta e cancelamento do agendamento pelo WhatsApp do RG.
// Pedido do responsavel em 22/11/2026: "cancelar e consultar pelo chat, para
// aqueles que nao conseguem."
//
// Quem chama: o fluxo de entrada do n8n da Camara (CinWhatsEntrada1), com o
// token no cabecalho X-Cin-Robo. Aqui fica so o SHA-256 dele
// (WHATSAPP_CIN_ROBO_TOKEN_SHA256 no .env do projeto); sem ele, tudo e recusado.
//
// Ate 28/12/2026 a pessoa mandava o codigo CIN-XXXXXXXX, e o celular tinha de
// ser o do cadastro. O codigo saiu a pedido do responsavel: confundia as
// pessoas, que achavam que tinham de leva-lo no dia do atendimento. A chave
// passou a ser so o celular que escreve. O WhatsApp garante de quem e o numero,
// e o agendamento e achado pelo indice telefones_agendados, o mesmo do teto por
// celular, gravado quando a pessoa marca pelo site. Agendamento feito pela
// recepcao (encaixe) nao entra no indice: a resposta e "nao encontrado", e a
// pessoa usa o site.
//
// A resposta nunca leva CPF, nascimento nem nome inteiro: so o primeiro nome, o
// dia e a hora.
//
// Um celular pode ter mais de um horario (o teto e 2: gente da mesma familia).
// A consulta devolve a lista. O cancelamento so acontece quando o pedido aponta
// um unico horario: "quando" (o dia e a hora, do jeito que a consulta mostrou)
// e, se preciso, "nome" (o primeiro nome). Assim o CANCELAR vale para o horario
// que a pessoa viu na conversa, e nao para outro marcado depois.
//
// O cancelamento repete a transacao do site (cancelarAgendamentoCidadao): so
// horario futuro, e so apaga a vaga e os indices de CPF que ainda apontam para
// este agendamento (contencao B5). canceladoPor "whatsapp": o gatilho dos
// avisos nao manda a mensagem de cancelamento, que o robo ja deu na conversa.

const crypto = require("node:crypto");
const { telefoneWhatsApp, dataPorExtenso, horaFalada, primeiroNome, quandoAbremAsVagas } = require("./whatsapp-cin");
const { telefoneDocId } = require("./limites-agendamento");

const ACOES = new Set(["consultar", "cancelar", "status"]);
// O indice guarda poucos ids por celular (o teto e 2); o corte e so uma trava.
const MAX_AGENDAMENTOS_POR_CELULAR = 20;

function sha256Hex(texto) {
  return crypto.createHash("sha256").update(String(texto), "utf8").digest("hex");
}

// Compara em tempo constante o SHA-256 do token recebido com o esperado.
function tokenConfere(recebido, hashEsperado) {
  const esperado = String(hashEsperado || "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(esperado) || typeof recebido !== "string" || recebido.length < 32) return false;
  const a = Buffer.from(sha256Hex(recebido), "hex");
  const b = Buffer.from(esperado, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function quandoFalado(dataISO, hora) {
  const dia = dataPorExtenso(dataISO).replace("-feira", "");
  const h = horaFalada(hora);
  return dia && h ? `${dia}, às ${h}` : dia;
}

// Para comparar o que o n8n devolve com o que a consulta mostrou: sem acento,
// sem maiuscula e sem espaco sobrando.
function textoSimples(valor) {
  return String(valor || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

// agendado: vale e o horario ainda nao chegou (pode cancelar)
// passou: vale, mas o horario ja passou; atendido; faltou; cancelado
function situacaoDoAgendamento(dados, ativo, futuro) {
  const status = String(dados && dados.status || "agendado");
  if (status === "compareceu") return "atendido";
  if (status === "nao_compareceu") return "faltou";
  if (!ativo) return "cancelado";
  return futuro ? "agendado" : "passou";
}

function criarServicoRoboAgendamento({
  db,
  hashTokenEsperado,
  cpfDocId,
  agendamentoEstaAtivo,
  horarioFuturo,
  hojeISO = () => new Date().toISOString().slice(0, 10),
  dataNovasVagas = async () => "",
  agora = () => new Date(),
  registrar = () => {}
}) {
  function resumo(dados) {
    const ativo = agendamentoEstaAtivo(dados);
    const futuro = horarioFuturo(dados.dataISO, dados.hora);
    const situacao = situacaoDoAgendamento(dados, ativo, futuro);
    return {
      situacao,
      dataISO: dados.dataISO || "",
      hora: dados.hora || "",
      quando: quandoFalado(dados.dataISO, dados.hora),
      primeiroNome: primeiroNome(dados.nome),
      podeCancelar: situacao === "agendado"
    };
  }

  // Os agendamentos deste celular, do mais proximo para o mais distante. O
  // indice so mostra o caminho: o telefone de cada documento e conferido de novo.
  // "telefone" chega como 55 + DDD + numero; o indice usa DDD + numero.
  async function localizar(telefone) {
    if (!telefone) return [];
    const indice = await db.collection("telefones_agendados").doc(telefoneDocId(telefone.slice(2))).get();
    const dadosIndice = indice.exists ? indice.data() || {} : {};
    const ids = Array.isArray(dadosIndice.agendamentoIds)
      ? [...new Set(dadosIndice.agendamentoIds.filter((id) => typeof id === "string" && id))].slice(0, MAX_AGENDAMENTOS_POR_CELULAR)
      : [];
    if (!ids.length) return [];
    const docs = await Promise.all(ids.map((id) => db.collection("dados_cidadaos").doc(id).get()));
    return docs
      .filter((doc) => doc.exists && telefoneWhatsApp((doc.data() || {}).telefone) === telefone)
      .map((doc) => ({ ref: doc.ref, id: doc.id, dados: doc.data(), resumo: resumo(doc.data()) }))
      .sort((x, y) => `${x.resumo.dataISO}T${x.resumo.hora}`.localeCompare(`${y.resumo.dataISO}T${y.resumo.hora}`)
        || x.id.localeCompare(y.id));
  }

  // O horario que ainda vale, ou a lista deles. Sem nenhum valendo, o mais
  // recente dos outros (passou, atendido, faltou ou cancelado), para a resposta
  // dizer o que aconteceu com ele.
  async function consultar({ telefone }) {
    const todos = await localizar(telefone);
    if (!todos.length) return { ok: false, motivo: "nao_encontrado" };
    const marcados = todos.filter((a) => a.resumo.situacao === "agendado");
    const principal = marcados[0] || todos[todos.length - 1];
    return {
      ok: true,
      ...principal.resumo,
      quantos: marcados.length,
      ...(marcados.length > 1 ? { lista: marcados.map((a) => a.resumo) } : {})
    };
  }

  async function cancelar({ telefone, quando = "", nome = "" }) {
    const todos = await localizar(telefone);
    if (!todos.length) return { ok: false, motivo: "nao_encontrado" };
    const apontado = (a) => (!quando || textoSimples(a.resumo.quando) === textoSimples(quando))
      && (!nome || textoSimples(a.resumo.primeiroNome) === textoSimples(nome));
    const alvos = todos.filter((a) => a.resumo.situacao === "agendado" && apontado(a));
    if (!alvos.length) {
      // O horario apontado nao esta mais marcado: a resposta diz como ele ficou.
      const outro = todos.filter((a) => a.resumo.situacao !== "agendado" && apontado(a)).pop();
      return outro ? { ok: false, motivo: "nao_pode_cancelar", ...outro.resumo } : { ok: false, motivo: "nao_encontrado" };
    }
    // Mais de um horario cabe no pedido: nada e cancelado; a conversa pergunta qual.
    if (alvos.length > 1) {
      return { ok: false, motivo: "varios", quantos: alvos.length, lista: alvos.map((a) => a.resumo) };
    }
    const achado = alvos[0];
    let resultado = { ok: false, motivo: "erro" };
    await db.runTransaction(async (t) => {
      const agDoc = await t.get(achado.ref);
      const dados = agDoc.exists ? agDoc.data() : null;
      // Relido dentro da transacao: o celular ainda confere e o horario e o mesmo?
      if (!dados || telefoneWhatsApp(dados.telefone) !== telefone) {
        resultado = { ok: false, motivo: "nao_encontrado" };
        return;
      }
      const atual = resumo(dados);
      if (atual.dataISO !== achado.resumo.dataISO || atual.hora !== achado.resumo.hora) {
        resultado = { ok: false, motivo: "nao_encontrado" };
        return;
      }
      if (!atual.podeCancelar) {
        resultado = { ok: false, motivo: "nao_pode_cancelar", ...atual };
        return;
      }
      const slotId = dados.slotId || `${dados.dataISO}_${dados.hora}`;
      const slotRef = slotId && slotId !== "undefined_undefined" ? db.collection("vagas_ocupadas").doc(slotId) : null;
      const cpfNum = String(dados.cpf || "").replace(/\D/g, "");
      const cpfDocIds = cpfNum.length === 11 ? [...new Set([cpfDocId(cpfNum), cpfNum])] : [];
      // Toda leitura antes de qualquer escrita na transacao.
      const [slotDoc, cpfDocs] = await Promise.all([
        slotRef ? t.get(slotRef) : Promise.resolve(null),
        Promise.all(cpfDocIds.map((id) => t.get(db.collection("cpfs_agendados").doc(id))))
      ]);
      if (slotRef && slotDoc && slotDoc.exists && (slotDoc.data() || {}).agendamentoId === achado.id) {
        t.delete(slotRef);
      }
      const agoraISO = agora().toISOString();
      t.set(achado.ref, {
        status: "cancelado_cidadao",
        canceladoEm: agoraISO,
        canceladoPor: "whatsapp",
        statusAtualizadoEm: agoraISO,
        ativo: false
      }, { merge: true });
      cpfDocs.forEach((doc, i) => {
        if (doc.exists && (doc.data() || {}).agendamentoId === achado.id) {
          t.delete(db.collection("cpfs_agendados").doc(cpfDocIds[i]));
        }
      });
      resultado = { ok: true, cancelado: true, ...atual, situacao: "cancelado", podeCancelar: false };
    });
    return resultado;
  }

  // Para o resumo diario do n8n: disjuntor dos avisos e quantos sairam hoje.
  async function status() {
    const controle = db.collection("whatsapp_controle");
    const [disjuntor, dia] = await Promise.all([
      controle.doc("disjuntor").get(),
      controle.doc(`dia_${hojeISO()}`).get()
    ]);
    const d = dia.exists ? dia.data() || {} : {};
    return {
      ok: true,
      disjuntor: disjuntor.exists && (disjuntor.data() || {}).ativo === true,
      enviadosHoje: Number(d.enviados) || 0
    };
  }

  async function atender(req, res) {
    res.set("Cache-Control", "no-store");
    if (req.method !== "POST") {
      res.status(405).json({ ok: false, motivo: "metodo" });
      return;
    }
    if (!tokenConfere(req.get("x-cin-robo"), hashTokenEsperado)) {
      res.status(401).json({ ok: false, motivo: "nao_autorizado" });
      return;
    }
    const corpo = req.body && typeof req.body === "object" ? req.body : {};
    const acao = String(corpo.acao || "");
    if (!ACOES.has(acao)) {
      res.status(400).json({ ok: false, motivo: "acao" });
      return;
    }
    try {
      if (acao === "status") {
        res.status(200).json(await status());
        return;
      }
      // O fluxo antigo do n8n ainda manda "protocolo": e ignorado.
      const telefone = telefoneWhatsApp(corpo.telefone);
      const r = acao === "cancelar"
        ? await cancelar({ telefone, quando: String(corpo.quando || "").slice(0, 80), nome: String(corpo.nome || "").slice(0, 60) })
        : await consultar({ telefone });
      // "Novas vagas: segunda, 04/01, às 8h". O cancelamento ja esta feito: sem a data,
      // o robo manda ver no site.
      if (r.situacao === "cancelado") {
        r.proximasVagas = await dataNovasVagas().then((data) => quandoAbremAsVagas(data, agora().getTime())).catch(() => "");
      }
      registrar({ acao, ok: r.ok, motivo: r.motivo || "", situacao: r.situacao || "", quantos: r.quantos || 0 });
      res.status(200).json(r);
    } catch (err) {
      registrar({ acao, ok: false, motivo: "erro", erro: String(err && err.message || err).slice(0, 200) });
      res.status(500).json({ ok: false, motivo: "erro" });
    }
  }

  return { consultar, cancelar, status, atender, localizar, resumo };
}

module.exports = {
  tokenConfere,
  sha256Hex,
  quandoFalado,
  textoSimples,
  situacaoDoAgendamento,
  criarServicoRoboAgendamento
};
