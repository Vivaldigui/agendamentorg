---
tipo: institucional
status: rascunho
slug: privacidade
titulo: "Privacidade no agendamento da CIN"
titulo_seo: "Privacidade no agendamento da CIN em Itanhandu"
descricao: "Entenda quais dados são usados no agendamento da CIN em Itanhandu, para que servem, por quanto tempo ficam guardados e quais informações ainda serão definidas."
resposta: "O agendamento usa nome, CPF, data de nascimento, telefone e e-mail opcional para administrar o atendimento. Uma rotina mensal remove identificadores de registros elegíveis com pelo menos seis meses, com exceções descritas abaixo. A Secretaria recebe solicitações pelo e-mail secretaria@itanhandu.cam.mg.gov.br enquanto a Câmara implanta suas rotinas de proteção de dados."
publicado: 2026-09-11
atualizado: 2026-12-28
conferido_por: "OpenAI Codex (rascunho não conferido)"
cluster: regras-e-contexto
escopos: [local]
fatos: [operador_posto, lgpd_status, privacidade_dados_finalidade_retencao, privacidade_canal_interino, privacidade_base_legal, privacidade_compartilhamento]
fontes:
  - orgao: "Presidência da República"
    titulo: "Lei nº 13.709/2018 — Lei Geral de Proteção de Dados Pessoais"
    url: "https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm"
    consultado: 2026-09-11
  - orgao: "Autoridade Nacional de Proteção de Dados"
    titulo: "Guia orientativo: tratamento de dados pessoais pelo Poder Público"
    url: "https://www.gov.br/anpd/pt-br/centrais-de-conteudo/materiais-educativos-e-publicacoes/guia_tratamento_de_dados_pessoais_pelo_poder_publico___defeso_eleitoral.pdf/@@display-file/file"
    consultado: 2026-09-11
cta: ver-datas
relacionados: []
gerado_por_ia: true
---

## Dados usados no agendamento

O formulário coleta nome, CPF, data de nascimento e telefone. O e-mail é opcional. Esses dados identificam a pessoa agendada e permitem consultar ou cancelar o registro conforme as informações exigidas pelo sistema.

## Finalidade

Os dados são usados para organizar a agenda do Posto de Identificação, confirmar a ocupação do horário e permitir que a própria pessoa consulte ou cancele o agendamento.

O telefone informado recebe, pelo WhatsApp da Câmara, os avisos do próprio agendamento: a confirmação, o lembrete do horário, o aviso de cancelamento e o aviso de que o documento está pronto para retirada.

Depois do atendimento, pode chegar um convite para avaliar o atendimento da Câmara no Google, pelo WhatsApp ou pelo e-mail informado. O convite por e-mail é enviado uma única vez por endereço. Desde 15/11/2026 o formulário não tem caixa separada para esse convite: ele e os avisos pelo WhatsApp ficam cobertos pela declaração única do formulário.

[A CONFIRMAR: O convite para avaliar o atendimento cabe na declaração única do formulário, que fala em uso dos dados só para o atendimento do RG, ou a Câmara prefere um aceite separado?]

## Retenção

Uma rotina programada para o primeiro dia de cada mês, às 03h no horário de São Paulo, remove nome, CPF, telefone, e-mail, nascimento e observações internas de todos os registros cuja data de atendimento tem pelo menos seis meses, qualquer que seja a situação do registro. O processamento tem limite por execução e continua na execução seguinte de onde parou, portanto não ocorre necessariamente no dia em que cada registro completa seis meses.

Em casos de falta, enquanto o bloqueio para novo agendamento estiver valendo, o CPF e a data de liberação ficam em um registro separado para controle do bloqueio. Esse registro é apagado por uma rotina diária quando o bloqueio vence ou é liberado pela recepção. Essas rotinas não comprovam exclusão integral de dados pessoais de todas as coleções, registros de operação e cópias de segurança.

## Base legal e direitos do titular

Como proposta editorial, o tratamento necessário para organizar e executar o serviço público de agendamento pode ser enquadrado, conforme cada operação, no cumprimento de obrigação legal ou regulatória ou na execução de política pública pela administração pública, nos termos dos artigos 7º, II e III, e 23 da LGPD. O titular pode solicitar confirmação do tratamento, acesso, correção e informações sobre o uso dos dados pelos canais da Secretaria da Câmara. [A CONFIRMAR: A Câmara valida a hipótese legal de cada operação e o aviso de privacidade?]

## Encarregado de dados

A Câmara está implantando as rotinas da LGPD e ainda não nomeou um encarregado de dados. Enquanto isso, a Secretaria da Câmara receberá solicitações de proteção de dados pelo e-mail secretaria@itanhandu.cam.mg.gov.br.

## Compartilhamento e segurança

O site utiliza Firebase e Google Cloud para hospedagem, processamento e armazenamento do agendamento. Também utiliza App Check e reCAPTCHA para proteção contra abuso, com processamento de dados técnicos da conexão e do navegador. Isso não significa que todos os dados do formulário sejam enviados a todos esses serviços.

O código contém controles de acesso ao banco, autenticação administrativa, validação das operações e limitação de requisições. Essa descrição não equivale a uma certificação de segurança.

[A CONFIRMAR: Quais outros destinatários, condições contratuais e prazos de retenção se aplicam além do Firebase/Google Cloud e reCAPTCHA identificados no código?]
