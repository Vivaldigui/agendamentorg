const crypto = require("crypto");
const { initializeApp } = require("firebase-admin/app");
const { FieldPath, FieldValue, Timestamp, getFirestore } = require("firebase-admin/firestore");
const { HttpsError, onCall, onRequest } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const { defineBoolean, defineString, defineSecret } = require("firebase-functions/params");
const { criarServicoAvaliacao, dataEmSaoPaulo } = require("./avaliacao-google");
const { criarServicoWhatsappCin, eventoDoAgendamento, limparEnviosAntigos } = require("./whatsapp-cin");
const { criarServicoRoboAgendamento } = require("./whatsapp-cin-robo");
const {
  lerPedido: lerPedidoConversas,
  criarServicoConversas,
  agendaDaConversa,
  criarTetoEmMemoria,
  conversaNoRegistro
} = require("./whatsapp-conversas");
const {
  dataISOValida,
  somarDiasISO,
  segundaDaSemanaISO,
  normalizarAutomacaoSemanal,
  planoSemana,
  proximaSemanaComAtendimento,
  aberturaVigenteDaSemana
} = require("./agenda-automation");
const {
  HORARIOS_NOVOS,
  normalizarHorariosPorDiaSemana,
  normalizarGradesAtendimento,
  gradeDetalhadaParaData,
  vagasDoHorario,
  slotIdsDoHorario,
  horariosParaData,
  horarioPertenceAgenda
} = require("./agenda-grade");
const {
  OPERACAO_AGENDAMENTO_VERSAO,
  OPERACAO_AGENDAMENTO_TTL_MS,
  normalizarOperationId,
  hashPayloadAgendamento,
  resolverOperacaoExistente
} = require("./agendamento-idempotencia");
const {
  CACHE_SEM_ARMAZENAMENTO,
  cacheControlAgendaPublica,
  fimAtualizacaoRapida,
  parametrosLeituraPublicaValidos
} = require("./agenda-cache-publica");
const { avisoPopupPublico } = require("./aviso-popup");
const { proximaAberturaPublica } = require("./proxima-abertura");
const {
  TIPO_LIMITE_TELEFONE,
  TIPO_LIMITE_ORIGEM,
  normalizarLimitesAgendamento,
  chaveOrigemLimite,
  limiteOrigemDocId,
  telefoneDocId,
  agendamentosQueContamNoTelefone,
  excedeTeto,
  mensagemLimiteTelefone,
  mensagemLimiteOrigem,
  expiracaoAposData
} = require("./limites-agendamento");
const { criarRegistradorMetricas, comMetricaAbertura } = require("./metricas-abertura");

initializeApp();

const db = getFirestore();

const avaliacaoGoogleAtiva = defineBoolean("AVALIACAO_GOOGLE_ATIVA", { default: false });
const avaliacaoGoogleUrl = defineString("AVALIACAO_GOOGLE_URL", { default: "https://g.page/r/CfugOJBgujYPEBM/review" });
const avaliacaoN8nUrl = defineSecret("AVALIACAO_N8N_WEBHOOK_URL");
const avaliacaoN8nToken = defineSecret("AVALIACAO_N8N_TOKEN");
const avaliacaoDestinatarioChave = defineSecret("AVALIACAO_DESTINATARIO_CHAVE");
const servicoAvaliacaoGoogle = criarServicoAvaliacao({ db, Timestamp });
const registrarMetricaAbertura = criarRegistradorMetricas({ db, FieldValue });

// 18h: uma hora depois do convite pelo WhatsApp (17h), que tem prioridade; o
// e-mail so vai para quem o WhatsApp nao alcancou.
exports.enviarAvaliacoesGooglePendentes = onSchedule({
  schedule: "0 18 * * *",
  timeZone: "America/Sao_Paulo",
  region: "southamerica-east1",
  maxInstances: 1,
  timeoutSeconds: 540,
  secrets: [avaliacaoN8nUrl, avaliacaoN8nToken, avaliacaoDestinatarioChave]
}, async () => {
  if (!avaliacaoGoogleAtiva.value()) return;
  await servicoAvaliacaoGoogle.processarData(dataEmSaoPaulo(), {
    webhookUrl: avaliacaoN8nUrl.value(),
    token: avaliacaoN8nToken.value(),
    dedupeKey: avaliacaoDestinatarioChave.value(),
    googleUrl: avaliacaoGoogleUrl.value()
  });
});

// Avisos de utilidade pelo WhatsApp de teste da CIN (n8n da Camara + WAHA).
// docs/PLANO-WHATSAPP-WAHA.md. Modo: desligado | ensaio | ativo.
const whatsappCinModo = defineString("WHATSAPP_CIN_MODO", { default: "desligado" });
const whatsappCinTelefonesTeste = defineString("WHATSAPP_CIN_TELEFONES_TESTE", { default: "" });
const whatsappCinWebhookUrl = defineString("WHATSAPP_CIN_WEBHOOK_URL", {
  default: "https://camara-itanhandu-n8n.kip816.easypanel.host/webhook/cin-whatsapp-enviar"
});
const whatsappCinToken = defineSecret("WHATSAPP_CIN_N8N_TOKEN");
// Data do aviso de novas vagas (dd/mm/aaaa), a mesma que o site mostra.
async function lerDataNovasVagas() {
  const agendaDoc = await AGENDA_REF().get();
  return avisoNovasVagasAtivo(agendaDoc.exists ? agendaDoc.data() : {});
}
const servicoWhatsappCin = criarServicoWhatsappCin({ db, FieldValue, dataNovasVagas: lerDataNovasVagas });

function configWhatsappCin() {
  return {
    modo: whatsappCinModo.value(),
    telefonesTeste: whatsappCinTelefonesTeste.value(),
    webhookUrl: whatsappCinWebhookUrl.value(),
    token: whatsappCinToken.value(),
    googleUrl: avaliacaoGoogleUrl.value()
  };
}

// Gatilho no documento do agendamento: so poe na fila a confirmacao e os dois
// cancelamentos, sem tocar nas callables nem no caminho da abertura das vagas.
// Nada e enviado aqui: a rajada das 8h sai aos poucos pela rotina abaixo.
exports.avisarWhatsappAgendamento = onDocumentWritten({
  document: "dados_cidadaos/{agendamentoId}",
  region: "southamerica-east1",
  maxInstances: 5,
  timeoutSeconds: 60
}, async (event) => {
  if (whatsappCinModo.value() === "desligado") return;
  const antes = event.data && event.data.before.exists ? event.data.before.data() : null;
  const depois = event.data && event.data.after.exists ? event.data.after.data() : null;
  const tipo = eventoDoAgendamento(antes, depois, hojeSaoPauloISO());
  if (!tipo) return;
  await servicoWhatsappCin.enfileirar(tipo, event.params.agendamentoId, depois, {
    modo: whatsappCinModo.value(),
    telefonesTeste: whatsappCinTelefonesTeste.value()
  });
});

// A cada 5 min, das 7h as 21h55: poe na fila o lembrete de quem tem atendimento
// hoje (6 h antes do horario, nunca antes das 7h) e envia a fila com pausa.
exports.processarFilaWhatsappCin = onSchedule({
  schedule: "*/5 7-21 * * *",
  timeZone: "America/Sao_Paulo",
  region: "southamerica-east1",
  maxInstances: 1,
  timeoutSeconds: 300,
  secrets: [whatsappCinToken]
}, async () => {
  if (whatsappCinModo.value() === "desligado") return;
  const resumo = await servicoWhatsappCin.processarFila(configWhatsappCin());
  if ((resumo.lembretes && resumo.lembretes.na_fila) || (resumo.avaliacoes && resumo.avaliacoes.na_fila) || resumo.enviados || resumo.descartados || resumo.restantes || Object.keys(resumo.outros).length) {
    console.log("whatsapp-cin: rodada", JSON.stringify(resumo));
  }
});

// Consulta e cancelamento pelo WhatsApp, chamados pelo robo do RG (n8n da
// Camara). Desde 28/12/2026 o agendamento e achado pelo celular de quem
// escreve, sem codigo. So o n8n chama: token no
// cabecalho X-Cin-Robo, conferido pelo SHA-256 em WHATSAPP_CIN_ROBO_TOKEN_SHA256
// (vazio = tudo recusado). Regras em functions/whatsapp-cin-robo.js.
const whatsappCinRoboTokenSha256 = defineString("WHATSAPP_CIN_ROBO_TOKEN_SHA256", { default: "" });
exports.cinRoboAgendamento = onRequest({
  region: "southamerica-east1",
  maxInstances: 3,
  timeoutSeconds: 30
}, async (req, res) => {
  const servico = criarServicoRoboAgendamento({
    db,
    hashTokenEsperado: whatsappCinRoboTokenSha256.value(),
    cpfDocId,
    agendamentoEstaAtivo,
    horarioFuturo: horarioAgendamentoFuturo,
    hojeISO: hojeSaoPauloISO,
    dataNovasVagas: lerDataNovasVagas,
    registrar: (dados) => console.log("whatsapp-cin-robo:", JSON.stringify(dados))
  });
  await servico.atender(req, res);
});

const CANCELAMENTO_TTL_MS = 30 * 60 * 1000;
const DATA_NOVAS_VAGAS_PADRAO = "01/06/2026";
const STATUS_VALIDOS = [
  "agendado",
  "compareceu",
  "vai_voltar",
  "nao_compareceu",
  "cancelado",
  "cancelado_cidadao",
  "cancelado_camara",
  "remarcado"
];
const LGPD_RETENCAO_MESES = 6;
const LGPD_MAX_LEITURAS_POR_EXECUCAO = 5000;
const LGPD_TAMANHO_PAGINA = 250;

const callableOptions = {
  cors: [
    // Endereco oficial do servico desde 15/09/2026 (subdominio da Camara).
    "https://cin.itanhandu.cam.mg.gov.br",
    // Enderecos padrao do Firebase: continuam no ar e divulgados em links antigos.
    "https://agendamento-cin-itanhandu.web.app",
    "https://agendamento-cin-itanhandu.firebaseapp.com",
    "https://www.itanhandu.cam.mg.gov.br",
    "https://itanhandu.cam.mg.gov.br"
  ],
  maxInstances: 10,
  timeoutSeconds: 120
};

const publicCallableOptions = {
  ...callableOptions,
  enforceAppCheck: true
};

// ATENCAO: esta env var NAO e mais o caminho do pre-aquecimento. Ela so tem
// efeito num `firebase deploy`, que reconstroi conteineres e cria revisao nova
// -- caro e arriscado minutos antes de uma abertura, e que em 24/08/2026 falhou
// por falta de functions/node_modules.
//
// O caminho em uso e o minimo de SERVICO do Cloud Run, aplicado sem build e sem
// revisao nova, pelos scripts em scripts/preaquecer-*.ps1. O valor daqui fica
// como padrao de repouso (zero) e como alternativa caso um dia o pre-aquecimento
// precise viajar junto do deploy.
const PICO_MIN_INSTANCES = Number(process.env.PICO_MIN_INSTANCES) || 0;
// Qualquer pre-aquecimento tem de alcancar a LEITURA tambem. Nos minutos ao
// redor da abertura a resposta publica vale 2s em vez de 60s: o CDN segue
// absorvendo a rajada, mas busca na origem trinta vezes mais, e um cold start de
// ~2s numa dessas buscas cai justamente em cima da virada. Esta constante
// tambem configura verificarDisponibilidadeSlotCidadao, no caminho da selecao.
const PICO_MIN_INSTANCES_LEITURA = PICO_MIN_INSTANCES > 0
  ? Math.max(1, Math.ceil(PICO_MIN_INSTANCES / 2))
  : 0;

// O Firestore deste projeto fica em southamerica-east1 e as Functions nasceram
// em us-central1, entao toda leitura e escrita cruzava o continente. Medido em
// 24/08/2026 com instancia quente e cache furado de proposito: ~880ms de
// origem, com apenas 12ms ate a borda do CDN -- ou seja, quase tudo era ida e
// volta ate o banco.
//
// So o caminho critico do pico muda de regiao. As agendadas rodam as 02:00 e
// 07:50, onde latencia nao importa, e duplicar regiao duplicaria os jobs do
// Cloud Scheduler, saindo da franquia de tres. Os gatilhos de RTDB nao podem
// mudar: o banco e uma instancia firebaseio.com, presa a us-central1.
const REGIAO_PICO = "southamerica-east1";

const agendamentoPicoOptions = {
  ...publicCallableOptions,
  region: REGIAO_PICO,
  maxInstances: 80,
  minInstances: PICO_MIN_INSTANCES,
  timeoutSeconds: 300,
  // Protecao contra replay do token de App Check (auditoria de 16/10/2026,
  // CON-02): o site pede um token de uso unico a cada criacao e aqui ele e
  // consumido; um token ja usado chega com request.app.alreadyConsumed.
  //
  // DEPENDE do papel "Firebase App Check Token Verifier"
  // (roles/firebaseappcheck.tokenVerifier) na conta de servico das Functions
  // (144820039253-compute@developer.gserviceaccount.com). Publicado sem ele
  // em 16/10/2026, TODA criacao voltou 401 ("permission
  // 'firebaseappcheck.appCheckTokens.verify' denied") e foi revertido em
  // minutos. O papel foi concedido no mesmo dia. Se a conta de servico mudar
  // ou o papel for removido, a criacao para inteira: confira com um pedido
  // real no site depois de qualquer mudanca de IAM.
  consumeAppCheckToken: true
};

// Token reaproveitado: recusa antes de qualquer leitura. "unauthenticated"
// de proposito: o site trata esse codigo pedindo um token novo e repetindo uma
// vez, entao uma aba aberta antes da troca do SDK (que ainda usa o token
// comum de uma hora) se recupera sozinha.
function recusarTokenAppCheckReaproveitado(request) {
  if (request && request.app && request.app.alreadyConsumed === true) {
    throw new HttpsError("unauthenticated", "Verificacao de seguranca expirada. Tente novamente.");
  }
}

const verificacaoSlotOptions = {
  ...publicCallableOptions,
  region: REGIAO_PICO,
  maxInstances: 50,
  minInstances: PICO_MIN_INSTANCES_LEITURA,
  timeoutSeconds: 30
};
const RATE_LIMIT_VERIFICACAO_FRAGMENTOS = 16;

function normalizarCpf(cpf) {
  const cpfNum = String(cpf || "").replace(/\D/g, "");
  if (cpfNum.length !== 11) {
    throw new HttpsError("invalid-argument", "Informe um CPF valido.");
  }
  if (/^(\d)\1{10}$/.test(cpfNum)) {
    throw new HttpsError("invalid-argument", "Informe um CPF valido.");
  }
  let soma = 0;
  for (let i = 0; i < 9; i++) soma += parseInt(cpfNum[i]) * (10 - i);
  let digito1 = 11 - (soma % 11);
  if (digito1 >= 10) digito1 = 0;
  if (parseInt(cpfNum[9]) !== digito1) {
    throw new HttpsError("invalid-argument", "Informe um CPF valido.");
  }
  soma = 0;
  for (let i = 0; i < 10; i++) soma += parseInt(cpfNum[i]) * (11 - i);
  let digito2 = 11 - (soma % 11);
  if (digito2 >= 10) digito2 = 0;
  if (parseInt(cpfNum[10]) !== digito2) {
    throw new HttpsError("invalid-argument", "Informe um CPF valido.");
  }
  return cpfNum;
}

function normalizarTexto(valor, campo, min, max) {
  const texto = String(valor || "").trim().replace(/\s+/g, " ");
  if (texto.length < min || texto.length > max) {
    throw new HttpsError("invalid-argument", `Informe ${campo} corretamente.`);
  }
  return texto;
}

function normalizarTextoOpcional(valor, max) {
  const texto = String(valor || "").trim().replace(/\s+/g, " ");
  if (texto.length > max) {
    throw new HttpsError("invalid-argument", "Texto muito longo.");
  }
  return texto;
}

function normalizarEmail(valor) {
  const email = String(valor || "").trim();
  if (!email) return "";
  if (email.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpsError("invalid-argument", "Informe um e-mail valido.");
  }
  return email;
}

function normalizarTelefone(valor) {
  const telefone = normalizarTexto(valor, "o telefone", 14, 20);
  const digitos = telefone.replace(/\D/g, "");
  if (digitos.length < 10 || digitos.length > 11) {
    throw new HttpsError("invalid-argument", "Informe um telefone valido.");
  }
  return telefone;
}

function normalizarTelefoneOpcional(valor) {
  const telefone = String(valor || "").trim();
  if (!telefone) return "";
  const digitos = telefone.replace(/\D/g, "");
  if (digitos.length < 10 || digitos.length > 11) {
    throw new HttpsError("invalid-argument", "Informe um telefone valido.");
  }
  return telefone;
}

function digitosTelefone(valor) {
  return String(valor || "").replace(/\D/g, "");
}

// Canonicaliza para que o MESMO numero escrito de formas diferentes confira.
// - Tira o codigo do pais quando veio junto.
// - Celular cadastrado com 10 digitos vira 11 com o nono digito. Desde que o
//   telefone virou fator de acesso, essa diferenca tranca o titular: ha em
//   producao um agendamento ativo gravado com 10 digitos, e a pessoa
//   naturalmente digita a forma atual, de 11.
// - Fixo (assinante comecando em 2-5) nunca ganhou nono digito e fica intacto.
function telefoneCanonico(valor) {
  let digitos = digitosTelefone(valor);
  if (digitos.length > 11 && digitos.startsWith("55")) digitos = digitos.slice(2);
  if (digitos.length === 10 && /^[6-9]/.test(digitos.slice(2))) {
    digitos = `${digitos.slice(0, 2)}9${digitos.slice(2)}`;
  }
  return digitos;
}

