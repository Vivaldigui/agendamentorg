// Why Code: transforma a resposta da function cinRoboAgendamento (consulta ou
// cancelamento pelo codigo CIN-) no texto curto do WhatsApp. O codigo vai na resposta
// da consulta: e dele que sai o CANCELAR seguinte (preparar-cidinho.js, passo 3).
// Toda resposta termina com algo que a pessoa consegue fazer sozinha.
// Constantes (montar-entrada.mjs): SITE, LINK_CONSULTAR
const p = $('Preparar Cidinho').first().json;
const r = $input.first().json || {};
const cod = p.protocolo;
const quando = r.quando ? '*' + r.quando + '*' : 'desse agendamento';
const semResposta = r.error || typeof r.ok !== 'boolean' || (r.ok === false && r.motivo === 'erro');
// A function manda a data pronta ("segunda, 04/01, às 8h") quando o agendamento esta cancelado.
const novasVagas = r.proximasVagas ? 'Novas vagas: ' + r.proximasVagas + '. ' + SITE : 'A data das próximas vagas está no site: ' + SITE;
let resposta;
let evento;
if (semResposta) {
  evento = 'falha_agendamento';
  resposta = 'Não consegui consultar agora. 🙏 Mande o código de novo daqui a alguns minutos ou use o site (CPF, data de nascimento e código): ' + LINK_CONSULTAR;
} else if (r.ok === false && r.motivo === 'nao_encontrado') {
  evento = 'protocolo_nao_encontrado';
  resposta = 'Não achei o agendamento ' + cod + ' ligado a este WhatsApp. Confira o código na mensagem de confirmação.\nSe agendou com outro celular, mande o código por ele ou use o site (CPF, data de nascimento e código): ' + LINK_CONSULTAR;
} else if (p.acao === 'cancelar' && r.ok === true && r.cancelado === true) {
  evento = 'cancelamento';
  resposta = 'Pronto! ✅ Seu RG de ' + quando + ' foi *cancelado*.\n' + novasVagas;
} else {
  evento = p.acao === 'cancelar' ? 'cancelamento_recusado' : 'consulta';
  switch (r.situacao) {
    case 'agendado':
      resposta = 'Seu RG (' + cod + ') está marcado para ' + quando + ', na Câmara.\nLeve a certidão (original, digital ou autenticada), o CPF e o comprovante de endereço.\nPara cancelar, responda *CANCELAR*.';
      break;
    case 'passou':
      resposta = 'O horário desse agendamento (' + (r.quando || cod) + ') já passou.\nSe você foi atendido, a carteira chega pelos Correios em até 15 dias úteis. Se faltou sem cancelar, novo agendamento na Câmara só depois de 2 meses.';
      break;
    case 'atendido':
      resposta = 'Esse atendimento (' + (r.quando || cod) + ') já foi feito. A carteira chega pelos Correios em até 15 dias úteis; acompanhe no MG App.';
      break;
    case 'faltou':
      resposta = 'Consta falta nesse agendamento (' + (r.quando || cod) + '). Por isso, novo agendamento na Câmara só depois de 2 meses: a data aparece na tela ao tentar agendar.\nPrecisa antes? A *Secretaria de Desenvolvimento Econômico* de Itanhandu também faz RG. Vá até lá para se informar: Rua Nicolau Scarpa, 332, Centro, das 8h às 17h. Telefone: (35) 3361-4523.';
      break;
    case 'cancelado':
      resposta = 'Esse agendamento (' + (r.quando || cod) + ') está *cancelado*.\n' + novasVagas;
      break;
    default:
      resposta = 'Não consegui ver a situação desse agendamento. Consulte pelo site (CPF, data de nascimento e código): ' + LINK_CONSULTAR;
  }
}
return [{ json: { resposta, evento } }];
