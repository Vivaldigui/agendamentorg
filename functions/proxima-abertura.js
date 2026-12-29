"use strict";

// Quantas vagas a proxima abertura traz e para quais dias. Serve para a tela
// "Agora nao tem vaga" do site dizer "Serao 50 vagas, para os dias 4 a 8 de
// janeiro", junto da data que ela ja mostrava.
//
// So existe quando o servidor sabe de antemao o que vai publicar: automacao
// semanal ligada e data anunciada (dataNovasVagas) igual a segunda-feira de uma
// semana com atendimento. Aviso digitado a mao pela recepcao, automacao
// desligada, semana pausada ou toda bloqueada: null, e o site fica so com a
// data, como antes.
//
// E leitura pura da configuracao da agenda: nao le agendamento nenhum e nao
// carrega dado de pessoa.

const { dataISOValida, planoSemana } = require("./agenda-automation");
const { gradeDetalhadaParaData } = require("./agenda-grade");

function dataBrParaISO(texto) {
  const partes = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(texto || "").trim());
  if (!partes) return "";
  const dataISO = `${partes[3]}-${partes[2]}-${partes[1]}`;
  return dataISOValida(dataISO) ? dataISO : "";
}

// `agenda` e a agenda ja processada (processarAgenda, em index.js): traz
// dataNovasVagas, automacaoSemanal, as grades e os dias ja publicados.
function proximaAberturaPublica(agenda, hoje) {
  if (!agenda || typeof agenda !== "object") return null;
  const dataISO = dataBrParaISO(agenda.dataNovasVagas);
  if (!dataISO || dataISO < String(hoje || "")) return null;

  const automacao = agenda.automacaoSemanal;
  if (!automacao || automacao.ativa === false) return null;

  const plano = planoSemana(automacao, dataISO);
  // A abertura anunciada precisa ser a da propria semana planejada.
  if (plano.segunda !== dataISO) return null;

  // Dia que a recepcao ja publicou a mao esta na agenda de hoje, com as vagas
  // contadas la: nao entra de novo na promessa.
  const publicados = Array.isArray(agenda.dias) ? agenda.dias : [];
  const datas = plano.datas.filter((data) => !publicados.includes(data));
  if (!datas.length) return null;

  const vagas = datas.reduce((total, data) => total
    + gradeDetalhadaParaData(agenda, data).reduce((soma, horario) => soma + horario.vagas, 0), 0);
  if (!Number.isInteger(vagas) || vagas < 1) return null;

  return {
    dataISO,
    de: datas[0],
    ate: datas[datas.length - 1],
    dias: datas.length,
    vagas
  };
}

module.exports = { proximaAberturaPublica };