function telefonesConferem(informado, salvo) {
  const a = telefoneCanonico(informado);
  const b = telefoneCanonico(salvo);
  if (a.length < 10 || b.length < 10) return false;
  // O sufixo de 11 continua como rede para grafias que a canonicalizacao nao
  // cobre (DDD com zero na frente, por exemplo). Nao afrouxa nada: exige os
  // onze digitos finais iguais dos dois lados.
  return a === b || (a.length >= 11 && b.length >= 11 && a.slice(-11) === b.slice(-11));
}

// Chave de rate limit tem de ser a MESMA para todas as grafias do mesmo CPF.
// Passar o texto cru deixava "529...", "a529..." e "529.xxx.xxx-xx" em baldes
// diferentes, e o limite de consulta/cancelamento era contornavel so mudando a
// pontuacao. Nao valida nem lanca: aqui so interessa agrupar.
function digitosCpf(valor) {
  return String(valor || "").replace(/\D/g, "");
}

function normalizarProtocolo(valor) {
  return String(valor || "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, "");
}

function formatarCpf(cpfNum) {
  return cpfNum.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
}

function normalizarData(valor, nomeCampo = "data de nascimento") {
  const texto = String(valor || "").trim();
  let ano;
  let mes;
  let dia;

  if (/^\d{2}\/\d{2}\/\d{4}$/.test(texto)) {
    [dia, mes, ano] = texto.split("/").map(Number);
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(texto)) {
    [ano, mes, dia] = texto.split("-").map(Number);
  } else {
    throw new HttpsError("invalid-argument", `Informe a ${nomeCampo} corretamente.`);
  }

  const data = new Date(ano, mes - 1, dia);
  if (data.getFullYear() !== ano || data.getMonth() !== mes - 1 || data.getDate() !== dia) {
    throw new HttpsError("invalid-argument", `Informe a ${nomeCampo} corretamente.`);
  }

  return `${String(ano).padStart(4, "0")}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

function normalizarDataOpcional(valor) {
  const texto = String(valor || "").trim();
  return texto ? normalizarData(texto) : "";
}

function hojeSaoPauloISO() {
  const partes = new Intl.DateTimeFormat("en", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const valores = Object.fromEntries(partes.map((parte) => [parte.type, parte.value]));
  return `${valores.year}-${valores.month}-${valores.day}`;
}

function agoraSaoPauloInput() {
  const partes = new Intl.DateTimeFormat("en", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date());
  const valores = Object.fromEntries(partes.map((parte) => [parte.type, parte.value]));
  return `${valores.year}-${valores.month}-${valores.day}T${valores.hour}:${valores.minute}`;
}

function dataHoraAgendamentoInput(dataISO, hora) {
  const data = String(dataISO || "");
  const horario = String(hora || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !/^\d{2}:\d{2}$/.test(horario)) return "";
  return `${data}T${horario}`;
}

function horarioAgendamentoFuturo(dataISO, hora, agora = agoraSaoPauloInput()) {
  const dataHora = dataHoraAgendamentoInput(dataISO, hora);
  return Boolean(dataHora && dataHora > agora);
}

// Antecedencia minima para AGENDAR pelo site (pedido do responsavel em
// 21/12/2026). A vaga desmarcada em cima da hora voltava para a grade e outra
// pessoa podia leva-la minutos antes do atendimento. Com menos de 3 horas o
// horario sai da grade publica e a reserva e recusada. O lembrete do WhatsApp
// sai 6 horas antes: quem desmarca ao recebe-lo ainda devolve a vaga a tempo.
// Consultar e cancelar continuam valendo ate a hora do atendimento, e o painel
// remarca e encaixa sem este limite.
const ANTECEDENCIA_MINIMA_AGENDAMENTO_MIN = 180;

function horarioAceitaAgendamento(dataISO, hora, agora = agoraSaoPauloInput()) {
  // O relogio de Sao Paulo e lido como UTC so para somar os minutos.
  const limite = new Date(Date.parse(`${agora}:00Z`) + ANTECEDENCIA_MINIMA_AGENDAMENTO_MIN * 60 * 1000)
    .toISOString()
    .slice(0, 16);
  return horarioAgendamentoFuturo(dataISO, hora, limite);
}

function validarAgendamentoPublicoFuturo(dados, mensagem) {
  if (!horarioAgendamentoFuturo(dados && dados.dataISO, dados && dados.hora)) {
    throw new HttpsError("failed-precondition", mensagem || "Este horario ja passou e nao esta mais disponivel pelo site.");
  }
}

function normalizarPublicacaoDatas(valor) {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return {};
  const limpo = {};
  Object.keys(valor).forEach((data) => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(data) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(valor[data] || ""))) {
      limpo[data] = String(valor[data]);
    }
  });
  return limpo;
}

function avisoNovasVagasAtivo(agenda, agora = agoraSaoPauloInput()) {
  const avisoProgramado = agenda && agenda.avisoNovasVagasProgramado && typeof agenda.avisoNovasVagasProgramado === "object"
    ? agenda.avisoNovasVagasProgramado
    : null;
  if (avisoProgramado && avisoProgramado.publicarEm && avisoProgramado.publicarEm <= agora && avisoProgramado.dataNovasVagas) {
    return avisoProgramado.dataNovasVagas;
  }
  return (agenda && agenda.dataNovasVagas) || DATA_NOVAS_VAGAS_PADRAO;
}

function normalizarHora(valor) {
  const hora = String(valor || "").trim();
  if (!/^[0-2][0-9]:[0-5][0-9]$/.test(hora)) {
    throw new HttpsError("invalid-argument", "Informe o horario corretamente.");
  }
  return hora;
}

function cpfDocId(cpfNum) {
  return "cpf_" + crypto.createHash("sha256").update(cpfNum).digest("hex");
}

// Confere a data de nascimento de um bloqueio sem guardar a data em si no
// registro dedicado (auditoria de 16/10/2026, SEG-05).
function hashNascimentoBloqueio(cpfNum, dataNasc) {
  return crypto.createHash("sha256").update(`${cpfNum}|${dataNasc}`).digest("hex");
}

function gerarProtocolo(agendamentoId) {
  const base = String(agendamentoId || crypto.randomBytes(8).toString("hex"))
    .replace(/[^a-zA-Z0-9]/g, "")
    .slice(0, 8)
    .toUpperCase();
  return `CIN-${base}`;
}

function dataBr(dataISO) {
  const partes = String(dataISO || "").split("-");
  return partes.length === 3 ? `${partes[2]}/${partes[1]}/${partes[0]}` : "";
}

function dataISOParaDate(dataISO) {
  const partes = String(dataISO || "").split("-").map(Number);
  if (partes.length !== 3 || partes.some((n) => !Number.isFinite(n))) return null;
  const data = new Date(partes[0], partes[1] - 1, partes[2]);
  if (data.getFullYear() !== partes[0] || data.getMonth() !== partes[1] - 1 || data.getDate() !== partes[2]) return null;
  return data;
}

function idadeEmAnosNaData(nascimentoISO, referenciaISO) {
  const nascimento = dataISOParaDate(nascimentoISO);
  const referencia = dataISOParaDate(referenciaISO);
  if (!nascimento || !referencia) return null;
  let idade = referencia.getFullYear() - nascimento.getFullYear();
  const fezAniversario = referencia.getMonth() > nascimento.getMonth()
    || (referencia.getMonth() === nascimento.getMonth() && referencia.getDate() >= nascimento.getDate());
  if (!fezAniversario) idade -= 1;
  return idade;
}

// Dia fica no ultimo dia do mes de destino quando ele nao existe la: 31/08
// menos seis meses e 28/02, e nao 03/03 (setMonth transbordava para marco).
function subtrairMesesISO(dataISO, meses) {
  const partes = String(dataISO || "").split("-").map(Number);
  if (partes.length !== 3 || partes.some((n) => !Number.isFinite(n))) return hojeSaoPauloISO();
  const indiceMes = partes[0] * 12 + (partes[1] - 1) - meses;
  const ano = Math.floor(indiceMes / 12);
  const mes = indiceMes - ano * 12;
  const ultimoDia = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
  const dia = Math.min(partes[2], ultimoDia);
  return `${String(ano).padStart(4, "0")}-${String(mes + 1).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

function cpfNumeros(valor) {
  return String(valor || "").replace(/\D/g, "");
}

function nomeSeguro(nome) {
  const partes = String(nome || "").trim().split(/\s+/).filter(Boolean);
  if (!partes.length) return "Cidadao";
  if (partes.length === 1) return partes[0];
  return `${partes[0]} ${partes[partes.length - 1].charAt(0)}.`;
}

function respostaPublica(dados) {
  return {
    nome: String(dados.nome || "").trim() || "Cidadao",
    dataISO: dados.dataISO || "",
    dataBR: dataBr(dados.dataISO),
    hora: dados.hora || "",
    protocolo: dados.protocolo || "",
    status: STATUS_VALIDOS.includes(dados.status) ? dados.status : "agendado"
  };
}

// "remarcado" tem dois sentidos no banco:
//   - substituicao pelo cidadao: o agendamento ANTIGO e encerrado (ativo:false,
//     remarcadoParaAgendamentoId aponta para o novo). Esse esta inativo.
//   - remarcacao pelo painel: o MESMO agendamento muda de data/hora e continua
//     valendo. Trata-lo como inativo deixava a vaga nova parecer livre (outra
//     pessoa podia reserva-la), liberava o CPF para um segundo agendamento e
//     impedia o cidadao de consultar ou cancelar e a recepcao de cancelar.
function agendamentoEstaAtivo(dados) {
  if (dados && dados.ativo === false) return false;
  const status = String(dados && dados.status || "agendado");
  if (status === "remarcado") {
    return !dados.remarcadoParaAgendamentoId && dados.canceladoPor !== "cidadao_substituicao";
  }
  return !["cancelado", "cancelado_cidadao", "cancelado_camara"].includes(status);
}

// Um agendamento segura o CPF ate o dia do atendimento, inclusive. Depois dele o
// registro continua "ativo" por seis meses, ate a limpeza da LGPD (compareceu,
// vai voltar, faltou ou esquecido em "agendado"). Nesse tempo a pessoa ouvia que
// o CPF ja tinha agendamento e nao conseguia cancelar, porque o horario passou.
// O bloqueio por falta nao depende disto: fica em
// bloqueios_agendamento e continua sendo conferido na criacao.
function agendamentoSeguraCpf(dados, hoje = hojeSaoPauloISO()) {
  return agendamentoEstaAtivo(dados) && String(dados && dados.dataISO || "") >= hoje;
}

function slotRepresentaOcupacaoAtual(slotExiste, dadosSlot, agendamentoExiste, dadosAgendamento) {
  if (!slotExiste) return false;
  if (!dadosSlot || !dadosSlot.agendamentoId) return true;
  return agendamentoExiste && agendamentoEstaAtivo(dadosAgendamento);
}

function agendamentoCorrespondeAoPedido(dados, pedido) {
  if (!dados || !pedido) return false;
  return String(dados.nome || "").trim().replace(/\s+/g, " ") === pedido.nome &&
    cpfNumeros(dados.cpf) === pedido.cpfNum &&
    digitosTelefone(dados.telefone) === digitosTelefone(pedido.telefone) &&
    String(dados.email || "").trim().toLowerCase() === String(pedido.email || "").trim().toLowerCase() &&
    dados.dataNasc === pedido.dataNasc &&
    dados.dataISO === pedido.dataISO &&
    dados.hora === pedido.hora;
}

function normalizarBloqueadoAte(valor) {
  if (!valor) return null;
  if (typeof valor === "string") {
    const texto = valor.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(texto)) {
      return {
        ativo: texto > hojeSaoPauloISO(),
        dataLiberacao: dataBr(texto),
        comparador: new Date(`${texto}T23:59:59-03:00`).getTime()
      };
    }
    const data = new Date(texto);
    if (!Number.isNaN(data.getTime())) {
      return {
        ativo: data.getTime() > Date.now(),
        dataLiberacao: data.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }),
        comparador: data.getTime()
      };
    }
  }
  if (valor && typeof valor.toDate === "function") {
    const data = valor.toDate();
    return {
      ativo: data.getTime() > Date.now(),
      dataLiberacao: data.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }),
      comparador: data.getTime()
    };
  }
  return null;
}

// Bloqueio ativo do CPF e se a data de nascimento informada confere com a do
// registro da falta. Quem so sabe o CPF e recusado do mesmo jeito, mas nao
// fica sabendo que a pessoa faltou nem ate quando esta bloqueada (SEG-05).
async function buscarBloqueioAtivoCpf(cpfNum, dataNasc = "") {
  const candidatos = [];
  const [docBloqueio, snapCadastro] = await comRetry(() => Promise.all([
    db.collection("bloqueios_agendamento").doc(cpfNum).get(),
    db.collection("dados_cidadaos")
      .where("bloqueioCpf", "==", cpfNum)
      .limit(10)
      .get()
  ]));
  if (docBloqueio.exists) candidatos.push(docBloqueio.data());
  snapCadastro.docs.forEach((doc) => candidatos.push(doc.data()));

  const ativos = candidatos
    .filter((dados) => dados && dados.liberado !== true && dados.bloqueioLiberado !== true && dados.bloqueioAtivo !== false)
    .map((dados) => ({ dados, bloqueio: normalizarBloqueadoAte(dados.bloqueadoAte) }))
    .filter((item) => item.bloqueio && item.bloqueio.ativo)
    .sort((a, b) => b.bloqueio.comparador - a.bloqueio.comparador);
  if (!ativos.length) return null;
  return {
    ...ativos[0].bloqueio,
    nascimentoConfere: Boolean(dataNasc) && ativos.some((item) => nascimentoConfereBloqueio(item.dados, cpfNum, dataNasc))
  };
}

function nascimentoConfereBloqueio(dados, cpfNum, dataNasc) {
  if (!dados || !dataNasc) return false;
  if (dados.dataNasc) return dados.dataNasc === dataNasc;
  return Boolean(dados.nascimentoHash) && dados.nascimentoHash === hashNascimentoBloqueio(cpfNum, dataNasc);
}

const TIPO_CPF_BLOQUEADO = "cpf-bloqueado";

// Recusa por bloqueio: a data de liberacao so para quem provou a data de
// nascimento do registro da falta.
function erroCpfBloqueado(bloqueio) {
  const mensagem = bloqueio.nascimentoConfere
    ? mensagemCpfBloqueado(bloqueio)
    : "Nao foi possivel realizar o agendamento com este CPF.\n\nSe houve falta em atendimento anterior, o novo agendamento so e liberado depois do prazo. Em caso de duvida, entre em contato com a Camara Municipal.";
  return new HttpsError("failed-precondition", mensagem, { tipo: TIPO_CPF_BLOQUEADO });
}

function mensagemCpfBloqueado(bloqueio) {
  return `Nao foi possivel realizar novo agendamento.\n\nConsta ausencia em atendimento anterior.\nNovo agendamento permitido a partir de ${bloqueio.dataLiberacao}.\n\nEm caso de justificativa, entre em contato com a Camara Municipal.`;
}

// Mesma regra de isAdmin() em firestore.rules: e-mail presente, VERIFICADO e
// cadastrado como admin ativo. Sem a verificacao, quem criasse uma conta com
// um e-mail listado em admins herdaria o acesso.
//
// exigir.conversas: as conversas do WhatsApp. Todo admin ativo ve, a menos que
// o cadastro diga conversas: false (docs/CONVERSAS-WHATSAPP-PAINEL.md). A
// recusa NAO e permission-denied de proposito: no painel esse codigo encerra a
// sessao como "acesso revogado", e aqui a pessoa continua admin.
async function assertAdmin(request, exigir = {}) {
  const token = (request.auth && request.auth.token) || {};
  const email = String(token.email || "").trim().toLowerCase();
  if (!email || token.email_verified !== true) {
    throw new HttpsError("permission-denied", "Acesso administrativo negado.");
  }
  const adminDoc = await db.collection("admins").doc(email).get();
  const cadastro = adminDoc.exists ? adminDoc.data() || {} : {};
  if (!adminDoc.exists || cadastro.ativo !== true) {
    throw new HttpsError("permission-denied", "Acesso administrativo negado.");
  }
  if (exigir.conversas === true && cadastro.conversas === false) {
    throw new HttpsError("failed-precondition", "Sem acesso as conversas do WhatsApp.", { motivo: "sem_acesso" });
  }
  return email;
}

// IP + User-Agent + extra. O IP vinha do PRIMEIRO X-Forwarded-For, que o
// chamador escreve: trocar o cabecalho zerava qualquer limite (auditoria de
// 16/10/2026, SEG-04). Agora e o IP que o balanceador acrescentou. O
// User-Agent fica para espalhar a carga atras de CGNAT; quem o rotaciona
// esbarra nos tetos por origem (aplicarRateLimitOrigem) onde eles existem.
function fingerprintRequisicao(request, extra = "") {
  const raw = request.rawRequest || {};
  const ip = ipOrigemConfiavel(request);
  const userAgent = raw.headers && raw.headers["user-agent"] ? String(raw.headers["user-agent"]).slice(0, 120) : "";
  return crypto.createHash("sha256").update(`${ip}|${userAgent}|${extra}`).digest("hex");
}

function ipOrigemConfiavel(request) {
  const raw = request.rawRequest || {};
  const encaminhados = String(raw.headers && raw.headers["x-forwarded-for"] || "")
    .split(",")
    .map((valor) => valor.trim())
    .filter(Boolean);
  // O balanceador acrescenta <client-ip>,<load-balancer-ip> ao final. Valores
  // anteriores podem ter sido fornecidos pelo chamador e nao entram no limite.
  const ipDoCliente = encaminhados.length >= 2 ? encaminhados[encaminhados.length - 2] : "";
  return String(ipDoCliente || raw.ip || "sem-ip").trim().slice(0, 128) || "sem-ip";
}

