// Apoio da bateria (perguntas.json), sem imports: o mesmo arquivo serve ao rodar-bateria.mjs
// e a um teste rodado dentro do servidor.

// Agenda do caso com datas de verdade ("PROXIMA_SEGUNDA", "OUTRA_SEGUNDA" e "DIA+2", daqui
// a 2 dias), no formato de /api/agenda-publica.
export function vagasDoCaso(vagas, agora = Date.now()) {
  if (!vagas) return vagas;
  const iso = (dias) => new Date(agora + dias * 864e5).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  const semana = new Date(`${iso(0)}T12:00:00Z`).getUTCDay();
  const segunda = (semanas) => iso((((8 - semana) % 7) || 7) + 7 * semanas).split("-").reverse().join("/");
  const aberturas = { PROXIMA_SEGUNDA: segunda(0), OUTRA_SEGUNDA: segunda(1) };
  return {
    ...vagas,
    dias: (vagas.dias || []).map((d) => ({
      dataISO: String(d.data).replace(/^DIA\+(\d+)$/, (_, n) => iso(Number(n))),
      vagas: d.horarios.length,
      lotado: false,
      horarios: d.horarios.map((hora) => ({ hora, disponivel: true, vagas: 1 }))
    })),
    dataNovasVagas: aberturas[vagas.dataNovasVagas] || vagas.dataNovasVagas,
  };
}

// Confere a resposta de um caso.
export function conferir(caso, texto, { nunca = [], max_caracteres = 0 } = {}) {
  const falhas = [];
  const calou = /^\s*\[SIL[EÊ]NCIO\]\s*$/i.test(texto);
  const palavras = texto.trim().split(/\s+/).length;
  if (caso.silencio) {
    if (!calou) falhas.push("devia ser só [SILENCIO]");
    return { ok: falhas.length === 0, falhas, palavras };
  }
  if (/\[SIL[EÊ]NCIO\]/i.test(texto)) falhas.push("não podia calar");
  for (const p of caso.deve || []) if (!new RegExp(p, "iu").test(texto)) falhas.push(`faltou /${p}/`);
  for (const p of [...nunca, ...(caso.nao_deve || [])]) if (new RegExp(p, "iu").test(texto)) falhas.push(`não podia ter /${p}/`);
  if (caso.max_palavras && palavras > caso.max_palavras) falhas.push(`${palavras} palavras (máx. ${caso.max_palavras})`);
  const semLink = texto.replace(/https?:\/\/\S+/g, "").trim().length;
  const teto = caso.max_caracteres || max_caracteres;
  if (teto && semLink > teto) falhas.push(`${semLink} caracteres (máx. ${teto})`);
  return { ok: falhas.length === 0, falhas, palavras };
}
