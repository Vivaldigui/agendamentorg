// Why Code: transforma a resposta da function cinRoboAgendamento (ver ou cancelar o
// horario marcado com o celular de quem escreve) no texto curto do WhatsApp. A consulta
// mostra o dia e a hora entre asteriscos (e o primeiro nome): e desse texto que sai o
// CANCELAR seguinte (preparar-cidinho.js, passo 3), que cancela so o horario mostrado.
// Toda resposta termina com algo que a pessoa consegue fazer sozinha.
// Constantes (montar-entrada.mjs): SITE, LINK_CONSULTAR
const p = $('Preparar Cidinho').first().json;
const r = $input.first().json || {};
const quando = r.quando ? '*' + r.quando + '*' : '';
const qual = r.quando ? ' (' + r.quando + ')' : '';
const semResposta = r.error || typeof r.ok !== 'boolean' || (r.ok === false && r.motivo === 'erro');
// A function manda a data pronta ("segunda, 04/01, às 8h") quando o agendamento esta cancelado.
const novasVagas = r.proximasVagas ? 'Novas vagas: ' + r.proximasVagas + '. ' + SITE : 'A data das próximas vagas está no site: ' + SITE;
const PELO_SITE = 'pelo site, com o CPF, a data de nascimento e o celular informado ao marcar: ' + LINK_CONSULTAR;
// Mais de um horario marcado com este celular (gente da mesma familia): a lista numerada.
const lista = Array.isArray(r.lista) ? r.lista.filter((a) => a && a.quando) : [];
const textoDaLista = () => [
  'Neste celular há ' + lista.length + ' horários marcados:',
  ...lista.map((a, i) => '*' + (i + 1) + '.* ' + (a.primeiroNome ? a.primeiroNome + ': ' : '') + '*' + a.quando + '*'),
  'Para cancelar um deles, responda ' + (lista.length === 2 ? '*CANCELAR 1* ou *CANCELAR 2*' : '*CANCELAR* e o número (por exemplo, *CANCELAR 1*)') + '.',
].join('\n');
let resposta;
let evento;
if (semResposta) {
  evento = 'falha_agendamento';
  resposta = 'Não consegui consultar agora. 🙏 Tente de novo daqui a alguns minutos ou veja ' + PELO_SITE;
} else if (r.ok === false && r.motivo === 'nao_encontrado') {
  evento = 'agendamento_nao_encontrado';
  resposta = 'Não achei horário marcado com este número de WhatsApp.\nSe você marcou com outro celular, veja ou cancele ' + PELO_SITE;
} else if (r.ok === false && r.motivo === 'varios' && lista.length > 1) {
  evento = 'agendamento_varios';
  resposta = textoDaLista();
} else if (p.acao === 'cancelar' && r.ok === true && r.cancelado === true) {
  evento = 'cancelamento';
  resposta = 'Pronto! ✅ ' + (r.primeiroNome ? 'O horário de ' + r.primeiroNome + (quando ? ', ' + quando + ',' : '') : 'Seu horário' + (quando ? ' de ' + quando : '')) + ' foi *cancelado*.\n' + novasVagas;
} else {
  evento = p.acao === 'cancelar' ? 'cancelamento_recusado' : 'consulta';
  switch (r.situacao) {
    case 'agendado':
      resposta = lista.length > 1
        ? textoDaLista()
        : (r.primeiroNome ? 'O RG de *' + r.primeiroNome + '* está marcado para ' : 'Seu RG está marcado para ') + (quando || 'um horário desta semana') + ', na Câmara.\nLeve a certidão (original, digital ou autenticada), o CPF e o comprovante de endereço.\nPara cancelar, responda *CANCELAR*.';
      break;
    case 'passou':
      resposta = 'O horário desse agendamento' + qual + ' já passou.\nSe você foi atendido, a carteira chega pelos Correios em até 15 dias úteis. Se faltou sem cancelar, novo agendamento na Câmara só depois de 2 meses.';
      break;
    case 'atendido':
      resposta = 'Esse atendimento' + qual + ' já foi feito. A carteira chega pelos Correios em até 15 dias úteis; acompanhe no MG App.';
      break;
    case 'faltou':
      resposta = 'Consta falta nesse agendamento' + qual + '. Por isso, novo agendamento na Câmara só depois de 2 meses: a data aparece na tela ao tentar agendar.\nPrecisa antes? A *Secretaria de Desenvolvimento Econômico* de Itanhandu também faz RG. Vá até lá para se informar: Rua Nicolau Scarpa, 332, Centro, das 8h às 17h. Telefone: (35) 3361-4523.';
      break;
    case 'cancelado':
      resposta = 'Esse agendamento' + qual + ' está *cancelado*.\n' + novasVagas;
      break;
    default:
      resposta = 'Não consegui ver a situação desse agendamento. Veja ' + PELO_SITE;
  }
}
return [{ json: { resposta, evento } }];