function fingerprintOrigemRequisicao(request, extra = "") {
  const ip = ipOrigemConfiavel(request);
  return crypto.createHash("sha256").update(`${ip}|${extra}`).digest("hex");
}

function fragmentoRateLimitVerificacao(sessaoId) {
  const hash = crypto.createHash("sha256").update(sessaoId).digest("hex");
  return parseInt(hash.slice(0, 8), 16) % RATE_LIMIT_VERIFICACAO_FRAGMENTOS;
}

async function comRetry(fn, { tentativas = 3, baseMs = 200 } = {}) {
  let ultimoErro;
  for (let i = 0; i < tentativas; i++) {
    try {
      return await fn();
    } catch (e) {
      ultimoErro = e;
      if (e instanceof HttpsError) throw e;
      const codigo = e && (e.code || e.status);
      const transiente =
        codigo === 4 || codigo === 8 || codigo === 10 || codigo === 13 || codigo === 14 ||
        codigo === "deadline-exceeded" || codigo === "unavailable" || codigo === "aborted" ||
        codigo === "internal" || codigo === "resource-exhausted" ||
        (e && typeof e.message === "string" && /deadline|unavailable|timeout|ECONNRESET|ETIMEDOUT/i.test(e.message));
      if (!transiente || i === tentativas - 1) throw e;
      const espera = baseMs * Math.pow(2, i) + Math.floor(Math.random() * 100);
      await new Promise((r) => setTimeout(r, espera));
    }
  }
  throw ultimoErro;
}

async function aplicarRateLimitComFingerprint(fingerprint, acao, limite, janelaMs) {
  const chave = crypto.createHash("sha256")
    .update(`${acao}|${fingerprint}`)
    .digest("hex");
  const ref = db.collection("rate_limits").doc(chave);
  const agora = Date.now();

  await db.runTransaction(async (t) => {
    const doc = await t.get(ref);
    const dados = doc.exists ? doc.data() : {};
    const inicio = typeof dados.inicio === "number" ? dados.inicio : 0;
    const contagemAtual = typeof dados.contagem === "number" ? dados.contagem : 0;
    const dentroDaJanela = inicio && (agora - inicio) < janelaMs;
    const proximaContagem = dentroDaJanela ? contagemAtual + 1 : 1;

    if (dentroDaJanela && proximaContagem > limite) {
      throw new HttpsError("resource-exhausted", "Muitas tentativas em pouco tempo. Aguarde alguns minutos e tente novamente.");
    }

    t.set(ref, {
      acao,
      inicio: dentroDaJanela ? inicio : agora,
      contagem: proximaContagem,
      expiraEm: Timestamp.fromMillis(agora + janelaMs),
      atualizadoEm: FieldValue.serverTimestamp()
    }, { merge: true });
  });
}

async function aplicarRateLimit(request, acao, limite, janelaMs, extra = "") {
  return aplicarRateLimitComFingerprint(
    fingerprintRequisicao(request, extra),
    acao,
    limite,
    janelaMs
  );
}

async function aplicarRateLimitOrigem(request, acao, limite, janelaMs, extra = "") {
  return aplicarRateLimitComFingerprint(
    fingerprintOrigemRequisicao(request, extra),
    acao,
    limite,
    janelaMs
  );
}

// Anonimizacao mensal (LGPD). Revista em 16/10/2026 a partir da auditoria:
//
//   - LGPD-01: todo registro com atendimento ha mais de seis meses e tratado,
//     qualquer que seja o status. Antes, "agendado" e "remarcado" ficavam de
//     fora -- quem a recepcao nao marcou depois do atendimento, e todo
//     remarcado pelo painel, guardava nome, CPF, nascimento e telefone para
//     sempre. Seis meses depois da data nao ha uso operacional para nenhum.
//   - LGPD-02: a consulta comecava sempre do registro mais antigo e nao
//     excluia os ja anonimizados. Com o teto de leituras por execucao, quando
//     o historico passasse dele a rotina leria sempre os mesmos documentos e
//     nunca chegaria aos novos. Agora ela continua de onde parou, pelo cursor
//     em configuracoes/lgpd.proximaDataISO (datas anteriores ja tratadas).
//     Para reprocessar tudo, apague esse campo.
//   - O indice de CPF so e apagado se ainda apontar para o registro
//     anonimizado. Apagar sempre removia tambem o indice de um agendamento
//     NOVO do mesmo CPF, e a criacao, que confere duplicidade por ele, passava
//     a aceitar um segundo agendamento ativo.
//   - A observacao interna sai junto: e texto livre da recepcao e pode citar
//     dados da pessoa.
//   - O bloqueio por falta so e copiado para bloqueios_agendamento se ainda
//     estiver valendo, e sem nome nem telefone.
const LGPD_CURSOR_REF = () => db.collection("configuracoes").doc("lgpd");

async function anonimizarDadosAntigosLGPD() {
  const corte = subtrairMesesISO(hojeSaoPauloISO(), LGPD_RETENCAO_MESES);
  const cursorDoc = await LGPD_CURSOR_REF().get();
  const cursorSalvo = cursorDoc.exists ? cursorDoc.data().proximaDataISO : "";
  const inicio = dataISOValida(cursorSalvo) && cursorSalvo <= corte ? cursorSalvo : "";
  let ultimoDoc = null;
  let ultimaDataLida = "";
  let concluiu = false;
  let totalLidos = 0;
  let totalAnonimizados = 0;
  let totalCpfMapsRemovidos = 0;
  let totalCpfMapsPreservados = 0;
  let totalBloqueiosPreservados = 0;

  if (cursorSalvo && dataISOValida(cursorSalvo) && cursorSalvo > corte) {
    // Tudo ate o corte ja foi tratado numa execucao anterior.
    concluiu = true;
  }

  while (!concluiu && totalLidos < LGPD_MAX_LEITURAS_POR_EXECUCAO) {
    let query = db.collection("dados_cidadaos").where("dataISO", "<=", corte);
    if (inicio) query = query.where("dataISO", ">=", inicio);
    query = query
      .orderBy("dataISO")
      .limit(Math.min(LGPD_TAMANHO_PAGINA, LGPD_MAX_LEITURAS_POR_EXECUCAO - totalLidos));
    if (ultimoDoc) query = query.startAfter(ultimoDoc);

    const snap = await query.get();
    if (snap.empty) {
      concluiu = true;
      break;
    }
    totalLidos += snap.size;
    ultimoDoc = snap.docs[snap.docs.length - 1];

    let batch = db.batch();
    let operacoes = 0;

    const commitSeNecessario = async (forcar = false) => {
      if (!operacoes || (!forcar && operacoes < 430)) return;
      await batch.commit();
      batch = db.batch();
      operacoes = 0;
    };

    for (const doc of snap.docs) {
      const dados = doc.data();
      ultimaDataLida = String(dados.dataISO || ultimaDataLida);
      if (dados.anonimizadoLGPD === true) continue;

      const cpfNum = cpfNumeros(dados.cpf || dados.bloqueioCpf);
      const bloqueio = bloqueioAtivoDeDoc(dados);
      if (bloqueio && cpfNum.length === 11) {
        batch.set(
          db.collection("bloqueios_agendamento").doc(cpfNum),
          {
            cpf: cpfNum,
            bloqueadoAte: dados.bloqueadoAte,
            ...(dados.dataNasc ? { nascimentoHash: hashNascimentoBloqueio(cpfNum, dados.dataNasc) } : {}),
            motivoBloqueio: "nao_compareceu",
            migradoDeAnonimizacao: true,
            criadoEm: FieldValue.serverTimestamp()
          },
          { merge: true }
        );
        operacoes += 1;
        totalBloqueiosPreservados += 1;
      }
      batch.set(doc.ref, {
        nome: "ANONIMIZADO",
        cpf: FieldValue.delete(),
        telefone: FieldValue.delete(),
        email: FieldValue.delete(),
        dataNasc: FieldValue.delete(),
        nascimento: FieldValue.delete(),
        observacaoInterna: FieldValue.delete(),
        bloqueioCpf: FieldValue.delete(),
        bloqueioNome: FieldValue.delete(),
        bloqueioTelefone: FieldValue.delete(),
        anonimizadoLGPD: true,
        anonimizadoLGPDEm: FieldValue.serverTimestamp(),
        anonimizadoLGPDCorte: corte
      }, { merge: true });
      operacoes += 1;

      if (cpfNum.length === 11) {
        const indices = [cpfDocId(cpfNum), cpfNum].map((id) => db.collection("cpfs_agendados").doc(id));
        const snapsIndice = await db.getAll(...indices);
        snapsIndice.forEach((snapIndice, posicao) => {
          if (!snapIndice.exists) return;
          const apontaPara = snapIndice.data().agendamentoId;
          if (!apontaPara || apontaPara === doc.id) {
            batch.delete(indices[posicao]);
            operacoes += 1;
            totalCpfMapsRemovidos += 1;
          } else {
            totalCpfMapsPreservados += 1;
          }
        });
      }

      totalAnonimizados += 1;
      await commitSeNecessario();
    }

    await commitSeNecessario(true);
    if (snap.size < LGPD_TAMANHO_PAGINA) {
      concluiu = true;
      break;
    }
  }

  // Concluiu: tudo ate o corte foi tratado e a proxima execucao comeca no dia
  // seguinte a ele. Parou no teto: recomeca na data do ultimo registro lido,
  // que pode ter irmaos ainda nao lidos (os ja tratados sao pulados).
  const proximaDataISO = concluiu
    ? somarDiasISO(corte, 1)
    : (ultimaDataLida || inicio || "");
  await LGPD_CURSOR_REF().set({
    proximaDataISO,
    ultimoCorte: corte,
    concluiuAteCorte: concluiu,
    atualizadoEm: new Date().toISOString()
  }, { merge: true });

  if (totalAnonimizados > 0) {
    await db.collection("configuracoes").doc("estatisticas").set({
      totalAtendimentosHistorico: FieldValue.increment(totalAnonimizados),
      ultimaAtualizacao: new Date().toISOString()
    }, { merge: true });
  }

  await db.collection("logs_admin").add({
    acao: "anonimizacao_lgpd",
    detalhes: {
      corte,
      mesesRetencao: LGPD_RETENCAO_MESES,
      inicio,
      proximaDataISO,
      concluiuAteCorte: concluiu,
      totalLidos,
      totalAnonimizados,
      totalCpfMapsRemovidos,
      totalCpfMapsPreservados,
      totalBloqueiosPreservados,
      totalAtendimentosHistorico: totalAnonimizados
    },
    adminEmail: "sistema",
    criadoEm: FieldValue.serverTimestamp(),
    criado: new Date().toISOString()
  });

  return {
    corte,
    inicio,
    proximaDataISO,
    concluiuAteCorte: concluiu,
    totalLidos,
    totalAnonimizados,
    totalCpfMapsRemovidos,
    totalCpfMapsPreservados,
    totalBloqueiosPreservados
  };
}

// `agora` e `hoje` sao parametros para que a leitura publica use um unico
// instante em todo o pedido: corpo, filtro de publicacao e Cache-Control
// precisam cair do mesmo lado da virada das 08:00.
function processarAgenda(dadosBrutos, agora = agoraSaoPauloInput(), hoje = hojeSaoPauloISO()) {
  const agenda = dadosBrutos || {};
  // Agenda vazia significa agenda fechada, nunca "use uma lista embutida". O
  // fallback anterior (DIAS_INICIAIS) so era inofensivo porque todas as suas
  // datas ja tinham passado: bastava alguem colar uma data futura ali para o
  // site publicar vagas que a recepcao nunca cadastrou. E `dias` fica vazio
  // todo fim de semana, entao esse caminho e percorrido o tempo todo.
  const dias = Array.isArray(agenda.dias) ? agenda.dias : [];
  const publicacaoDatas = normalizarPublicacaoDatas(agenda.publicacaoDatas);
  return {
    dias: dias.filter((dia) => typeof dia === "string" && dia >= hoje && (!publicacaoDatas[dia] || publicacaoDatas[dia] <= agora)).sort(),
    // Campo mantido por compatibilidade. A grade efetiva e sempre resolvida por data.
    horarios: [...HORARIOS_NOVOS],
    horariosPorDiaSemana: normalizarHorariosPorDiaSemana(agenda.horariosPorDiaSemana),
    // Grades com vigencia por data, definidas pela recepcao (horarios e vagas).
    gradesAtendimento: normalizarGradesAtendimento(agenda.gradesAtendimento),
    dataNovasVagas: avisoNovasVagasAtivo(agenda, agora),
    // Aviso em pop-up da recepcao. Vai normalizado, com a janela de exibicao
    // junto: quem decide mostrar e o site, com o relogio do servidor, para que
    // o cache do CDN nao atrase a entrada nem prolongue a saida.
    avisoPopup: avisoPopupPublico(agenda.avisoPopup, agora),
    // Necessarios para decidir se a resposta publica pode ser armazenada. A
    // automacao entra porque a janela de abertura nao pode depender de
    // publicacaoDatas ja ter sido gravada pelas execucoes de 07:50/07:55.
    publicacaoDatas,
    automacaoSemanal: normalizarAutomacaoSemanal(agenda.automacaoSemanal)
  };
}

const AGENDA_REF = () => db.collection("configuracoes").doc("agenda");

async function carregarAgenda(agora = agoraSaoPauloInput(), hoje = hojeSaoPauloISO()) {
  const agendaDoc = await comRetry(() => AGENDA_REF().get());
  return processarAgenda(agendaDoc.exists ? agendaDoc.data() : {}, agora, hoje);
}

function checarDisponibilidade(agenda, dataISO, hora) {
  if (dataISO < hojeSaoPauloISO()) {
    throw new HttpsError("failed-precondition", "Data indisponivel para agendamento.");
  }
  if (!horarioPertenceAgenda(agenda, dataISO, hora)) {
    throw new HttpsError("failed-precondition", "Horario indisponivel para agendamento.");
  }
  if (!horarioAgendamentoFuturo(dataISO, hora)) {
    throw new HttpsError("failed-precondition", "Este horario ja passou. Escolha outro horario disponivel.");
  }
  if (!horarioAceitaAgendamento(dataISO, hora)) {
    throw new HttpsError(
      "failed-precondition",
      `Faltam menos de ${ANTECEDENCIA_MINIMA_AGENDAMENTO_MIN / 60} horas para este horario e ele nao pode mais ser agendado pelo site. Escolha outro horario disponivel.`
    );
  }
}

async function validarSlotDisponivel(dataISO, hora) {
  const agenda = await carregarAgenda();
  checarDisponibilidade(agenda, dataISO, hora);
}

function bloqueioAtivoDeDoc(dados) {
  if (!dados) return null;
  if (dados.liberado === true || dados.bloqueioLiberado === true || dados.bloqueioAtivo === false) return null;
  const bloqueio = normalizarBloqueadoAte(dados.bloqueadoAte);
  return bloqueio && bloqueio.ativo ? bloqueio : null;
}

async function buscarPorCpfDireto(cpfNum, dataNasc) {
  const possiveisCpfs = [formatarCpf(cpfNum), cpfNum];

  for (const cpf of possiveisCpfs) {
    const snap = await db.collection("dados_cidadaos")
      .where("cpf", "==", cpf)
      .limit(5)
      .get();

    const encontrado = snap.docs.find((doc) => doc.data().dataNasc === dataNasc && agendamentoEstaAtivo(doc.data()));
    if (encontrado) {
      return {
        agendamentoId: encontrado.id,
        cpfDocIds: [cpfDocId(cpfNum), cpfNum],
        slotId: encontrado.data().slotId || encontrado.id,
        dados: encontrado.data()
      };
    }
  }

  return null;
}

// Le todas as vagas possiveis de um horario e diz quais estao de fato tomadas.
// Le ate o limite, e nao so ate a capacidade atual: se a recepcao reduziu as
// vagas do horario, uma reserva antiga pode estar numa posicao acima da nova
// capacidade e ainda precisa contar. Vaga cujo agendamento foi cancelado conta
// como livre e pode ser reaproveitada. `lerDocs` recebe as refs e devolve os
// snapshots na mesma ordem (db.getAll fora da transacao, t.getAll dentro).
async function lerVagasDoHorario(lerDocs, dataISO, hora) {
  const refs = slotIdsDoHorario(dataISO, hora).map((id) => db.collection("vagas_ocupadas").doc(id));
  const docs = await lerDocs(refs);
  const idsAgendamento = [...new Set(docs
    .filter((doc) => doc.exists && doc.data().agendamentoId)
    .map((doc) => doc.data().agendamentoId))];
  const agendamentos = idsAgendamento.length
    ? await lerDocs(idsAgendamento.map((id) => db.collection("dados_cidadaos").doc(id)))
    : [];
  const agendamentoPorId = new Map(agendamentos.map((doc) => [doc.id, doc]));
  return docs.map((doc, indice) => {
    const dados = doc.exists ? doc.data() : null;
    const agDoc = dados && dados.agendamentoId ? agendamentoPorId.get(dados.agendamentoId) : null;
    const agExiste = Boolean(agDoc && agDoc.exists);
    return {
      ref: refs[indice],
      ocupada: slotRepresentaOcupacaoAtual(doc.exists, dados, agExiste, agExiste ? agDoc.data() : null),
      agendamentoDoc: agExiste ? agDoc : null
    };
  });
}

function vagaContaNoSite(vaga) {
  return vaga && vaga.contabilizaVaga !== false && vaga.origem !== "manual";
}

async function carregarDisponibilidadePublica() {
  // Instante unico do pedido. Capturado antes das leituras de proposito: se o
  // relogio virar durante a consulta, o cabecalho fica conservador (janela sem
  // cache um pouco maior) em vez de liberar o armazenamento cedo demais.
  const agora = agoraSaoPauloInput();
  const hoje = hojeSaoPauloISO();
  const agenda = await carregarAgenda(agora, hoje);
  const vagasSnap = await db.collection("vagas_ocupadas").where("dataISO", ">=", hoje).get();
  // Quantas vagas de cada horario ja estao tomadas. Um horario pode ter mais de
  // uma vaga (documentos AAAA-MM-DD_HH:MM, AAAA-MM-DD_HH:MM_2...), entao conta.
  const ocupados = new Map();

  // Mesma regra da transacao (slotRepresentaOcupacaoAtual): vaga cujo
  // agendamento foi cancelado conta como livre. Antes a contagem publica
  // contava todo documento de vaga, e um dado inconsistente mostrava
  // "esgotado" num horario que ainda aceitava reserva (auditoria de
  // 16/10/2026, BUG-02). Leituras extras limitadas pelo microcache.
  const idsAgendamento = [...new Set(vagasSnap.docs.map((doc) => doc.data().agendamentoId).filter(Boolean))];
  const agendamentos = idsAgendamento.length
    ? await db.getAll(...idsAgendamento.map((id) => db.collection("dados_cidadaos").doc(id)))
    : [];
  const agendamentoPorId = new Map(agendamentos.map((doc) => [doc.id, doc]));

  vagasSnap.docs.forEach((doc) => {
    const vaga = doc.data();
    const agDoc = vaga.agendamentoId ? agendamentoPorId.get(vaga.agendamentoId) : null;
    const agExiste = Boolean(agDoc && agDoc.exists);
    if (!slotRepresentaOcupacaoAtual(true, vaga, agExiste, agExiste ? agDoc.data() : null)) return;
    if (vagaContaNoSite(vaga) && agenda.dias.includes(vaga.dataISO) && horariosParaData(agenda, vaga.dataISO).includes(vaga.hora)) {
      const chave = `${vaga.dataISO}_${vaga.hora}`;
      ocupados.set(chave, (ocupados.get(chave) || 0) + 1);
    }
  });

  const dias = agenda.dias.map((dataISO) => {
    const gradeDia = gradeDetalhadaParaData(agenda, dataISO);
    const horarios = gradeDia.map(({ hora, vagas: capacidade }) => {
      const restantes = horarioAceitaAgendamento(dataISO, hora, agora)
        ? Math.max(0, capacidade - (ocupados.get(`${dataISO}_${hora}`) || 0))
        : 0;
      return {
        hora,
        disponivel: restantes > 0,
        vagas: restantes
      };
    });
    const vagas = horarios.reduce((total, item) => total + item.vagas, 0);
    return {
      dataISO,
      vagas,
      lotado: vagas <= 0,
      horarios
    };
  });

  return {
    payload: {
      dias,
      horarios: agenda.horarios,
      dataNovasVagas: agenda.dataNovasVagas,
      // Quantas vagas a proxima abertura traz e para quais dias (null quando o
      // servidor nao tem como saber). So para o texto da tela sem vaga.
      proximaAbertura: proximaAberturaPublica(agenda, hoje),
      avisoPopup: agenda.avisoPopup,
      servidorEm: agora,
      totalVagasRestantes: dias.reduce((total, dia) => total + dia.vagas, 0),
      // Ate quando o site atualiza a grade a cada 2s ("" fora da janela). Vem do
      // mesmo instante do corpo, entao a copia do CDN nunca promete uma janela
      // que o cabecalho de cache nao cobre.
      atualizacaoRapidaAte: fimAtualizacaoRapida(agenda.publicacaoDatas, agenda.automacaoSemanal, agora)
    },
    // O prazo e contado da emissao (agora, depois das leituras), mas a
    // publicacao a evitar e a que o corpo ainda esconde (agora, antes delas).
    cacheControl: cacheControlAgendaPublica(
      agora,
      agoraSaoPauloInput(),
      agenda.publicacaoDatas,
      agenda.automacaoSemanal
    )
  };
}

// Quem perde a disputa por um horario recebe, junto com o erro, a agenda
// publica lida AGORA do Firestore -- sem o CDN, que pode estar ate alguns
// segundos atras. Com ela o site mostra na hora os horarios ainda livres, em
// vez de devolver a pessoa a uma grade velha onde ela tocaria em outro horario
// ja tomado. A leitura e a mesma de /api/agenda-publica: nenhum dado pessoal.
//
// O conflito nunca pode virar outro erro: se a leitura falhar ou passar do
// limite, o erro original sobe intacto e o site cai no fluxo antigo.
const TIPO_CONFLITO_HORARIO_PREENCHIDO = "horario-preenchido";
const LIMITE_AGENDA_CONFLITO_MS = 2500;

async function relancarConflitoComAgenda(err) {
  const conflitoDeVaga = err instanceof HttpsError
    && err.code === "already-exists"
    && Boolean(err.details)
    && err.details.tipo === TIPO_CONFLITO_HORARIO_PREENCHIDO;
  if (!conflitoDeVaga) throw err;

  let timer = null;
  // O catch vem antes do race: uma leitura que falhe depois do limite nao pode
  // virar rejeicao sem tratamento, que no Node 22 derruba a instancia.
  const leitura = carregarDisponibilidadePublica()
    .then(({ payload }) => payload)
    .catch((erroLeitura) => {
      console.warn("Nao foi possivel anexar a agenda ao conflito de vaga.", erroLeitura);
      return null;
    });
  const limite = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), LIMITE_AGENDA_CONFLITO_MS);
  });
  const agenda = await Promise.race([leitura, limite]);
  clearTimeout(timer);
  if (!agenda) throw err;
  throw new HttpsError("already-exists", err.message, {
    tipo: TIPO_CONFLITO_HORARIO_PREENCHIDO,
    agenda
  });
}

// Microcache por instancia da leitura publica (auditoria de 16/10/2026,
// PERF-01). A URL da funcao responde tambem fora do CDN, e cada pedido ali
// lia a agenda e todas as vagas futuras: um script em laco virava conta de
// Firestore. Com o microcache, cada instancia le no maximo uma vez a cada
// MICROCACHE_AGENDA_PUBLICA_MS, e pedidos simultaneos esperam a mesma
// leitura. A copia nunca atravessa a virada do minuto: a publicacao das
// 08:00 nao pode ficar presa numa resposta de 07:59. O CDN ja segura a
// resposta por 2s na abertura, entao o atraso maximo continua da mesma ordem.
// Quem perde a disputa por um horario segue recebendo leitura fresca:
// relancarConflitoComAgenda chama carregarDisponibilidadePublica direto.
const MICROCACHE_AGENDA_PUBLICA_MS = 2000;
let microcacheAgendaPublica = null;

function disponibilidadePublicaComMicrocache(agoraMs = Date.now(), minuto = agoraSaoPauloInput()) {
  const atual = microcacheAgendaPublica;
  if (atual && atual.minuto === minuto && atual.expiraMs > agoraMs) return atual.promessa;
  const promessa = carregarDisponibilidadePublica();
  const entrada = { minuto, expiraMs: agoraMs + MICROCACHE_AGENDA_PUBLICA_MS, promessa };
  microcacheAgendaPublica = entrada;
  // Falha nao fica guardada: o proximo pedido tenta de novo.
  promessa.catch(() => {
    if (microcacheAgendaPublica === entrada) microcacheAgendaPublica = null;
  });
  return promessa;
}

exports.carregarAgendaPublicaHttp = onRequest({
  cors: callableOptions.cors,
  region: REGIAO_PICO,
  maxInstances: 50,
  minInstances: PICO_MIN_INSTANCES_LEITURA
}, async (req, res) => {
  if (req.method !== "GET" && req.method !== "POST") {
    res.status(405).json({ erro: "Metodo nao permitido." });
    return;
  }

  // Antes de qualquer custo: query string fora do que o site usa so serviria
  // para furar o CDN e fazer a origem pagar leituras a cada pedido.
  if (!parametrosLeituraPublicaValidos(req.query, Date.now(), agoraSaoPauloInput())) {
    res.set("Cache-Control", CACHE_SEM_ARMAZENAMENTO);
    res.status(400).json({ erro: "Parametros invalidos." });
    return;
  }

  try {
    // Sem rate limit gravado no Firestore desde 16/10/2026 (PERF-01): ele
    // custava uma transacao por pedido, era contornavel pelo X-Forwarded-For e
    // nao protegia nada que o microcache nao proteja melhor. Quem chama a URL
    // da funcao direto, sem o CDN, agora recebe a mesma copia de ate 2s.
    const { payload, cacheControl } = await disponibilidadePublicaComMicrocache();
    // Cabecalho derivado do mesmo instante que montou o corpo.
    res.set("Cache-Control", cacheControl);
    res.status(200).json(payload);
  } catch (err) {
    const status = 500;
    // Um erro gravado no CDN sob a chave do minuto da abertura seria tao
    // danoso quanto uma agenda fechada armazenada.
    res.set("Cache-Control", CACHE_SEM_ARMAZENAMENTO);
    res.status(status).json({ erro: err && err.message ? err.message : "Erro ao carregar agenda publica." });
  }
});

exports.verificarDisponibilidadeSlotCidadao = onCall(verificacaoSlotOptions, async (request) => {
  const dataISO = normalizarData(request.data && request.data.data, "data do agendamento");
  const hora = normalizarHora(request.data && request.data.hora);
  const sessaoId = normalizarSessaoVerificacaoPublica(request.data && request.data.sessaoId);
  // O identificador do navegador escolhe apenas um de 16 fragmentos fixos. Mesmo
  // rotacionando o valor, uma origem nao cria buckets ilimitados nem supera o teto
  // agregado de 2.000 verificacoes por janela (16 x 125).
  const fragmento = fragmentoRateLimitVerificacao(sessaoId);
  await aplicarRateLimitOrigem(
    request,
    "verificar_disponibilidade_slot_origem",
    125,
    10 * 60 * 1000,
    `fragmento_${fragmento}`
  );
  const agenda = await carregarAgenda();
  checarDisponibilidade(agenda, dataISO, hora);
  const capacidade = vagasDoHorario(agenda, dataISO, hora);

  const posicoes = await lerVagasDoHorario((refs) => db.getAll(...refs), dataISO, hora);
  const ocupadas = posicoes.filter((posicao) => posicao.ocupada).length;

  return {
    dataISO,
    hora,
    disponivel: ocupadas < capacidade,
    vagas: Math.max(0, capacidade - ocupadas),
    verificadoEm: new Date().toISOString()
  };
});

// verificarBloqueioCpf foi removida em 16/10/2026 (SEG-05): com so um CPF,
// qualquer pessoa descobria se o cidadao tinha faltado e ate quando estava
// bloqueado. O site nao a chamava; o bloqueio e conferido na criacao.

// Mensagem unica de propósito: distinguir "fator errado" de "agendamento
// inexistente" confirmaria que aquele CPF tem agendamento, e a enumeracao
// voltaria pela porta dos fundos.
const ERRO_SEM_AGENDAMENTO = "Nenhum agendamento encontrado com os dados informados.";

function validarFatorExtra(dados, telefoneInformado, protocoloInformado) {
  // CPF e data de nascimento nunca bastam: sem um terceiro dado gravado no
  // agendamento, a recusa e certa. A guarda antiga (`if (!dados.protocolo)
  // return`) deixava todo documento sem protocolo aberto so com CPF e
  // nascimento; em 24/08/2026 isso valia para os 40 agendamentos ativos.
  //
  // De 24/08/2026 a 28/12/2026 o protocolo (CIN-XXXXXXXX) teve precedencia:
  // agendamento com protocolo so abria com ele. O raciocinio: CPF, nascimento e
  // telefone sao tres dados estaticos, e o protocolo, um segredo aleatorio
  // entregue no comprovante.
  //
  // Em 28/12/2026 o responsavel pediu a retirada do codigo do site: as pessoas
  // se confundiam ao consultar e cancelar e achavam que tinham de leva-lo no dia
  // do atendimento. A terceira chave passou a ser o CELULAR INFORMADO AO MARCAR:
  //   telefone gravado confere  -> abre
  //   protocolo gravado confere -> abre
  //   nenhum dos dois gravado   -> recusa; a recepcao resolve
  //
  // O protocolo continua sendo gerado e gravado (o painel da recepcao busca por
  // ele) e continua aceito aqui, para a pagina antiga que ainda estiver aberta
  // no aparelho de alguem. Voltar a regra anterior e so trocar a linha de
  // `conferiu`: nada no banco mudou.
  //
  // O que a troca custa: quem souber o CPF, o nascimento e o celular de outra
  // pessoa ve o dia e a hora dela e consegue cancelar. O que segura: o aviso de
  // cancelamento chega ao WhatsApp do titular, os tetos de tentativas por CPF e
  // por origem, o App Check e a resposta unica de "nao encontrado".
  //
  // Encaixes manuais podem nascer sem CPF, sem nascimento e sem telefone
  // (verificado em 24/08/2026): esses registros nao alcancam o autoatendimento,
  // e a busca no painel tem de ser por nome ou data.
  const protocoloSalvo = normalizarProtocolo(dados && dados.protocolo);
  const temTelefoneSalvo = digitosTelefone(dados && dados.telefone).length >= 10;
  if (!protocoloSalvo && !temTelefoneSalvo) {
    throw new HttpsError("not-found", ERRO_SEM_AGENDAMENTO);
  }

  const conferiu = (temTelefoneSalvo && telefonesConferem(telefoneInformado, dados && dados.telefone))
    || (Boolean(protocoloSalvo) && normalizarProtocolo(protocoloInformado) === protocoloSalvo);

  if (!conferiu) {
    throw new HttpsError("not-found", ERRO_SEM_AGENDAMENTO);
  }
}

async function localizarAgendamento(cpfInformado, nascimentoInformado, opcoes = {}) {
  const cpfNum = normalizarCpf(cpfInformado);
  const dataNasc = normalizarData(nascimentoInformado);
  const cpfHashId = cpfDocId(cpfNum);

  let cpfSnap = await db.collection("cpfs_agendados").doc(cpfHashId).get();
  let cpfDocIds = [cpfHashId];

  if (!cpfSnap.exists) {
    cpfSnap = await db.collection("cpfs_agendados").doc(cpfNum).get();
    cpfDocIds.push(cpfNum);
  }

  if (!cpfSnap.exists) {
    const porCpf = await buscarPorCpfDireto(cpfNum, dataNasc);
    if (porCpf) {
      return porCpf;
    }
    throw new HttpsError("not-found", "Nenhum agendamento encontrado com os dados informados.");
  }

  const agendamentoId = cpfSnap.data().agendamentoId;
  if (!agendamentoId) {
    throw new HttpsError("not-found", "Nenhum agendamento encontrado com os dados informados.");
  }

  const agDoc = await db.collection("dados_cidadaos").doc(agendamentoId).get();
  if (!agDoc.exists || agDoc.data().dataNasc !== dataNasc || !agendamentoEstaAtivo(agDoc.data())) {
    throw new HttpsError("not-found", "Nenhum agendamento encontrado com os dados informados.");
  }

  const dados = agDoc.data();
  return {
    agendamentoId,
    cpfDocIds: [...new Set([...cpfDocIds, cpfHashId, cpfNum])],
    slotId: dados.slotId || cpfSnap.data().slotId || `${dados.dataISO}_${dados.hora}`,
    dados
  };
}

exports.consultarAgendamentoCidadao = onCall(publicCallableOptions, async (request) => {
  await aplicarRateLimit(request, "consultar_agendamento", 8, 10 * 60 * 1000, digitosCpf(request.data && request.data.cpf));
  // Teto por ORIGEM, sem User-Agent na chave. O limite acima usa
  // SHA256(ip|user-agent|cpf): o cabecalho vem do cliente, entao rotaciona-lo
  // reinicia a contagem num documento novo. O User-Agent fica onde esta porque
  // e ele que espalha a carga no pico -- atras de um CGNAT, celulares do mesmo
  // modelo cairiam todos no mesmo documento e disputariam a transacao. Este
  // segundo teto e o que a rotacao nao contorna, e vale mais alto para nao
  // punir quem legitimamente usa celular e computador.
  await aplicarRateLimitOrigem(request, "consultar_agendamento_origem", 20, 10 * 60 * 1000, digitosCpf(request.data && request.data.cpf));
  const encontrado = await localizarAgendamento(request.data.cpf, request.data.nascimento);
  // Campo unico: o site manda o celular informado ao marcar; a pagina antiga,
  // o protocolo. As duas comparacoes sao tentadas. Um telefone exige 10+
  // digitos e um protocolo comeca por CIN-, entao nao ha como um valor casar
  // pelo criterio errado.
  validarFatorExtra(encontrado.dados, request.data.fatorExtra, request.data.fatorExtra);
  validarAgendamentoPublicoFuturo(encontrado.dados, "Este agendamento ja passou do horario e nao pode mais ser consultado pelo site.");
  return {
    encontrado: true,
    agendamento: respostaPublica(encontrado.dados)
  };
});

function normalizarOperationIdPublico(valor) {
  try {
    return normalizarOperationId(valor);
  } catch (_) {
    throw new HttpsError(
      "invalid-argument",
      "Esta pagina esta desatualizada. Recarregue-a antes de tentar agendar."
    );
  }
}

function normalizarSessaoVerificacaoPublica(valor) {
  try {
    return normalizarOperationId(valor);
  } catch (_) {
    throw new HttpsError(
      "invalid-argument",
      "Identificador de sessao invalido. Recarregue a pagina e tente novamente."
    );
  }
}

function resolverResultadoOperacaoAgendamento(dados, payloadHash) {
  try {
    return resolverOperacaoExistente(dados, payloadHash);
  } catch (err) {
    if (err && err.code === "operacao-conflitante") {
      throw new HttpsError(
        "failed-precondition",
        "Esta tentativa de agendamento ja foi associada a outros dados. Recarregue a pagina."
      );
    }
    throw new HttpsError(
      "internal",
      "Nao foi possivel validar com seguranca esta tentativa de agendamento."
    );
  }
}

// Cada pedido entra nas metricas da abertura (metricas-abertura.js), fora da
// transacao e sem poder atrasar ou derrubar o agendamento.
exports.criarAgendamentoCidadao = onCall(agendamentoPicoOptions, comMetricaAbertura(registrarMetricaAbertura, async (request) => {
  recusarTokenAppCheckReaproveitado(request);
  const dadosRequisicao = request.data || {};
  const nome = normalizarTexto(dadosRequisicao.nome, "o nome completo", 5, 120);
  const cpfNum = normalizarCpf(dadosRequisicao.cpf);
  const telefone = normalizarTelefone(dadosRequisicao.telefone);
  const email = normalizarEmail(dadosRequisicao.email);
  const dataNasc = normalizarData(dadosRequisicao.nascimento);
  // Nascimento no futuro ou antes de 1900 e erro de digitacao, e entraria
  // gravado no agendamento (auditoria de 16/10/2026, BUG-04).
  if (dataNasc > hojeSaoPauloISO() || dataNasc < "1900-01-01") {
    throw new HttpsError("invalid-argument", "Informe a data de nascimento corretamente.");
  }
  const dataISO = normalizarData(dadosRequisicao.data, "data do agendamento");
  const hora = normalizarHora(dadosRequisicao.hora);
  // Convite para avaliar o atendimento: consentimento proprio, opcional, e so
  // faz sentido com e-mail (LGPD-04).
  const consentimentoAvaliacao = dadosRequisicao.aceiteAvaliacao === true && Boolean(email);
  // Avisos do agendamento no WhatsApp (confirmacao, lembrete e cancelamento):
  // consentimento proprio e opcional. Fica fora do hash de
  // idempotencia, como o do convite.
  const consentimentoWhatsapp = dadosRequisicao.aceiteWhatsapp === true;
  // CONTENCAO B4. O booleano vinha do cliente e nada ligava quem chamava ao CPF
  // informado: com substituirAnterior=true bastava conhecer um CPF para liberar a
  // vaga da vitima, inativar o agendamento dela e criar outro com dados proprios.
  // Ate existir prova de titularidade (token emitido apos autenticacao real do
  // agendamento), a substituicao fica desativada e o cidadao precisa cancelar antes.
  const substituirAnterior = false;
  const operationIdInformado = typeof dadosRequisicao.operationId === "string"
    && dadosRequisicao.operationId.trim() !== "";
  const operationId = operationIdInformado
    ? normalizarOperationIdPublico(dadosRequisicao.operationId)
    : crypto.randomBytes(16).toString("hex");

  const payloadHash = hashPayloadAgendamento({
    operationId,
    nome,
    cpfNum,
    telefone,
    email,
    dataNasc,
    dataISO,
    hora,
    substituirAnterior
  });
  const operacaoRef = db.collection("operacoes_agendamento").doc(operationId);
  const operacaoExistenteDoc = await operacaoRef.get();
  if (operacaoExistenteDoc.exists) {
    await aplicarRateLimit(request, "repetir_agendamento", 60, 10 * 60 * 1000, operationId);
    return resolverResultadoOperacaoAgendamento(operacaoExistenteDoc.data(), payloadHash);
  }

  await aplicarRateLimit(request, "criar_agendamento", 20, 10 * 60 * 1000, cpfNum);
  const bloqueio = await buscarBloqueioAtivoCpf(cpfNum, dataNasc);
  if (bloqueio) {
    throw erroCpfBloqueado(bloqueio);
  }

  const cpfFormatado = formatarCpf(cpfNum);
  const cpfHashId = cpfDocId(cpfNum);
  // Definido dentro da transacao: e a primeira vaga livre do horario.
  let slotId = "";
  await validarSlotDisponivel(dataISO, hora);

  const criado = new Date().toISOString();
  const agendamentoRef = db.collection("dados_cidadaos").doc();
  // O protocolo continua nascendo com o agendamento: o painel da recepcao busca
  // por ele. Para o cidadao, desde 28/12/2026 a chave de ver e cancelar e o
  // celular informado ao marcar (validarFatorExtra).
  const protocolo = gerarProtocolo(agendamentoRef.id);
  const cpfRef = db.collection("cpfs_agendados").doc(cpfHashId);
  const cpfLegadoRef = db.collection("cpfs_agendados").doc(cpfNum);
  const bloqueioRef = db.collection("bloqueios_agendamento").doc(cpfNum);
  const agendaRef = AGENDA_REF();
  const expiraEmOperacao = Timestamp.fromMillis(Date.now() + OPERACAO_AGENDAMENTO_TTL_MS);
  // Tetos por telefone e por origem (limites-agendamento.js). A origem usa o IP
  // acrescentado pelo balanceador, nao o primeiro X-Forwarded-For do cliente.
  // Sem IP utilizavel o teto de origem nao se aplica.
  const hojeLimites = hojeSaoPauloISO();
  const telefoneRef = db.collection("telefones_agendados").doc(telefoneDocId(telefoneCanonico(telefone)));
  const chaveOrigem = chaveOrigemLimite(ipOrigemConfiavel(request));
  const origemRef = chaveOrigem
    ? db.collection("limites_origem").doc(limiteOrigemDocId(chaveOrigem, hojeLimites))
    : null;

  const resultadoTransacao = await db.runTransaction(async (t) => {
    const operacaoDoc = await t.get(operacaoRef);
    if (operacaoDoc.exists) {
      return resolverResultadoOperacaoAgendamento(operacaoDoc.data(), payloadHash);
    }

    const [cpfDoc, cpfLegadoDoc, bloqueioDoc, agendaDoc, telefoneDoc, origemDoc] = await Promise.all([
      t.get(cpfRef),
      t.get(cpfLegadoRef),
      t.get(bloqueioRef),
      t.get(agendaRef),
      t.get(telefoneRef),
      origemRef ? t.get(origemRef) : Promise.resolve(null)
    ]);

    const bloqueioRevalidado = bloqueioDoc.exists ? bloqueioAtivoDeDoc(bloqueioDoc.data()) : null;
    if (bloqueioRevalidado) {
      throw erroCpfBloqueado({
        ...bloqueioRevalidado,
        nascimentoConfere: nascimentoConfereBloqueio(bloqueioDoc.data(), cpfNum, dataNasc)
      });
    }

    const agendaTransacao = processarAgenda(agendaDoc.exists ? agendaDoc.data() : {});
    checarDisponibilidade(agendaTransacao, dataISO, hora);
    const capacidade = vagasDoHorario(agendaTransacao, dataISO, hora);

    // Cada vaga do horario e um documento. Ler todas dentro da transacao faz
    // duas pessoas disputando a mesma vaga livre colidirem: uma so a leva.
    const posicoes = await lerVagasDoHorario((refs) => t.getAll(...refs), dataISO, hora);
    const ocupadas = posicoes.filter((posicao) => posicao.ocupada);
    const livre = posicoes.find((posicao) => !posicao.ocupada);
    // Reenvio do cliente antigo (sem operationId) do mesmo pedido ja gravado.
    const reenvio = !operationIdInformado && ocupadas.find((posicao) => posicao.agendamentoDoc
      && agendamentoCorrespondeAoPedido(posicao.agendamentoDoc.data(), {
        nome,
        cpfNum,
        telefone,
        email,
        dataNasc,
        dataISO,
        hora
      }));
    if (reenvio) {
      const agSlotDoc = reenvio.agendamentoDoc;
      return {
        agendamento: {
          id: agSlotDoc.id,
          dataISO,
          dataBR: dataBr(dataISO),
          hora,
          protocolo: agSlotDoc.data().protocolo || ""
        },
        substituiu: null
      };
    }
    if (ocupadas.length >= capacidade || !livre) {
      throw new HttpsError(
        "already-exists",
        "Este horario foi preenchido por outra pessoa. Escolha outro horario.",
        { tipo: TIPO_CONFLITO_HORARIO_PREENCHIDO }
      );
    }
    const slotRef = livre.ref;
    slotId = slotRef.id;

    const cpfRefs = [
      { ref: cpfRef, doc: cpfDoc },
      { ref: cpfLegadoRef, doc: cpfLegadoDoc }
    ].filter((item, index, lista) => item.doc.exists && lista.findIndex((outro) => outro.ref.path === item.ref.path) === index);

    let agendamentoAtivoExistente = null;
    let agendamentoAtivoExistenteRef = null;
    const cpfRefsObsoletos = [];
    for (const item of cpfRefs) {
      const agendamentoId = item.doc.data().agendamentoId;
      if (!agendamentoId) {
        cpfRefsObsoletos.push(item.ref);
        continue;
      }
      const agRef = db.collection("dados_cidadaos").doc(agendamentoId);
      const agCpfDoc = await t.get(agRef);
      if (agCpfDoc.exists && agendamentoSeguraCpf(agCpfDoc.data(), hojeLimites)) {
        if (!agendamentoAtivoExistente) {
          agendamentoAtivoExistente = agCpfDoc.data();
          agendamentoAtivoExistenteRef = agRef;
        }
      } else {
        cpfRefsObsoletos.push(item.ref);
      }
    }

    if (agendamentoAtivoExistente && !substituirAnterior) {
      // CONTENCAO B4. Nao devolver data e hora: quem chama provou apenas conhecer
      // um CPF, e isso revelava quando a pessoa sera atendida. Para ver ou cancelar
      // o proprio agendamento o cidadao usa a consulta, que exige data de nascimento.
      throw new HttpsError(
        "already-exists",
        "Este CPF ja possui um agendamento ativo. Use \"Consultar meu agendamento\" para ver os detalhes ou cancelar.",
        { tipo: "cpf-ja-agendado" }
      );
    }

    // Tetos conferidos dentro da transacao: uma rajada em paralelo do mesmo
    // telefone ou da mesma origem colide aqui e nao passa inteira. Ficam depois
    // da vaga e do CPF para que os erros mais especificos continuem saindo antes.
    const limites = normalizarLimitesAgendamento(agendaDoc.exists ? agendaDoc.data().limitesAgendamento : null);
    const idsTelefone = telefoneDoc.exists && Array.isArray(telefoneDoc.data().agendamentoIds)
      ? [...new Set(telefoneDoc.data().agendamentoIds.filter((id) => typeof id === "string" && id))].slice(0, 20)
      : [];
    const docsTelefone = idsTelefone.length
      ? await t.getAll(...idsTelefone.map((id) => db.collection("dados_cidadaos").doc(id)))
      : [];
    const contamNoTelefone = agendamentosQueContamNoTelefone(docsTelefone, hojeLimites, agendamentoEstaAtivo);
    if (excedeTeto(contamNoTelefone.length, limites.porTelefone)) {
      console.warn("Agendamento recusado pelo teto por telefone.", { tipo: TIPO_LIMITE_TELEFONE, teto: limites.porTelefone });
      throw new HttpsError("resource-exhausted", mensagemLimiteTelefone(limites.porTelefone), { tipo: TIPO_LIMITE_TELEFONE, teto: limites.porTelefone });
    }
    const dadosOrigem = origemDoc && origemDoc.exists ? origemDoc.data() : {};
    const usadosOrigem = dadosOrigem.dataISO === hojeLimites && Number.isInteger(dadosOrigem.contagem)
      ? dadosOrigem.contagem
      : 0;
    if (origemRef && excedeTeto(usadosOrigem, limites.porOrigemDia)) {
      console.warn("Agendamento recusado pelo teto por origem.", { tipo: TIPO_LIMITE_ORIGEM, teto: limites.porOrigemDia });
      throw new HttpsError("resource-exhausted", mensagemLimiteOrigem(), { tipo: TIPO_LIMITE_ORIGEM, teto: limites.porOrigemDia });
    }

    let agendamentoSubstituido = null;
    if (agendamentoAtivoExistente && substituirAnterior) {
      const slotAntigoId = agendamentoAtivoExistente.slotId || `${agendamentoAtivoExistente.dataISO}_${agendamentoAtivoExistente.hora}`;
      if (slotAntigoId && slotAntigoId !== slotId && slotAntigoId !== "undefined_undefined") {
        t.delete(db.collection("vagas_ocupadas").doc(slotAntigoId));
      }
      t.set(agendamentoAtivoExistenteRef, {
        status: "remarcado",
        canceladoEm: criado,
        canceladoPor: "cidadao_substituicao",
        statusAtualizadoEm: criado,
        ativo: false,
        remarcadoParaAgendamentoId: agendamentoRef.id
      }, { merge: true });
      agendamentoSubstituido = {
        id: agendamentoAtivoExistenteRef.id,
        dataISO: agendamentoAtivoExistente.dataISO,
        dataBR: dataBr(agendamentoAtivoExistente.dataISO),
        hora: agendamentoAtivoExistente.hora
      };
    }

    cpfRefsObsoletos.forEach((ref) => t.delete(ref));

    const resultado = {
      agendamento: {
        id: agendamentoRef.id,
        dataISO,
        dataBR: dataBr(dataISO),
        hora,
        protocolo
      },
      substituiu: agendamentoSubstituido
    };

    // set sobrescreve a vaga de um agendamento ja cancelado, se for o caso.
    t.set(slotRef, { dataISO, hora, contabilizaVaga: true, origem: "publico", agendamentoId: agendamentoRef.id, criado });
    t.set(cpfRef, { agendamentoId: agendamentoRef.id, slotId, criado });
    t.set(agendamentoRef, {
      nome,
      cpf: cpfFormatado,
      telefone,
      email,
      dataNasc,
      dataISO,
      hora,
      slotId,
      protocolo,
      status: "agendado",
      criado,
      statusAtualizadoEm: criado,
      ...(consentimentoAvaliacao ? { consentimentoAvaliacao: true, consentimentoAvaliacaoEm: criado } : {}),
      ...(consentimentoWhatsapp ? { avisoWhatsapp: true, avisoWhatsappEm: criado } : {})
    });
    t.create(operacaoRef, {
      tipo: "criar_agendamento",
      versao: OPERACAO_AGENDAMENTO_VERSAO,
      payloadHash,
      resultado,
      agendamentoId: agendamentoRef.id,
      criadoEm: FieldValue.serverTimestamp(),
      expiraEm: expiraEmOperacao
    });

    // Contadores so andam quando a reserva grava. Indice do telefone guarda so
    // os ids que ainda contam; a limpeza diaria apaga o doc depois da ultima data.
    const contamDepois = [...contamNoTelefone, { id: agendamentoRef.id, dataISO }];
    const ultimaDataTelefone = contamDepois.map((item) => item.dataISO).sort().pop();
    t.set(telefoneRef, {
      agendamentoIds: contamDepois.map((item) => item.id),
      atualizado: criado,
      expiraEm: Timestamp.fromMillis(expiracaoAposData(ultimaDataTelefone))
    });
    if (origemRef) {
      t.set(origemRef, {
        dataISO: hojeLimites,
        contagem: usadosOrigem + 1,
        atualizado: criado,
        expiraEm: Timestamp.fromMillis(expiracaoAposData(hojeLimites))
      });
    }

    return resultado;
  }).catch(relancarConflitoComAgenda);

  return resultadoTransacao;
}));

exports.prepararCancelamentoCidadao = onCall(publicCallableOptions, async (request) => {
  await aplicarRateLimit(request, "preparar_cancelamento", 6, 10 * 60 * 1000, digitosCpf(request.data && request.data.cpf));
  // Teto por ORIGEM, sem User-Agent na chave. O limite acima usa
  // SHA256(ip|user-agent|cpf): o cabecalho vem do cliente, entao rotaciona-lo
  // reinicia a contagem num documento novo. O User-Agent fica onde esta porque
  // e ele que espalha a carga no pico -- atras de um CGNAT, celulares do mesmo
  // modelo cairiam todos no mesmo documento e disputariam a transacao. Este
  // segundo teto e o que a rotacao nao contorna, e vale mais alto para nao
  // punir quem legitimamente usa celular e computador.
  await aplicarRateLimitOrigem(request, "preparar_cancelamento_origem", 15, 10 * 60 * 1000, digitosCpf(request.data && request.data.cpf));
  const cpfNum = normalizarCpf(request.data.cpf);
  const encontrado = await localizarAgendamento(request.data.cpf, request.data.nascimento);
  validarFatorExtra(encontrado.dados, request.data.fatorExtra, request.data.fatorExtra);
  validarAgendamentoPublicoFuturo(encontrado.dados, "Este agendamento ja passou do horario e nao pode mais ser cancelado pelo site.");
  const token = crypto.randomBytes(32).toString("hex");
  const expiraEm = Timestamp.fromMillis(Date.now() + CANCELAMENTO_TTL_MS);

  await db.collection("cancelamentos_pendentes").doc(token).set({
    agendamentoId: encontrado.agendamentoId,
    cpfDocIds: [...new Set([...(encontrado.cpfDocIds || []), cpfDocId(cpfNum), cpfNum])],
    slotId: encontrado.slotId,
    criadoEm: FieldValue.serverTimestamp(),
    expiraEm
  });

  return {
    token,
    expiraEm: expiraEm.toMillis(),
    agendamento: respostaPublica(encontrado.dados)
  };
});

exports.cancelarAgendamentoCidadao = onCall(publicCallableOptions, async (request) => {
  await aplicarRateLimit(request, "cancelar_agendamento", 10, 10 * 60 * 1000);
  const token = String(request.data.token || "").trim();
  if (!/^[a-f0-9]{64}$/.test(token)) {
    throw new HttpsError("invalid-argument", "Solicitacao de cancelamento invalida.");
  }

  const tokenRef = db.collection("cancelamentos_pendentes").doc(token);

  await db.runTransaction(async (t) => {
    const tokenDoc = await t.get(tokenRef);
    if (!tokenDoc.exists) {
      throw new HttpsError("not-found", "Solicitacao de cancelamento expirada. Localize o agendamento novamente.");
    }

    const pendente = tokenDoc.data();
    if (!pendente.expiraEm || pendente.expiraEm.toMillis() < Date.now()) {
      t.delete(tokenRef);
      throw new HttpsError("deadline-exceeded", "Solicitacao de cancelamento expirada. Localize o agendamento novamente.");
    }

    const agRef = db.collection("dados_cidadaos").doc(pendente.agendamentoId);
    const agDoc = await t.get(agRef);
    const dados = agDoc.exists ? agDoc.data() : {};
    const slotId = pendente.slotId || dados.slotId || `${dados.dataISO}_${dados.hora}`;

    if (agDoc.exists) {
      validarAgendamentoPublicoFuturo(dados, "Este agendamento ja passou do horario e nao pode mais ser cancelado pelo site.");
    }

    // CONTENCAO B5. O token guarda uma fotografia de 30 minutos. Sem conferir o
    // dono atual, dois tokens irmaos do mesmo agendamento permitiam: cancelar com
    // o primeiro, outra pessoa reservar a vaga liberada, e o segundo apagar a vaga
    // dela -- deixando o agendamento sem vaga e a mesma vaga livre para um terceiro.
    // Toda leitura precisa vir antes de qualquer escrita na transacao.
    const cpfDocIdsUnicos = [...new Set((Array.isArray(pendente.cpfDocIds) ? pendente.cpfDocIds : []).filter(Boolean))];
    const slotRefAlvo = slotId && slotId !== "undefined_undefined"
      ? db.collection("vagas_ocupadas").doc(slotId)
      : null;
    const [slotDoc, cpfDocs] = await Promise.all([
      slotRefAlvo ? t.get(slotRefAlvo) : Promise.resolve(null),
      Promise.all(cpfDocIdsUnicos.map((docId) => t.get(db.collection("cpfs_agendados").doc(docId))))
    ]);

    if (slotRefAlvo && slotDoc.exists && slotDoc.data().agendamentoId === pendente.agendamentoId) {
      t.delete(slotRefAlvo);
    }

    if (agDoc.exists) {
      const agora = new Date().toISOString();
      t.set(agRef, {
        status: "cancelado_cidadao",
        canceladoEm: agora,
        canceladoPor: "cidadao",
        statusAtualizadoEm: agora,
        ativo: false
      }, { merge: true });
    }

    // Mesma regra para os indices de CPF: so remove o que ainda aponta para este
    // agendamento. Um indice ja reapontado pertence a um agendamento posterior.
    cpfDocs.forEach((doc, indice) => {
      if (doc.exists && doc.data().agendamentoId === pendente.agendamentoId) {
        t.delete(db.collection("cpfs_agendados").doc(cpfDocIdsUnicos[indice]));
      }
    });

    t.delete(tokenRef);
  });

  return { cancelado: true };
});

exports.criarEncaixeManual = onCall(callableOptions, async (request) => {
  const adminEmail = await assertAdmin(request);
  const nome = normalizarTexto(request.data.nome, "o nome", 2, 120);
  const cpfInformado = String(request.data.cpf || "").replace(/\D/g, "");
  const cpfNum = cpfInformado ? normalizarCpf(cpfInformado) : "";
  const telefone = normalizarTelefoneOpcional(request.data.telefone);
  const dataNasc = normalizarDataOpcional(request.data.nascimento);
  const dataISO = normalizarData(request.data.data, "data do agendamento");
  const hora = normalizarHora(request.data.hora);
  const cpfFormatado = cpfNum ? formatarCpf(cpfNum) : "";
  const cpfHashId = cpfNum ? cpfDocId(cpfNum) : "";

  if (dataISO < hojeSaoPauloISO()) {
    throw new HttpsError("failed-precondition", "Data indisponivel para encaixe.");
  }

  const criado = new Date().toISOString();
  const agendamentoRef = db.collection("dados_cidadaos").doc();
  const protocolo = gerarProtocolo(agendamentoRef.id);
  const slotId = `manual_${agendamentoRef.id}`;
  const slotRef = db.collection("vagas_ocupadas").doc(slotId);
  const cpfRef = cpfHashId ? db.collection("cpfs_agendados").doc(cpfHashId) : null;
  const cpfLegadoRef = cpfNum ? db.collection("cpfs_agendados").doc(cpfNum) : null;

  await db.runTransaction(async (t) => {
    const cpfDoc = cpfRef ? await t.get(cpfRef) : null;
    const cpfLegadoDoc = cpfLegadoRef ? await t.get(cpfLegadoRef) : null;

    // O indice sozinho nao prova agendamento ativo: ele sobrevive ao dia do
    // atendimento, e o encaixe era recusado a quem ja tinha vindo ou faltado.
    const idsNoIndice = [...new Set([cpfDoc, cpfLegadoDoc]
      .filter((doc) => doc && doc.exists && doc.data().agendamentoId)
      .map((doc) => doc.data().agendamentoId))];
    const agendamentosDoCpf = await Promise.all(
      idsNoIndice.map((id) => t.get(db.collection("dados_cidadaos").doc(id)))
    );
    if (agendamentosDoCpf.some((doc) => doc.exists && agendamentoSeguraCpf(doc.data()))) {
      throw new HttpsError("already-exists", "Este CPF ja possui um agendamento ativo.");
    }
    if (cpfLegadoDoc && cpfLegadoDoc.exists) {
      t.delete(cpfLegadoRef);
    }

    t.set(slotRef, { dataISO, hora, contabilizaVaga: false, origem: "manual", agendamentoId: agendamentoRef.id });
    if (cpfRef) {
      t.set(cpfRef, { agendamentoId: agendamentoRef.id, slotId, criado });
    }
    t.set(agendamentoRef, {
      nome,
      cpf: cpfFormatado,
      telefone,
      email: "",
      dataNasc,
      dataISO,
      hora,
      slotId,
      protocolo,
      status: "agendado",
      statusAtualizadoEm: criado,
      insercaoManual: true,
      criado,
      criadoPor: adminEmail
    });
    t.set(db.collection("logs_admin").doc(), {
      acao: "encaixe_manual",
      agendamentoId: agendamentoRef.id,
      protocolo,
      dataISO,
      hora,
      adminEmail,
      criadoEm: FieldValue.serverTimestamp()
    });
  });

  return {
    agendamento: {
      id: agendamentoRef.id,
      dataISO,
      dataBR: dataBr(dataISO),
      hora,
      protocolo
    }
  };
});

exports.atualizarObservacaoAdmin = onCall(callableOptions, async (request) => {
  const adminEmail = await assertAdmin(request);
  const agendamentoId = String(request.data.agendamentoId || "").trim();
  const observacaoInterna = normalizarTextoOpcional(request.data.observacaoInterna, 800);
  if (!agendamentoId) {
    throw new HttpsError("invalid-argument", "Agendamento invalido.");
  }

  const agRef = db.collection("dados_cidadaos").doc(agendamentoId);
  const agDoc = await agRef.get();
  if (!agDoc.exists) {
    throw new HttpsError("not-found", "Agendamento nao encontrado.");
  }

  await agRef.set({
    observacaoInterna,
    observacaoAtualizadaEm: new Date().toISOString(),
    observacaoAtualizadaPor: adminEmail
  }, { merge: true });

  await db.collection("logs_admin").add({
    acao: "atualizar_observacao",
    agendamentoId,
    protocolo: agDoc.data().protocolo || "",
    adminEmail,
    criadoEm: FieldValue.serverTimestamp(),
    criado: new Date().toISOString()
  });

  return { ok: true };
});

// Remarcacao pela recepcao, em transacao.
//
// O painel fazia isto direto no Firestore, e com dois defeitos:
//   - lia as vagas do horario FORA de transacao e gravava depois com merge: um
//     cidadao que reservasse aquela vaga no intervalo tinha o agendamentoId
//     sobrescrito, e duas pessoas ficavam no mesmo horario;
//   - apagava a vaga antiga de forma INCONDICIONAL. Com a lista desatualizada
//     (remarcar A, B reservar o horario antigo de A, remarcar A de novo pela
//     linha velha), a vaga de B sumia e o horario voltava a ser oferecido.
// E a mesma falha B5 ja fechada no cancelamento. Aqui vale a mesma regra: todas
// as leituras antes de qualquer escrita, e so se apaga ou se reaproveita a vaga
// que AINDA aponta para este agendamento.
exports.remarcarAgendamentoAdmin = onCall(callableOptions, async (request) => {
  const adminEmail = await assertAdmin(request);
  const dadosRequisicao = request.data || {};
  const agendamentoId = String(dadosRequisicao.agendamentoId || "").trim();
  if (!agendamentoId) {
    throw new HttpsError("invalid-argument", "Agendamento invalido.");
  }
  const dataISO = normalizarData(dadosRequisicao.data, "data do agendamento");
  const hora = normalizarHora(dadosRequisicao.hora);
  const contabilizaVaga = dadosRequisicao.contabilizaVaga === true;

  if (dataISO < hojeSaoPauloISO()) {
    throw new HttpsError("failed-precondition", "Nao e possivel remarcar para data passada.");
  }

  const agRef = db.collection("dados_cidadaos").doc(agendamentoId);
  const agora = new Date().toISOString();
  let retorno = null;

  await db.runTransaction(async (t) => {
    // ---- Leituras ----------------------------------------------------------
    const agDoc = await t.get(agRef);
    if (!agDoc.exists) {
      throw new HttpsError("not-found", "Agendamento nao encontrado.");
    }
    const dados = agDoc.data();
    // Substituido pelo proprio cidadao: o agendamento que vale e o novo.
    if (dados.remarcadoParaAgendamentoId || dados.canceladoPor === "cidadao_substituicao") {
      throw new HttpsError(
        "failed-precondition",
        "Este agendamento foi substituido por outro do mesmo cidadao. Remarque o agendamento atual."
      );
    }
    const estavaAtivo = agendamentoEstaAtivo(dados);

    const slotAntigoId = dados.slotId || (dados.dataISO && dados.hora ? `${dados.dataISO}_${dados.hora}` : "");
    const slotAntigoRef = slotAntigoId && slotAntigoId !== "undefined_undefined"
      ? db.collection("vagas_ocupadas").doc(slotAntigoId)
      : null;
    const cpfNum = String(dados.cpf || "").replace(/\D/g, "");
    const cpfRefs = cpfNum.length === 11
      ? [...new Set([cpfDocId(cpfNum), cpfNum])].map((id) => db.collection("cpfs_agendados").doc(id))
      : [];

    const [slotAntigoDoc, cpfDocs, agendaDoc, posicoes] = await Promise.all([
      slotAntigoRef ? t.get(slotAntigoRef) : Promise.resolve(null),
      Promise.all(cpfRefs.map((ref) => t.get(ref))),
      contabilizaVaga ? t.get(AGENDA_REF()) : Promise.resolve(null),
      contabilizaVaga ? lerVagasDoHorario((refs) => t.getAll(...refs), dataISO, hora) : Promise.resolve([])
    ]);

    // Reativar um agendamento cancelado nao pode criar um segundo agendamento
    // ativo para o mesmo CPF.
    const outrosIdsNoIndice = [...new Set(cpfDocs
      .filter((doc) => doc.exists && doc.data().agendamentoId && doc.data().agendamentoId !== agendamentoId)
      .map((doc) => doc.data().agendamentoId))];
    const outrosAgendamentos = await Promise.all(
      outrosIdsNoIndice.map((id) => t.get(db.collection("dados_cidadaos").doc(id)))
    );
    const cpfTemOutroAtivo = outrosAgendamentos.some((doc) => doc.exists && agendamentoSeguraCpf(doc.data()));
    if (!estavaAtivo && cpfTemOutroAtivo) {
      throw new HttpsError(
        "failed-precondition",
        "Este CPF ja tem outro agendamento ativo. Remarque ou cancele o agendamento atual."
      );
    }

    // A vaga antiga so e deste agendamento se ainda apontar para ele.
    const slotAntigoEhProprio = Boolean(slotAntigoDoc && slotAntigoDoc.exists
      && slotAntigoDoc.data().agendamentoId === agendamentoId);

    // Vaga contabilizada: a primeira livre do horario, respeitando quantas
    // vagas a grade daquela data oferece. Se o agendamento ja ocupa uma vaga
    // deste mesmo horario, ele a mantem.
    let novoSlotId = `manual_${agendamentoId}`;
    if (contabilizaVaga) {
      const agendaTransacao = processarAgenda(agendaDoc && agendaDoc.exists ? agendaDoc.data() : {});
      // Sem Math.max(1, ...): horario fora da grade tem zero vagas e e recusado.
      // Para atender fora da grade a recepcao desmarca "contar vaga" (encaixe).
      const capacidade = vagasDoHorario(agendaTransacao, dataISO, hora);
      if (capacidade < 1) {
        throw new HttpsError(
          "failed-precondition",
          `Nao ha horario ${hora} na grade de ${dataBr(dataISO)}. Escolha um horario da grade ou desmarque "contar vaga" para fazer um encaixe.`
        );
      }
      const propria = posicoes.find((posicao) => posicao.agendamentoDoc && posicao.agendamentoDoc.id === agendamentoId);
      const ocupadasPorOutros = posicoes.filter((posicao) => posicao.ocupada && posicao !== propria);
      const livre = posicoes.find((posicao) => !posicao.ocupada);
      if (!propria && (ocupadasPorOutros.length >= capacidade || !livre)) {
        throw new HttpsError("already-exists", "Este horario ja esta ocupado. Escolha outro horario.");
      }
      novoSlotId = propria ? propria.ref.id : livre.ref.id;
    }
    const novoSlotRef = db.collection("vagas_ocupadas").doc(novoSlotId);

    // ---- Escritas ----------------------------------------------------------
    const vagaAntigaLiberada = Boolean(slotAntigoEhProprio && slotAntigoId !== novoSlotId);
    if (vagaAntigaLiberada) {
      t.delete(slotAntigoRef);
    }

    // set sem merge: a vaga escolhida esta livre (inexistente ou de agendamento
    // inativo) ou ja e deste agendamento. Nada de outra pessoa sobrevive nela.
    t.set(novoSlotRef, {
      dataISO,
      hora,
      contabilizaVaga,
      origem: contabilizaVaga ? "admin_remarcacao" : "manual",
      agendamentoId,
      atualizadoEm: agora
    });

    const remarcacao = {
      deDataISO: dados.dataISO || "",
      deHora: dados.hora || "",
      paraDataISO: dataISO,
      paraHora: hora,
      contabilizaVaga,
      reativado: !estavaAtivo,
      vagaAntigaLiberada,
      adminEmail,
      criado: agora
    };

    const atualizacao = {
      dataISO,
      hora,
      slotId: novoSlotId,
      insercaoManual: !contabilizaVaga,
      status: "remarcado",
      // Remarcar reativa: o agendamento continua valendo na nova data.
      ativo: true,
      remarcadoEm: agora,
      remarcadoPor: adminEmail,
      statusAtualizadoEm: agora,
      statusAtualizadoPor: adminEmail,
      alteradoPor: adminEmail,
      remarcacoes: FieldValue.arrayUnion(remarcacao)
    };
    t.set(agRef, atualizacao, { merge: true });

    // Indice de CPF: aponta para este agendamento, salvo quando ja aponta para
    // outro agendamento ativo do mesmo CPF. O indice legado (CPF em texto) so e
    // atualizado se ja existir: nao se cria documento novo com CPF no id.
    if (!cpfTemOutroAtivo) {
      cpfRefs.forEach((ref, indice) => {
        const ehHash = indice === 0;
        if (!ehHash && !cpfDocs[indice].exists) return;
        t.set(ref, { agendamentoId, slotId: novoSlotId, atualizado: agora }, { merge: true });
      });
    }

    t.set(db.collection("logs_admin").doc(), {
      acao: "remarcar_agendamento",
      agendamentoId,
      protocolo: dados.protocolo || "",
      detalhes: remarcacao,
      adminEmail,
      criadoEm: FieldValue.serverTimestamp(),
      criado: agora
    });

    retorno = {
      id: agendamentoId,
      dataISO,
      dataBR: dataBr(dataISO),
      hora,
      slotId: novoSlotId,
      insercaoManual: !contabilizaVaga,
      status: "remarcado",
      ativo: true,
      remarcadoEm: agora,
      remarcadoPor: adminEmail,
      vagaAntigaLiberada,
      reativado: !estavaAtivo
    };
  });

  return { agendamento: retorno };
});

// Cancelamento pela recepcao, em transacao.
//
// O painel fazia isto direto no Firestore: marcava o status e chamava
// vagas_ocupadas.doc(slotId).delete() de forma INCONDICIONAL, engolindo o erro.
// E a mesma falha B5 que foi fechada em cancelarAgendamentoCidadao e que aqui
// continuava aberta:
//
//   1. a recepcao cancela A das 14:30 -> a vaga e liberada
//   2. o cidadao B reserva as 14:30 -> nasce um novo documento de vaga
//   3. a recepcao cancela de novo a linha velha de A, ainda no cache da tela
//   4. a vaga de B desaparece, o agendamento de B sobrevive, e o horario volta
//      a ser oferecido -- duas pessoas para as 14:30
//
// A regra e a mesma das outras transacoes: so remove o que AINDA aponta para
// este agendamento, e todas as leituras vem antes de qualquer escrita.
exports.cancelarAgendamentoAdmin = onCall(callableOptions, async (request) => {
  const adminEmail = await assertAdmin(request);
  const agendamentoId = String(request.data && request.data.agendamentoId || "").trim();
  if (!agendamentoId) {
    throw new HttpsError("invalid-argument", "Agendamento invalido.");
  }

  const agRef = db.collection("dados_cidadaos").doc(agendamentoId);
  const agora = new Date().toISOString();
  let retorno = null;

  await db.runTransaction(async (t) => {
    const agDoc = await t.get(agRef);
    if (!agDoc.exists) {
      throw new HttpsError("not-found", "Agendamento nao encontrado.");
    }
    const dados = agDoc.data();

    // Idempotente: cancelar duas vezes nao e erro, e nao pode apagar de novo
    // uma vaga que ja pertence a outra pessoa.
    if (!agendamentoEstaAtivo(dados)) {
      retorno = { cancelado: false, jaEstavaCancelado: true, vagaLiberada: false };
      return;
    }

    const slotId = dados.slotId || (dados.dataISO && dados.hora ? `${dados.dataISO}_${dados.hora}` : "");
    const slotRef = slotId && slotId !== "undefined_undefined"
      ? db.collection("vagas_ocupadas").doc(slotId)
      : null;
    const cpfNum = String(dados.cpf || "").replace(/\D/g, "");
    const cpfDocIds = [...new Set([cpfNum ? cpfDocId(cpfNum) : "", cpfNum].filter(Boolean))];

    // TODAS as leituras antes de qualquer escrita.
    const [slotDoc, cpfDocs] = await Promise.all([
      slotRef ? t.get(slotRef) : Promise.resolve(null),
      Promise.all(cpfDocIds.map((docId) => t.get(db.collection("cpfs_agendados").doc(docId))))
    ]);

    let vagaLiberada = false;
    if (slotRef && slotDoc.exists && slotDoc.data().agendamentoId === agendamentoId) {
      t.delete(slotRef);
      vagaLiberada = true;
    }

    cpfDocs.forEach((doc, indice) => {
      if (doc.exists && doc.data().agendamentoId === agendamentoId) {
        t.delete(db.collection("cpfs_agendados").doc(cpfDocIds[indice]));
      }
    });

    t.set(agRef, {
      status: "cancelado",
      canceladoEm: agora,
      canceladoPor: adminEmail,
      statusAtualizadoEm: agora,
      statusAtualizadoPor: adminEmail,
      alteradoPor: adminEmail,
      ativo: false
    }, { merge: true });

    t.set(db.collection("logs_admin").doc(), {
      acao: "cancelar_agendamento_painel",
      agendamentoId,
      dataISO: dados.dataISO || "",
      hora: dados.hora || "",
      // Registra quando a vaga NAO foi liberada: significa que ela ja pertencia
      // a outra pessoa, e e exatamente o caso que o codigo antigo destruia.
      vagaLiberada,
      slotId,
      adminEmail,
      criadoEm: FieldValue.serverTimestamp(),
      criado: agora
    });

    retorno = { cancelado: true, jaEstavaCancelado: false, vagaLiberada };
  });

  return retorno;
});

// Status do atendimento e falta, pela recepcao, em transacao (auditoria de
// 16/10/2026, SEG-02).
//
// O painel gravava direto em dados_cidadaos e bloqueios_agendamento, e o log
// era escrito pelo proprio navegador depois, sem garantia e com o e-mail que
// o cliente quisesse. Agora o servidor grava agendamento, bloqueio e log na
// mesma transacao, com o e-mail do token. Corrige tambem um defeito antigo:
// trocar "nao compareceu" por outro status nao desfazia o bloqueio, e o CPF
// seguia bloqueado mesmo com a falta corrigida.
const STATUS_ATENDIMENTO_PAINEL = new Set(["agendado", "compareceu", "vai_voltar", "nao_compareceu"]);
// Eram 6 meses ate 23/12/2026. Site, guia, painel e robo dizem o mesmo prazo:
// prazo-do-bloqueio.test.js confere. Nao confundir com LGPD_RETENCAO_MESES.
const BLOQUEIO_FALTA_MESES = 2;
const MOTIVO_BLOQUEIO_FALTA = "Não comparecimento";

// RG pronto para retirar (aba "RG pronto" do painel). A carteira chega na
// Camara com o nome completo na carta; a recepcao acha o cadastro pelo nome e
// marca. O gatilho avisarWhatsappAgendamento poe o aviso na fila do WhatsApp
// (functions/whatsapp-cin.js, tipo rg_pronto). Desfazer antes do envio descarta
// o aviso; marcar de novo gera outro.
exports.marcarRgProntoAdmin = onCall(callableOptions, async (request) => {
  const adminEmail = await assertAdmin(request);
  const agendamentoId = String(request.data && request.data.agendamentoId || "").trim();
  const desfazer = Boolean(request.data && request.data.desfazer === true);
  if (!agendamentoId || agendamentoId.length > 128 || agendamentoId.includes("/")) {
    throw new HttpsError("invalid-argument", "Agendamento invalido.");
  }
  const agRef = db.collection("dados_cidadaos").doc(agendamentoId);
  const agora = new Date().toISOString();
  let retorno = null;

  await db.runTransaction(async (t) => {
    const agDoc = await t.get(agRef);
    if (!agDoc.exists) {
      throw new HttpsError("not-found", "Agendamento nao encontrado.");
    }
    const dados = agDoc.data();
    if (!dados.nome) {
      throw new HttpsError("failed-precondition", "Cadastro anonimizado: nao tem mais nome nem telefone.");
    }
    if (!desfazer && dados.status !== "compareceu") {
      throw new HttpsError("failed-precondition", "So da para marcar RG pronto de quem esta como Compareceu.");
    }
    if (!desfazer && dados.rgPronto === true) {
      retorno = { agendamentoId, jaMarcado: true, atualizacao: { rgPronto: true, rgProntoEm: dados.rgProntoEm || "" } };
      return;
    }
    const atualizacao = desfazer
      ? { rgPronto: false, rgProntoDesfeitoEm: agora, rgProntoDesfeitoPor: adminEmail }
      : { rgPronto: true, rgProntoEm: agora, rgProntoPor: adminEmail };
    t.set(agRef, atualizacao, { merge: true });
    t.set(db.collection("logs_admin").doc(), {
      acao: desfazer ? "rg_pronto_desfeito" : "rg_pronto",
      agendamentoId,
      protocolo: dados.protocolo || "",
      detalhes: { comCelular: Boolean(dados.telefone) },
      adminEmail,
      criadoEm: FieldValue.serverTimestamp(),
      criado: agora
    });
    retorno = { agendamentoId, jaMarcado: false, atualizacao };
  });

  return retorno;
});

exports.alterarStatusAdmin = onCall(callableOptions, async (request) => {
  const adminEmail = await assertAdmin(request);
  const agendamentoId = String(request.data && request.data.agendamentoId || "").trim();
  const status = String(request.data && request.data.status || "");
  if (!agendamentoId) {
    throw new HttpsError("invalid-argument", "Agendamento invalido.");
  }
  if (!STATUS_ATENDIMENTO_PAINEL.has(status)) {
    throw new HttpsError("invalid-argument", "Status invalido. Para cancelar, use o cancelamento.");
  }

  const agRef = db.collection("dados_cidadaos").doc(agendamentoId);
  const agora = new Date().toISOString();
  const hoje = hojeSaoPauloISO();
  let retorno = null;

  await db.runTransaction(async (t) => {
    const agDoc = await t.get(agRef);
    if (!agDoc.exists) {
      throw new HttpsError("not-found", "Agendamento nao encontrado.");
    }
    const dados = agDoc.data();
    const statusAnterior = String(dados.status || "agendado");
    const cpfNum = cpfNumeros(dados.cpf || dados.bloqueioCpf);
    const bloqueioRef = cpfNum.length === 11 ? db.collection("bloqueios_agendamento").doc(cpfNum) : null;
    const bloqueioDoc = bloqueioRef ? await t.get(bloqueioRef) : null;

    const atualizacao = {
      status,
      statusAtualizadoEm: agora,
      statusAtualizadoPor: adminEmail,
      alteradoPor: adminEmail
    };
    let bloqueadoAte = "";
    let bloqueioDesfeito = false;

    if (status === "nao_compareceu" && statusAnterior !== "nao_compareceu") {
      bloqueadoAte = subtrairMesesISO(hoje, -BLOQUEIO_FALTA_MESES);
      const dataFalta = `${dataBr(dados.dataISO)} ${dados.hora || ""}`.trim();
      // Sem nome e telefone: a verificacao do bloqueio so precisa do CPF e da
      // data, e a recepcao ve os dados da pessoa no proprio agendamento.
      Object.assign(atualizacao, {
        bloqueioAtivo: true,
        bloqueioCpf: cpfNum,
        bloqueioMotivo: MOTIVO_BLOQUEIO_FALTA,
        bloqueioDataFalta: dataFalta,
        bloqueadoAte,
        bloqueioCriadoEm: agora,
        bloqueioOrigem: "painel",
        bloqueioLiberado: false
      });
      if (bloqueioRef) {
        t.set(bloqueioRef, {
          cpf: cpfNum,
          agendamentoId,
          ...(dados.dataNasc ? { nascimentoHash: hashNascimentoBloqueio(cpfNum, dados.dataNasc) } : {}),
          motivo: MOTIVO_BLOQUEIO_FALTA,
          dataFalta,
          bloqueadoAte,
          criadoEm: agora,
          origem: "painel",
          liberado: false
        });
      }
    } else if (statusAnterior === "nao_compareceu" && status !== "nao_compareceu" && dados.bloqueioAtivo === true) {
      // Falta registrada por engano: o bloqueio criado por ela sai junto. O
      // registro dedicado so e apagado se for desta falta.
      Object.assign(atualizacao, {
        bloqueioAtivo: false,
        bloqueioLiberado: true,
        dataLiberacao: agora,
        usuarioLiberacao: adminEmail,
        motivoLiberacao: "status_corrigido"
      });
      const dedicado = bloqueioDoc && bloqueioDoc.exists ? bloqueioDoc.data() : null;
      if (dedicado && (dedicado.agendamentoId === agendamentoId
        || (!dedicado.agendamentoId && dedicado.bloqueadoAte === dados.bloqueadoAte))) {
        t.delete(bloqueioRef);
      }
      bloqueioDesfeito = true;
    }

    t.set(agRef, atualizacao, { merge: true });
    t.set(db.collection("logs_admin").doc(), {
      acao: "alterar_status",
      agendamentoId,
      protocolo: dados.protocolo || "",
      detalhes: { de: statusAnterior, para: status, bloqueadoAte, bloqueioDesfeito },
      adminEmail,
      criadoEm: FieldValue.serverTimestamp(),
      criado: agora
    });

    retorno = { agendamentoId, status, bloqueadoAte, bloqueioDesfeito, atualizacao };
  });

  return retorno;
});

// Liberacao de bloqueio pela recepcao. Libera TODOS os bloqueios ativos do
// CPF: a verificacao publica olha o registro dedicado e qualquer agendamento
// com aquele bloqueioCpf, entao liberar so a linha clicada podia deixar o CPF
// bloqueado por uma falta mais antiga.
exports.liberarBloqueioAdmin = onCall(callableOptions, async (request) => {
  const adminEmail = await assertAdmin(request);
  const agendamentoId = String(request.data && request.data.agendamentoId || "").trim();
  if (!agendamentoId) {
    throw new HttpsError("invalid-argument", "Agendamento invalido.");
  }

  const agRef = db.collection("dados_cidadaos").doc(agendamentoId);
  const agora = new Date().toISOString();
  let retorno = null;

  await db.runTransaction(async (t) => {
    const agDoc = await t.get(agRef);
    if (!agDoc.exists) {
      throw new HttpsError("not-found", "Agendamento nao encontrado.");
    }
    const dados = agDoc.data();
    const cpfNum = cpfNumeros(dados.bloqueioCpf || dados.cpf);
    const bloqueioRef = cpfNum.length === 11 ? db.collection("bloqueios_agendamento").doc(cpfNum) : null;
    const [bloqueioDoc, outrosSnap] = await Promise.all([
      bloqueioRef ? t.get(bloqueioRef) : Promise.resolve(null),
      cpfNum.length === 11
        ? t.get(db.collection("dados_cidadaos").where("bloqueioCpf", "==", cpfNum).limit(20))
        : Promise.resolve({ docs: [] })
    ]);

    const liberacao = {
      bloqueioAtivo: false,
      bloqueioLiberado: true,
      dataLiberacao: agora,
      usuarioLiberacao: adminEmail
    };
    const refs = new Map([[agRef.path, agRef]]);
    outrosSnap.docs
      .filter((doc) => doc.data().bloqueioAtivo !== false && doc.data().bloqueioLiberado !== true)
      .forEach((doc) => refs.set(doc.ref.path, doc.ref));
    refs.forEach((ref) => t.set(ref, liberacao, { merge: true }));
    if (bloqueioDoc && bloqueioDoc.exists) t.delete(bloqueioRef);

    t.set(db.collection("logs_admin").doc(), {
      acao: "liberar_bloqueio",
      agendamentoId,
      protocolo: dados.protocolo || "",
      detalhes: { registrosLiberados: refs.size, registroDedicadoRemovido: Boolean(bloqueioDoc && bloqueioDoc.exists) },
      adminEmail,
      criadoEm: FieldValue.serverTimestamp(),
      criado: agora
    });

    retorno = { agendamentoId, registrosLiberados: refs.size, liberacao };
  });

  return retorno;
});

// Conversas do WhatsApp do RG no painel da recepcao ("como um zap web"),
// pedido do responsavel em 29/12/2026. O painel nao fala com o WhatsApp: chama
// esta funcao, que confere o admin e repassa ao fluxo CinWhatsConversa do n8n
// da Camara com o mesmo segredo da fila de avisos. Nada das conversas e
// gravado no Firestore; logs_admin guarda so quem respondeu, quando, o final
// do numero e o tamanho. Regras em functions/whatsapp-conversas.js.
const whatsappCinConversasUrl = defineString("WHATSAPP_CIN_CONVERSAS_URL", {
  default: "https://camara-itanhandu-n8n.kip816.easypanel.host/webhook/cin-whatsapp-conversas"
});
const servicoConversasWhatsapp = criarServicoConversas({
  aceitarLocal: process.env.FUNCTIONS_EMULATOR === "true"
});
// A tela aberta pede a conversa a cada 15 s e a lista a cada 60 s (5 por
// minuto). 60 por minuto por pessoa da folga para duas abas e cliques.
const tetoLeituraConversas = criarTetoEmMemoria({ limite: 60, janelaMs: 60 * 1000 });
const MENSAGENS_CONVERSAS = {
  sem_conversa: "Este numero ainda nao tem conversa com o RG.",
  whatsapp: "O WhatsApp do RG nao respondeu.",
  sem_resposta: "O servidor das mensagens nao respondeu.",
  configuracao: "As conversas nao estao configuradas no servidor.",
  muitas: "Muitos pedidos em pouco tempo.",
  texto_vazio: "Mensagem vazia.",
  texto_longo: "Mensagem longa demais.",
  pedido: "Pedido invalido."
};

exports.conversasWhatsappAdmin = onCall({
  ...callableOptions,
  timeoutSeconds: 60,
  secrets: [whatsappCinToken]
}, async (request) => {
  const adminEmail = await assertAdmin(request, { conversas: true });
  const recusar = (codigo, motivo) => new HttpsError(codigo, MENSAGENS_CONVERSAS[motivo] || MENSAGENS_CONVERSAS.pedido, { motivo });

  let pedido;
  try {
    pedido = lerPedidoConversas(request.data);
  } catch (erro) {
    throw recusar("invalid-argument", (erro && erro.motivo) || "pedido");
  }

  const escreve = pedido.acao === "enviar" || pedido.acao === "retomar";
  if (escreve) {
    try {
      await aplicarRateLimitComFingerprint(adminEmail, "conversas_whatsapp_escrita", 30, 5 * 60 * 1000);
    } catch (erro) {
      if (erro instanceof HttpsError && erro.code === "resource-exhausted") throw recusar("resource-exhausted", "muitas");
      throw erro;
    }
  } else if (!tetoLeituraConversas(adminEmail)) {
    throw recusar("resource-exhausted", "muitas");
  }

  let resposta;
  try {
    resposta = await servicoConversasWhatsapp.atender({
      webhookUrl: whatsappCinConversasUrl.value(),
      token: whatsappCinToken.value()
    }, pedido);
  } catch (erro) {
    if (!erro || !erro.motivo) throw erro;
    // Sem telefone e sem texto: o modulo ja corta o que vem do fluxo.
    console.warn("conversas-whatsapp:", JSON.stringify({
      acao: pedido.acao,
      motivo: erro.motivo,
      erro: String(erro.message || "").slice(0, 200)
    }));
    throw recusar(erro.codigo || "unavailable", erro.motivo);
  }

  // O horario ligado ao celular da conversa, achado como o robo acha. Se a
  // consulta falhar, a conversa abre do mesmo jeito, sem o quadro.
  if (pedido.acao === "mensagens" && pedido.comAgenda) {
    resposta.agenda = null;
    if (resposta.telefone) {
      try {
        const consultaRobo = criarServicoRoboAgendamento({
          db,
          hashTokenEsperado: "",
          cpfDocId,
          agendamentoEstaAtivo,
          horarioFuturo: horarioAgendamentoFuturo,
          hojeISO: hojeSaoPauloISO,
          dataNovasVagas: lerDataNovasVagas
        });
        resposta.agenda = agendaDaConversa(await consultaRobo.consultar({ telefone: resposta.telefone }));
      } catch (erro) {
        console.warn("conversas-whatsapp: agenda", String((erro && erro.message) || erro).slice(0, 120));
      }
    }
  }

  // Quem respondeu ou devolveu ao robo fica no registro; o texto, nao. A
  // mensagem ja saiu: falha ao registrar nao pode virar erro para quem enviou.
  if (escreve) {
    try {
      await db.collection("logs_admin").add({
        acao: pedido.acao === "enviar" ? "whatsapp_conversa_resposta" : "whatsapp_conversa_devolvida",
        detalhes: {
          conversa: conversaNoRegistro(pedido.chatId),
          ...(pedido.acao === "enviar" ? { tamanho: pedido.texto.length } : {})
        },
        adminEmail,
        criadoEm: FieldValue.serverTimestamp(),
        criado: new Date().toISOString()
      });
    } catch (erro) {
      console.error("conversas-whatsapp: registro", String((erro && erro.message) || erro).slice(0, 120));
    }
  }

  return resposta;
});

exports.listarLogsAdmin = onCall(callableOptions, async (request) => {
  await assertAdmin(request);
  const limite = Math.min(Math.max(Number(request.data && request.data.limite) || 80, 10), 200);
  const snap = await db.collection("logs_admin").orderBy("criadoEm", "desc").limit(limite).get();
  return {
    logs: snap.docs.map((doc) => {
      const dados = doc.data();
      return {
        id: doc.id,
        acao: dados.acao || "",
        adminEmail: dados.adminEmail || "",
        agendamentoId: dados.agendamentoId || "",
        protocolo: dados.protocolo || "",
        detalhes: dados.detalhes || {},
        criado: dados.criado || (dados.criadoEm && dados.criadoEm.toDate ? dados.criadoEm.toDate().toISOString() : "")
      };
    })
  };
});

exports.gerarBackupAdmin = onCall(callableOptions, async (request) => {
  const adminEmail = await assertAdmin(request);
  const [agendaDoc, agendamentosSnap, logsSnap] = await Promise.all([
    db.collection("configuracoes").doc("agenda").get(),
    db.collection("dados_cidadaos").orderBy("dataISO").orderBy("hora").get(),
    db.collection("logs_admin").orderBy("criadoEm", "desc").limit(300).get()
  ]);

  const criado = new Date().toISOString();
  const backup = {
    geradoEm: criado,
    geradoPor: adminEmail,
    agenda: agendaDoc.exists ? agendaDoc.data() : {},
    agendamentos: agendamentosSnap.docs.map((doc) => ({ id: doc.id, ...doc.data() })),
    logsRecentes: logsSnap.docs.map((doc) => {
      const dados = doc.data();
      return {
        id: doc.id,
        ...dados,
        criadoEm: dados.criadoEm && dados.criadoEm.toDate ? dados.criadoEm.toDate().toISOString() : dados.criadoEm || ""
      };
    })
  };

  await db.collection("logs_admin").add({
    acao: "gerar_backup",
    detalhes: { quantidadeAgendamentos: backup.agendamentos.length },
    adminEmail,
    criadoEm: FieldValue.serverTimestamp(),
    criado
  });

  return { backup };
});

exports.anonimizarDadosAntigosLGPD = onSchedule({
  schedule: "0 3 1 * *",
  timeZone: "America/Sao_Paulo",
  maxInstances: 1
}, async () => anonimizarDadosAntigosLGPD());

// Prepara a semana alguns minutos antes do horario de abertura. A funcao roda duas
// vezes de forma intencional e idempotente (07:50, 07:55 e 07:59). A ultima
// execucao tambem aquece a leitura publica imediatamente antes da abertura.
exports.prepararAgendaSemanalAutomatica = onSchedule({
  schedule: "50,55,59 7 * * 1",
  timeZone: "America/Sao_Paulo",
  retryCount: 3,
  minBackoffSeconds: 60,
  maxBackoffSeconds: 300,
  maxRetrySeconds: 900,
  maxInstances: 1,
  timeoutSeconds: 120
}, async () => {
  const agendaRef = AGENDA_REF();
  const hoje = hojeSaoPauloISO();
  const segunda = segundaDaSemanaISO(hoje);
  const agora = agoraSaoPauloInput();
  let resultado = null;

  await db.runTransaction(async (t) => {
    const agendaDoc = await t.get(agendaRef);
    const cfg = agendaDoc.exists ? agendaDoc.data() : {};
    const automacao = normalizarAutomacaoSemanal(cfg.automacaoSemanal);
    const plano = planoSemana(automacao, segunda);
    const proxima = automacao.ativa ? proximaSemanaComAtendimento(automacao, segunda) : null;
    const dias = new Set(Array.isArray(cfg.dias) ? cfg.dias.filter(dataISOValida) : []);
    const publicacaoDatas = normalizarPublicacaoDatas(cfg.publicacaoDatas);
    const geradas = new Set(Array.isArray(cfg.datasGeradasAutomaticamente)
      ? cfg.datasGeradasAutomaticamente.filter(dataISOValida)
      : []);
    const fimSemana = somarDiasISO(segunda, 6);
    const removidasPorExcecao = [];
    const adicionadas = [];

    // Excecoes manuais prevalecem, mas uma data ja publicada nunca e removida
    // automaticamente, pois ela pode conter agendamentos de cidadaos.
    for (const dataISO of [...geradas]) {
      const pertenceSemana = dataISO >= segunda && dataISO <= fimSemana;
      const deixouDeFazerParteDoPlano = pertenceSemana && !plano.datas.includes(dataISO);
      const aindaNaoPublicada = publicacaoDatas[dataISO] && publicacaoDatas[dataISO] > agora;
      if (deixouDeFazerParteDoPlano && aindaNaoPublicada) {
        dias.delete(dataISO);
        delete publicacaoDatas[dataISO];
        geradas.delete(dataISO);
        removidasPorExcecao.push(dataISO);
      }
    }

    for (const dataISO of plano.datas) {
      if (dias.has(dataISO)) continue; // Cadastro manual sempre prevalece.
      dias.add(dataISO);
      publicacaoDatas[dataISO] = plano.publicarEm;
      geradas.add(dataISO);
      adicionadas.push(dataISO);
    }

    // set com merge FUNDE mapas: sem o marcador explicito a data excluida por
    // excecao continuaria com horario de publicacao e voltaria a aparecer.
    for (const dataISO of removidasPorExcecao) {
      publicacaoDatas[dataISO] = FieldValue.delete();
    }

    const atualizacao = {
      automacaoSemanal: automacao,
      dias: [...dias].sort(),
      publicacaoDatas,
      datasGeradasAutomaticamente: [...geradas].sort(),
      ultimaExecucaoAutomacaoSemanal: {
        executadaEm: new Date().toISOString(),
        segunda,
        semanaPausada: plano.semanaPausada,
        adicionadas,
        removidasPorExcecao
      },
      atualizado: new Date().toISOString()
    };

    if (proxima) {
      atualizacao.avisoNovasVagasProgramado = {
        dataNovasVagas: dataBr(proxima.segunda),
        publicarEm: plano.publicarEm
      };
    }

    // O aviso programado acima so passa a valer as 08:00. Entre esta execucao e
    // a virada, avisoNovasVagasAtivo cai no campo de topo -- que ninguem
    // atualizava e por isso guardava a abertura da semana anterior. Resultado
    // observado das 07:50 as 07:59: alvo do contador no passado, contador
    // sumido da tela e tentarAtualizarAbertura() disparando dez minutos cedo,
    // nos minutos de maior audiencia da semana. Escrever a abertura vigente
    // fecha a janela.
    const aberturaVigente = aberturaVigenteDaSemana(automacao, segunda);
    if (aberturaVigente) atualizacao.dataNovasVagas = dataBr(aberturaVigente);

    t.set(agendaRef, atualizacao, { merge: true });
    resultado = {
      ativa: automacao.ativa,
      segunda,
      semanaPausada: plano.semanaPausada,
      adicionadas,
      removidasPorExcecao,
      proximaAbertura: proxima ? proxima.segunda : ""
    };
  });

  // A chamada direta usa uma URL exclusiva, portanto nao coloca a agenda ainda
  // fechada no cache publico. Ela apenas inicia o container de leitura; se o
  // Cloud Run mantiver a instancia ociosa ate 08:00, o primeiro miss do CDN nao
  // paga o cold start. Falha aqui nao impede a abertura da agenda.
  try {
    const projectId = process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT || "agendamento-cin-itanhandu";
    // A regiao vem de REGIAO_PICO, nao de literal: carregarAgendaPublicaHttp
    // mudou para southamerica-east1 em 24/08/2026 e esta URL ficou apontando
    // para us-central1, que responde 404. O aquecimento das 07:50/07:55/07:59
    // nao aquecia nada, e como a falha so gravava leituraPreaquecida=false a
    // funcao terminava normal -- saudavel no Scheduler, inutil na pratica.
    const url = `https://${REGIAO_PICO}-${projectId}.cloudfunctions.net/carregarAgendaPublicaHttp?preaquecer=${encodeURIComponent(agora)}`;
    const resposta = await fetch(url, {
      headers: { "User-Agent": "agenda-automacao-preaquecimento" },
      signal: AbortSignal.timeout(10000)
    });
    resultado.leituraPreaquecida = resposta.ok;
  } catch (err) {
    resultado.leituraPreaquecida = false;
    resultado.erroPreaquecimentoLeitura = String(err && err.message || err).slice(0, 180);
  }

  await db.collection("logs_admin").add({
    acao: "agenda_automacao_semanal",
    detalhes: resultado,
    adminEmail: "sistema",
    criadoEm: FieldValue.serverTimestamp(),
    criado: new Date().toISOString()
  });

  return resultado;
});

async function limparDatasPassadasAgenda() {
  try {
    const agendaRef = db.collection("configuracoes").doc("agenda");
    const agendaDoc = await agendaRef.get();
    if (!agendaDoc.exists) return;

    const cfg = agendaDoc.data();
    const hoje = hojeSaoPauloISO();

    const diasOriginais = Array.isArray(cfg.dias) ? cfg.dias : [];
    const diasFuturos = diasOriginais.filter(d => typeof d === "string" && d >= hoje);
    const datasRemovidas = diasOriginais.length - diasFuturos.length;
    const datasAutomaticasFuturas = (Array.isArray(cfg.datasGeradasAutomaticamente) ? cfg.datasGeradasAutomaticamente : [])
      .filter(d => typeof d === "string" && d >= hoje);

    // set com merge FUNDE mapas: sem o marcador explicito de exclusao as datas
    // antigas sobreviveriam e publicacaoDatas cresceria indefinidamente.
    const publicacaoDatasLimpo = {};
    const pubDatas = cfg.publicacaoDatas || {};
    let publicacoesRemovidas = 0;
    Object.keys(pubDatas).forEach(data => {
      if (data >= hoje) {
        publicacaoDatasLimpo[data] = pubDatas[data];
      } else {
        publicacaoDatasLimpo[data] = FieldValue.delete();
        publicacoesRemovidas += 1;
      }
    });

    await agendaRef.set({
      dias: diasFuturos,
      publicacaoDatas: publicacaoDatasLimpo,
      datasGeradasAutomaticamente: datasAutomaticasFuturas
    }, { merge: true });

    await db.collection("logs_admin").add({
      acao: "limpeza_agenda_automatica",
      detalhes: { datasRemovidas, publicacoesRemovidas, totalRestantes: diasFuturos.length },
      adminEmail: "sistema",
      criadoEm: FieldValue.serverTimestamp(),
      criado: new Date().toISOString()
    });
  } catch (err) {
    await db.collection("logs_admin").add({
      acao: "erro_limpeza_agenda",
      detalhes: { mensagem: err.message },
      adminEmail: "sistema",
      criadoEm: FieldValue.serverTimestamp(),
      criado: new Date().toISOString()
    }).catch(() => {});
  }
}

// Remove documentos ja expirados das colecoes auxiliares.
// Esses docs tem campo expiraEm e nao eram apagados por nenhuma rotina, crescendo indefinidamente.
const LIMPEZA_AUXILIARES_PAGINA = 300;
const LIMPEZA_AUXILIARES_MAX = 5000;

async function limparColecaoExpirada(colecao, agoraTimestamp) {
  let total = 0;
  while (total < LIMPEZA_AUXILIARES_MAX) {
    const snap = await db.collection(colecao)
      .where("expiraEm", "<=", agoraTimestamp)
      .limit(LIMPEZA_AUXILIARES_PAGINA)
      .get();
    if (snap.empty) break;
    const batch = db.batch();
    snap.docs.forEach((doc) => batch.delete(doc.ref));
    await batch.commit();
    total += snap.size;
    if (snap.size < LIMPEZA_AUXILIARES_PAGINA) break;
  }
  return total;
}

async function limparAuxiliaresExpirados() {
  const agora = Timestamp.now();
  let rateLimits = 0;
  let cancelamentos = 0;
  let operacoesAgendamento = 0;
  let limitesOrigem = 0;
  let telefonesAgendados = 0;
  try {
    rateLimits = await limparColecaoExpirada("rate_limits", agora);
    cancelamentos = await limparColecaoExpirada("cancelamentos_pendentes", agora);
    operacoesAgendamento = await limparColecaoExpirada("operacoes_agendamento", agora);
    limitesOrigem = await limparColecaoExpirada("limites_origem", agora);
    telefonesAgendados = await limparColecaoExpirada("telefones_agendados", agora);
    await db.collection("logs_admin").add({
      acao: "limpeza_auxiliares_expirados",
      detalhes: { rateLimits, cancelamentos, operacoesAgendamento, limitesOrigem, telefonesAgendados },
      adminEmail: "sistema",
      criadoEm: FieldValue.serverTimestamp(),
      criado: new Date().toISOString()
    });
  } catch (err) {
    await db.collection("logs_admin").add({
      acao: "erro_limpeza_auxiliares",
      detalhes: { mensagem: err.message, rateLimits, cancelamentos, operacoesAgendamento, limitesOrigem, telefonesAgendados },
      adminEmail: "sistema",
      criadoEm: FieldValue.serverTimestamp(),
      criado: new Date().toISOString()
    }).catch(() => {});
  }
}

// bloqueios_agendamento nao tinha limpeza: bloqueio vencido ou liberado ficava
// para sempre, com CPF no id e, nos gravados pelo painel, nome e telefone.
// Vencido ou liberado sai; o que ainda vale perde nome e telefone, que a
// verificacao do bloqueio nunca usou. A colecao e pequena (uma entrada por
// falta), entao a leitura integral diaria custa pouco.
const BLOQUEIOS_PAGINA = 300;
const BLOQUEIOS_MAX_LEITURAS = 5000;
const CAMPOS_PESSOAIS_BLOQUEIO = ["nome", "telefone"];

async function limparBloqueiosVencidos() {
  let lidos = 0;
  let removidos = 0;
  let saneados = 0;
  let ultimo = null;
  try {
    while (lidos < BLOQUEIOS_MAX_LEITURAS) {
      let query = db.collection("bloqueios_agendamento").orderBy(FieldPath.documentId()).limit(BLOQUEIOS_PAGINA);
      if (ultimo) query = query.startAfter(ultimo);
      const snap = await query.get();
      if (snap.empty) break;
      lidos += snap.size;
      ultimo = snap.docs[snap.docs.length - 1];
      const batch = db.batch();
      let operacoes = 0;
      for (const doc of snap.docs) {
        const dados = doc.data();
        if (!bloqueioAtivoDeDoc(dados)) {
          batch.delete(doc.ref);
          removidos += 1;
          operacoes += 1;
          continue;
        }
        const presentes = CAMPOS_PESSOAIS_BLOQUEIO.filter((campo) => dados[campo] !== undefined);
        if (presentes.length) {
          batch.update(doc.ref, Object.fromEntries(presentes.map((campo) => [campo, FieldValue.delete()])));
          saneados += 1;
          operacoes += 1;
        }
      }
      if (operacoes) await batch.commit();
      if (snap.size < BLOQUEIOS_PAGINA) break;
    }
    await db.collection("logs_admin").add({
      acao: "limpeza_bloqueios_vencidos",
      detalhes: { lidos, removidos, saneados },
      adminEmail: "sistema",
      criadoEm: FieldValue.serverTimestamp(),
      criado: new Date().toISOString()
    });
  } catch (err) {
    await db.collection("logs_admin").add({
      acao: "erro_limpeza_bloqueios",
      detalhes: { mensagem: err.message, lidos, removidos, saneados },
      adminEmail: "sistema",
      criadoEm: FieldValue.serverTimestamp(),
      criado: new Date().toISOString()
    }).catch(() => {});
  }
  return { lidos, removidos, saneados };
}

// Um unico job diario substitui os tres agendamentos de limpeza. Junto da
// automacao semanal e da anonimizacao mensal, o projeto passa a ter tres jobs
// do Cloud Scheduler, dentro da franquia gratuita quando a conta nao possui
// outros jobs agendados.
exports.executarManutencaoDiaria = onSchedule({
  schedule: "0 2 * * *",
  timeZone: "America/Sao_Paulo",
  retryCount: 2,
  minBackoffSeconds: 60,
  maxBackoffSeconds: 300,
  maxInstances: 1,
  timeoutSeconds: 540
}, async () => {
  await limparDatasPassadasAgenda();
  await limparAuxiliaresExpirados();
  await limparBloqueiosVencidos();
  await limparFilaWhatsappAntiga();
});

// Fila dos avisos do WhatsApp (whatsapp-cin.js): registros com atendimento de
// mais de LGPD_RETENCAO_MESES saem, como o proprio agendamento. Falha aqui so
// vai para o log, sem derrubar a manutencao.
async function limparFilaWhatsappAntiga() {
  const corte = subtrairMesesISO(hojeSaoPauloISO(), LGPD_RETENCAO_MESES);
  let apagados = 0;
  try {
    apagados = await limparEnviosAntigos(db, corte);
    if (apagados > 0) {
      await db.collection("logs_admin").add({
        acao: "limpeza_fila_whatsapp",
        detalhes: { apagados, corte },
        adminEmail: "sistema",
        criadoEm: FieldValue.serverTimestamp(),
        criado: new Date().toISOString()
      });
    }
  } catch (err) {
    await db.collection("logs_admin").add({
      acao: "erro_limpeza_fila_whatsapp",
      detalhes: { mensagem: err.message, apagados, corte },
      adminEmail: "sistema",
      criadoEm: FieldValue.serverTimestamp(),
      criado: new Date().toISOString()
    }).catch(() => {});
  }
}
