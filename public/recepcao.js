const APP_CHECK_RECAPTCHA_SITE_KEY = "6LdoYfcsAAAAALyCdBKewXtFLB1e9biRnXTWqNv0";
var firebaseConfig = { apiKey: "AIzaSyBqmzQw8CtTD6O2C3fiXcm7_GBmkgite_c", authDomain: "agendamento-cin-itanhandu.firebaseapp.com", databaseURL: "https://agendamento-cin-itanhandu-default-rtdb.firebaseio.com", projectId: "agendamento-cin-itanhandu", storageBucket: "agendamento-cin-itanhandu.firebasestorage.app", messagingSenderId: "144820039253", appId: "1:144820039253:web:af179156ce8da4b73a6edc", measurementId: "G-KWKF7NCJHK" };
// Modo emulador, so para desenvolvimento: em localhost com ?emulador na URL o
// painel fala com os emuladores locais (Auth, Firestore, Functions) num
// projeto demo-, com dados ficticios (scripts/painel-local.js).
// Fora de localhost nada disso existe.
const MODO_EMULADOR = ["localhost", "127.0.0.1"].includes(location.hostname)
    && new URLSearchParams(location.search).has("emulador");
if (MODO_EMULADOR) firebaseConfig = { ...firebaseConfig, projectId: "demo-agendamento-cin" };
if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
// O reCAPTCHA nao aceita localhost; os emuladores nao exigem App Check.
if (firebase.appCheck && !MODO_EMULADOR) firebase.appCheck().activate(APP_CHECK_RECAPTCHA_SITE_KEY, true);
const db = firebase.firestore(); const auth = firebase.auth(); const functions = firebase.functions();
if (MODO_EMULADOR) {
    auth.useEmulator("http://127.0.0.1:9099", { disableWarnings: true });
    db.useEmulator("127.0.0.1", 8080);
    functions.useEmulator("127.0.0.1", 5001);
}
// Mantem o login salvo entre fechamentos do navegador.
auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL).catch(e => console.warn("Persistencia de login indisponivel", e));
const HORARIOS_LEGADOS = ["14:20","14:40","15:00","15:20","15:40","16:00","16:20","16:40"];
const HORARIOS_NOVOS = ["14:30","14:45","15:00","15:15","15:30","15:45","16:00","16:15","16:30","16:45"];
const HORARIOS_SEIS = ["14:30","14:55","15:20","15:45","16:10","16:35"];
// Grade em vigor para datas novas: base do editor semanal e do campo legado `horarios`.
const HORARIOS_PADRAO = HORARIOS_SEIS;
const DATA_CORTE_GRADE_NOVA = "2026-08-18";
const DATA_CORTE_GRADE_SEIS = "2026-09-21";
const DIAS_SEMANA = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const RESPONSAVEL_POSTO_PADRAO = "Guilherme Ribeiro Pinto";
const URL_DAE_SEGUNDA_VIA = "https://daeonline1.fazenda.mg.gov.br/daeonline/executeEmissaoDocumentoArrecadacaoCarteiraIdentidade.action";

function avisoTaxaTexto() {
    return [
        "Sobre a taxa:",
        "- A 1ª via do novo RG (CIN) é gratuita, mesmo que você já tenha o RG antigo.",
        "- Só paga quem já tem o novo RG (CIN) e precisa de 2ª via (perda, roubo ou dano).",
        "- Como saber: no novo RG, o número principal é o seu CPF.",
        `- Guia da 2ª via: ${URL_DAE_SEGUNDA_VIA}`,
        "- Na dúvida, não pague antes: a recepção confere no atendimento."
    ].join("\n");
}

function avisoTaxaHTML() {
    return `
        <p><strong>Vai tirar o novo RG (CIN) pela primeira vez? É de graça</strong> — mesmo que você já tenha o RG antigo.</p>
        <p>Só paga quem <strong>já tem o novo RG</strong> e precisa de <strong>2ª via</strong> (perda, roubo ou dano).</p>
        <p><strong>Como saber qual é o seu:</strong> no novo RG o número principal é o seu <strong>CPF</strong>. Se o seu documento tem um número de RG diferente do CPF, ele é o antigo — e a sua CIN será 1ª via, gratuita.</p>
        <p>Guia de pagamento da 2ª via: <a href="${URL_DAE_SEGUNDA_VIA}" target="_blank" rel="noopener noreferrer">emitir guia (DAE)</a>.</p>
        <p><strong>Na dúvida, não pague antes.</strong> Traga o documento que a recepção confere na hora.</p>
    `;
}

const TEMPLATE_LEMBRETE_PADRAO = `Olá, {nome}!

Passando para lembrar que seu atendimento para emissão do RG/CIN está agendado para *{data} às {hora}* na *Câmara Municipal de Itanhandu*.

Não se esqueça de levar os documentos necessários:

1. A certidão pode ser ORIGINAL, DIGITAL emitida pelo cartório ou CÓPIA AUTENTICADA, sem rasgos, rasuras ou alterações.
2. Certidão de nascimento (se solteiro), certidão de casamento (se casado). Se viúvo ou divorciado, a certidão de casamento deve estar averbada.
3. Número do CPF. Basta informá-lo; não é necessário apresentar cartão ou comprovante de inscrição.
4. Comprovante de residência.
5. Se for menor de 3 anos, além dos documentos acima, levar 1 foto 3x4 recente.

Menores de 16 anos devem estar acompanhados do responsável legal com documento (RG ou CNH). Quando o acompanhante não for o pai nem a mãe, é necessário também apresentar a documentação que comprove a representação ou a guarda.

${avisoTaxaTexto()}

Protocolo: {protocolo}.

Até logo!`;
const STATUS_LABELS = {
    agendado: "Agendado",
    compareceu: "Compareceu",
    vai_voltar: "Vai voltar depois",
    nao_compareceu: "Não compareceu",
    cancelado: "Cancelado",
    remarcado: "Remarcado"
};
const STATUS_ORDEM = ["agendado", "compareceu", "vai_voltar", "nao_compareceu", "cancelado", "remarcado"];
let agendaDias = [];
let agendaHorarios = HORARIOS_PADRAO;
let agendaHorariosPorDiaSemana = {};
// Grades com vigencia por data (configuracoes/agenda.gradesAtendimento).
let agendaGradesAtendimento = [];
let agendaPublicacaoDatas = {};
let agendaAutomacaoSemanal = { ativa: true, horaAbertura: "08:00", diasSemana: [2, 3, 4, 5], semanasPausadas: [], datasBloqueadas: [], periodosBloqueados: [] };
let agendaDatasAutomaticas = [];
// Aviso de novas vagas como esta no banco. Salvar a automacao precisa
// conhece-lo para nao deixar o site anunciando uma semana que foi pulada.
let agendaDataNovasVagas = "";
let agendaAvisoNovasVagasProgramado = null;
// Aviso em pop-up do site. Espelha functions/aviso-popup.js.
const LIMITE_TITULO_AVISO_POPUP = 80;
const LIMITE_MENSAGEM_AVISO_POPUP = 600;
const TIPOS_AVISO_POPUP = ["informacao", "atencao", "urgente"];
const TIPO_AVISO_POPUP_PADRAO = "informacao";
const REPETICOES_AVISO_POPUP = ["uma-vez", "sempre"];
const REPETICAO_AVISO_POPUP_PADRAO = "uma-vez";
const FORMATO_INSTANTE_POPUP = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/;
const FORMATO_ID_POPUP = /^[a-z0-9]{1,24}$/;
// Ultimo aviso lido do banco, com o campo `ativo`. O formulario edita uma
// copia; so o que foi gravado entra aqui.
let agendaAvisoPopup = null;
let responsavelPosto = RESPONSAVEL_POSTO_PADRAO;
let templateLembrete = TEMPLATE_LEMBRETE_PADRAO;
let agendamentosCache = [];
// Origem atual do cache para o auto-refresh nao sobrescrever resultados de busca/bloqueados.
// Valores: "lista" (periodo carregado), "historico" (busca por CPF/protocolo), "bloqueados".
let origemAgendamentosCache = "lista";
let filtroRapidoAtual = "";
let vistaPainelAtual = "hoje";
let mostrarDatasPassadas = false;
let agendaGestaoCarregada = false;
let listaAgendamentosCarregada = false;
let totalAtendimentosRealizados = null;
let totalAtendimentosCarregado = false;
let totalAtendimentosIndisponivel = false;
let estatisticasHistoricas = { cin: [], faltas: [] };
const INATIVIDADE_AVISO_MS = 7 * 60 * 60 * 1000 + 55 * 60 * 1000; // 7h55min
const INATIVIDADE_LOGOUT_MS = 8 * 60 * 60 * 1000; // 8h (jornada completa)
const ATUALIZACAO_AUTOMATICA_MS = 2 * 60 * 1000;
let timerAviso = null, timerLogout = null, timerSessaoContagem = null, timerAtualizacaoAutomatica = null;
let ultimaAtualizacaoLista = null;
let carregamentoListaEmAndamento = false;
let atualizacaoDiasEmAndamento = false;
let geracaoConsultaAgendamentos = 0;
let logsRecentes = [];
const ACOES_MUTACAO_AGENDA = new Set([
    "adicionarDataAgenda", "salvarLoteFlexivel", "salvarAvisoNovasVagas",
    "salvarAvisoPopup", "desativarAvisoPopup", "salvarAutomacaoSemanal",
    "salvarGradeAtendimento", "excluirGradeAtendimento", "salvarPreferenciasOperacionais",
    "adicionarSemanaPausada", "removerSemanaPausada",
    "adicionarDataBloqueada", "removerDataBloqueada",
    "adicionarPeriodoBloqueado", "removerPeriodoBloqueado",
    "personalizarDiaGrade", "voltarDiaGradePadrao", "gerarHorariosGrade",
    "adicionarHorarioGrade", "removerHorarioGrade", "removerDataAgenda"
]);
try {
    mostrarDatasPassadas = localStorage.getItem("cin_mostrar_datas_passadas") === "true";
} catch (e) {}

function erroDeAutorizacao(erro) {
    const codigo = String(erro && erro.code || "").toLowerCase();
    return codigo.includes("permission-denied") || codigo.includes("unauthenticated");
}

function mostrarErroLogin(mensagem) {
    const erroEl = document.getElementById("login-erro");
    if (!erroEl) return;
    erroEl.textContent = mensagem;
    erroEl.style.display = "block";
}

async function validarAdministradorAtivo(user) {
    const email = String(user && user.email || "").trim().toLowerCase();
    if (!email) {
        const erro = new Error("Conta sem e-mail administrativo.");
        erro.code = "unauthenticated";
        throw erro;
    }
    // As regras do Firestore e as callables exigem e-mail verificado. Conferir
    // aqui antes evita a leitura de admins, que seria recusada, e permite
    // oferecer a confirmacao em vez de um "acesso revogado" enganoso.
    if (user.emailVerified !== true) {
        const erro = new Error("E-mail da conta ainda nao confirmado.");
        erro.code = "email-nao-verificado";
        throw erro;
    }
    const doc = await db.collection("admins").doc(email).get({ source: "server" });
    if (!doc.exists || doc.data().ativo !== true) {
        const erro = new Error("Administrador inativo.");
        erro.code = "permission-denied";
        throw erro;
    }
    return doc.data();
}

async function encerrarSessaoPorAcessoRevogado(erro) {
    if (!erroDeAutorizacao(erro)) return false;
    clearInterval(timerAtualizacaoAutomatica);
    try { await auth.signOut(); } catch (e) { console.warn("Falha ao encerrar sessao revogada", e); }
    mostrarErroLogin("Seu acesso administrativo foi revogado ou está inativo. Entre em contato com o responsável pelo sistema.");
    return true;
}

function definirMutacoesAgendaHabilitadas(habilitadas) {
    document.querySelectorAll("#vista-config input, #vista-config select, #vista-config textarea").forEach(campo => {
        campo.disabled = !habilitadas;
    });
    document.querySelectorAll("[data-acao]").forEach(controle => {
        if (ACOES_MUTACAO_AGENDA.has(controle.dataset.acao)) controle.disabled = !habilitadas;
    });
}

function exigirAgendaGestaoCarregada() {
    if (agendaGestaoCarregada) return true;
    avisoPainel("A configuração ainda não foi carregada. Tente novamente antes de fazer alterações.");
    return false;
}

function resetarTimerInatividade() {
    clearTimeout(timerAviso);
    clearTimeout(timerLogout);
    removerAvisoSessao();
    timerAviso = setTimeout(mostrarAvisoSessao, INATIVIDADE_AVISO_MS);
    timerLogout = setTimeout(fazerLogout, INATIVIDADE_LOGOUT_MS);
}

function removerAvisoSessao() {
    clearInterval(timerSessaoContagem);
    timerSessaoContagem = null;
    const toast = document.getElementById("toast-sessao");
    if (toast) toast.remove();
}

function mostrarAvisoSessao() {
    if (document.getElementById("toast-sessao")) return;
    const toast = document.createElement("div");
    toast.id = "toast-sessao";
    toast.className = "toast-painel toast-sessao";
    const expiraEm = Date.now() + (INATIVIDADE_LOGOUT_MS - INATIVIDADE_AVISO_MS);
    const atualizar = () => {
        const segundos = Math.max(0, Math.ceil((expiraEm - Date.now()) / 1000));
        toast.innerHTML = `<i class="fa-solid fa-clock"></i><span>Sessão expira em <strong>${segundos}s</strong> por inatividade.</span><button type="button" data-acao="resetarTimerInatividade">Continuar</button>`;
    };
    document.getElementById("toast-container").appendChild(toast);
    atualizar();
    timerSessaoContagem = setInterval(atualizar, 1000);
}

["mousemove","keydown","click","touchstart","scroll"].forEach(event =>
    document.addEventListener(event, () => {
        resetarTimerInatividade();
    }, { passive: true })
);

function atualizarBotaoTema() {
    const btn = document.getElementById("btn-tema");
    if (!btn) return;
    const escuro = document.body.classList.contains("modo-escuro");
    btn.innerHTML = escuro
        ? '<i class="fa-solid fa-sun" aria-hidden="true"></i> Tema claro'
        : '<i class="fa-solid fa-moon" aria-hidden="true"></i> Tema escuro';
}

// Sem escolha salva, segue o tema do sistema operacional. A reformulacao de
// 16/10/2026 trocou o padrao fixo (escuro) pelo claro da paleta nova; quem
// escolheu o escuro no botao continua com ele.
function aplicarTemaPreferido() {
    let tema = "";
    try {
        tema = localStorage.getItem("gestaov6-tema") || "";
    } catch (e) {}
    if (!tema) {
        const sistemaEscuro = !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
        tema = sistemaEscuro ? "escuro" : "claro";
    }
    document.body.classList.toggle("modo-escuro", tema === "escuro");
    atualizarBotaoTema();
}

function alternarTema() {
    const escuro = !document.body.classList.contains("modo-escuro");
    document.body.classList.toggle("modo-escuro", escuro);
    try {
        localStorage.setItem("gestaov6-tema", escuro ? "escuro" : "claro");
    } catch (e) {}
    atualizarBotaoTema();
}

aplicarTemaPreferido();

function textoSeguro(valor) {
    return String(valor || "").replace(/[&<>"']/g, c => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    }[c]));
}

function csvCampo(valor) {
    let texto = String(valor || "");
    if (/^[=+\-@\t\r]/.test(texto)) texto = "'" + texto;
    return `"${texto.replace(/"/g, '""')}"`;
}

function hojeISO() {
    const partes = new Intl.DateTimeFormat("en", {
        timeZone: "America/Sao_Paulo",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).formatToParts(new Date());
    const valores = Object.fromEntries(partes.map(parte => [parte.type, parte.value]));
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
    const valores = Object.fromEntries(partes.map(parte => [parte.type, parte.value]));
    return `${valores.year}-${valores.month}-${valores.day}T${valores.hour}:${valores.minute}`;
}

function dataBrISO(dataISO) {
    const p = String(dataISO || "").split("-");
    return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : dataISO;
}

function dataHoraBr(valor) {
    const texto = String(valor || "");
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(texto)) return "";
    return `${dataBrISO(texto.slice(0, 10))} às ${texto.slice(11, 16)}`;
}

function normalizarPublicacaoDatas(valor) {
    if (!valor || typeof valor !== "object" || Array.isArray(valor)) return {};
    const limpo = {};
    Object.keys(valor).forEach(data => {
        if (/^\d{4}-\d{2}-\d{2}$/.test(data) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(valor[data] || ""))) {
            limpo[data] = String(valor[data]);
        }
    });
    return limpo;
}

function estaProgramada(dataISO) {
    const publicarEm = agendaPublicacaoDatas[dataISO];
    return publicarEm && publicarEm > agoraSaoPauloInput();
}

function alternarProgramacaoData() {
    const programar = document.getElementById("cfg-disponibilidade-data").value === "programar";
    document.getElementById("box-cfg-publicar-em-data").style.display = programar ? "block" : "none";
}

function alternarProgramacaoAviso() {
    const programar = document.getElementById("cfg-disponibilidade-aviso").value === "programar";
    document.getElementById("box-cfg-publicar-em-aviso").style.display = programar ? "block" : "none";
}

// --- Pop-up de aviso no site -------------------------------------
// limparTextoAvisoPopup, normalizarAvisoPopup e avisoPopupVisivel sao
// copias fieis de functions/aviso-popup.js: o painel precisa prever
// exatamente o que o backend vai publicar, senao a recepcao salva um
// aviso que o site descarta em silencio.
function limparTextoAvisoPopup(valor, limite) {
    return String(valor === null || valor === undefined ? "" : valor)
        .replace(/\r\n?/g, "\n")
        .replace(/\p{Cc}/gu, (caractere) => (caractere === "\n" ? caractere : ""))
        .replace(/\n{3,}/g, "\n\n")
        .trim()
        .slice(0, limite);
}

function instantePopupValido(valor) {
    return FORMATO_INSTANTE_POPUP.test(String(valor || ""));
}

function normalizarAvisoPopup(valor) {
    if (!valor || typeof valor !== "object" || Array.isArray(valor)) return null;
    if (valor.ativo !== true) return null;
    const mensagem = limparTextoAvisoPopup(valor.mensagem, LIMITE_MENSAGEM_AVISO_POPUP);
    if (!mensagem) return null;
    const inicioEm = instantePopupValido(valor.inicioEm) ? String(valor.inicioEm) : null;
    const fimEm = instantePopupValido(valor.fimEm) ? String(valor.fimEm) : null;
    if (!inicioEm || !fimEm) return null;
    if (fimEm <= inicioEm) return null;
    const tipo = TIPOS_AVISO_POPUP.includes(String(valor.tipo))
        ? String(valor.tipo)
        : TIPO_AVISO_POPUP_PADRAO;
    const repetir = REPETICOES_AVISO_POPUP.includes(String(valor.repetir))
        ? String(valor.repetir)
        : REPETICAO_AVISO_POPUP_PADRAO;
    const id = FORMATO_ID_POPUP.test(String(valor.id || ""))
        ? String(valor.id)
        : `w${inicioEm.replace(/\D/g, "")}`;
    return {
        id,
        titulo: limparTextoAvisoPopup(valor.titulo, LIMITE_TITULO_AVISO_POPUP),
        mensagem,
        tipo,
        inicioEm,
        fimEm,
        repetir
    };
}

function avisoPopupVisivel(aviso, agora) {
    if (!aviso || !instantePopupValido(agora)) return false;
    if (!instantePopupValido(aviso.inicioEm) || !instantePopupValido(aviso.fimEm)) return false;
    return String(agora) >= aviso.inicioEm && String(agora) <= aviso.fimEm;
}

// Leitura tolerante, so para preencher o formulario: preserva o texto de
// um aviso desligado ou expirado para a recepcao reaproveitar.
function lerAvisoPopupPainel(valor) {
    const bruto = valor && typeof valor === "object" && !Array.isArray(valor) ? valor : {};
    return {
        ativo: bruto.ativo === true,
        titulo: limparTextoAvisoPopup(bruto.titulo, LIMITE_TITULO_AVISO_POPUP),
        mensagem: limparTextoAvisoPopup(bruto.mensagem, LIMITE_MENSAGEM_AVISO_POPUP),
        tipo: TIPOS_AVISO_POPUP.includes(String(bruto.tipo)) ? String(bruto.tipo) : TIPO_AVISO_POPUP_PADRAO,
        repetir: REPETICOES_AVISO_POPUP.includes(String(bruto.repetir)) ? String(bruto.repetir) : REPETICAO_AVISO_POPUP_PADRAO,
        inicioEm: instantePopupValido(bruto.inicioEm) ? String(bruto.inicioEm) : "",
        fimEm: instantePopupValido(bruto.fimEm) ? String(bruto.fimEm) : "",
        id: FORMATO_ID_POPUP.test(String(bruto.id || "")) ? String(bruto.id) : ""
    };
}

// Id novo a cada gravacao: e ele que faz o site reapresentar o aviso para
// quem ja tinha fechado a versao anterior.
function gerarIdAvisoPopup() {
    return `p${Date.now().toString(36)}`.slice(0, 24);
}

// Estado do que ESTA GRAVADO, nao do formulario: e o que o cidadao ve.
function descreverStatusAvisoPopup(bruto, agora) {
    const aviso = normalizarAvisoPopup(bruto);
    if (!aviso) {
        const guardado = bruto && typeof bruto === "object" && limparTextoAvisoPopup(bruto.mensagem, LIMITE_MENSAGEM_AVISO_POPUP);
        return {
            classe: "",
            texto: guardado
                ? "Pop-up desligado. O site não mostra nenhum aviso; o texto abaixo fica guardado para quando você quiser ligar de novo."
                : "Nenhum pop-up configurado. O site não mostra nenhum aviso."
        };
    }
    if (String(agora) < aviso.inicioEm) {
        return {
            classe: "programado",
            texto: `Programado: aparece em ${dataHoraBr(aviso.inicioEm)} e sai do ar em ${dataHoraBr(aviso.fimEm)}.`
        };
    }
    if (String(agora) > aviso.fimEm) {
        return {
            classe: "encerrado",
            texto: `Encerrado em ${dataHoraBr(aviso.fimEm)}. O site não mostra mais este aviso.`
        };
    }
    return {
        classe: "no-ar",
        texto: `No ar agora. Sai do ar em ${dataHoraBr(aviso.fimEm)}.`
    };
}

function preencherFormularioAvisoPopup(bruto) {
    const dados = lerAvisoPopupPainel(bruto);
    document.getElementById("popup-ativo").checked = dados.ativo;
    document.getElementById("popup-titulo").value = dados.titulo;
    document.getElementById("popup-mensagem").value = dados.mensagem;
    document.getElementById("popup-tipo").value = dados.tipo;
    document.getElementById("popup-repetir").value = dados.repetir;
    document.getElementById("popup-inicio").value = dados.inicioEm;
    document.getElementById("popup-fim").value = dados.fimEm;
    atualizarPreviaAvisoPopup();
}

function avisoPopupDoFormulario() {
    return {
        ativo: document.getElementById("popup-ativo").checked,
        titulo: limparTextoAvisoPopup(document.getElementById("popup-titulo").value, LIMITE_TITULO_AVISO_POPUP),
        mensagem: limparTextoAvisoPopup(document.getElementById("popup-mensagem").value, LIMITE_MENSAGEM_AVISO_POPUP),
        tipo: document.getElementById("popup-tipo").value,
        repetir: document.getElementById("popup-repetir").value,
        inicioEm: document.getElementById("popup-inicio").value,
        fimEm: document.getElementById("popup-fim").value
    };
}

function aparenciaAvisoPopup(tipo) {
    if (tipo === "urgente") return { icone: "fa-circle-exclamation", cor: "#dc2626", tituloPadrao: "Aviso importante" };
    if (tipo === "atencao") return { icone: "fa-triangle-exclamation", cor: "#d97706", tituloPadrao: "Atenção" };
    return { icone: "fa-circle-info", cor: "#2563eb", tituloPadrao: "Aviso" };
}

function atualizarPreviaAvisoPopup() {
    const dados = avisoPopupDoFormulario();
    const contador = document.getElementById("popup-contador");
    if (contador) contador.textContent = `${dados.mensagem.length}/${LIMITE_MENSAGEM_AVISO_POPUP} caracteres`;
    const previa = document.getElementById("popup-previa");
    if (previa) {
        const aparencia = aparenciaAvisoPopup(dados.tipo);
        previa.innerHTML = dados.mensagem
            ? `<div class="previa-icone"><i class="fa-solid ${aparencia.icone}" style="color:${aparencia.cor};"></i></div>
               <div class="previa-titulo">${textoSeguro(dados.titulo || aparencia.tituloPadrao)}</div>
               <div class="previa-mensagem">${textoSeguro(dados.mensagem)}</div>`
            : '<span class="previa-vazia">Escreva a mensagem para ver como ela vai aparecer.</span>';
    }
    const status = document.getElementById("popup-status");
    if (status) {
        const descricao = descreverStatusAvisoPopup(agendaAvisoPopup, agoraSaoPauloInput());
        status.className = `popup-status ${descricao.classe}`.trim();
        status.textContent = descricao.texto;
    }
}

async function salvarAvisoPopup() {
    if (!exigirAgendaGestaoCarregada()) return;
    const dados = avisoPopupDoFormulario();
    if (!dados.mensagem) return avisoPainel("Escreva a mensagem do pop-up.");
    // Com a exibicao desligada o texto e so um rascunho guardado: exigir
    // a janela ai impediria escrever o recado antes de decidir a data.
    if (dados.ativo) {
        if (!instantePopupValido(dados.inicioEm)) return avisoPainel("Informe a data e a hora em que o aviso começa a aparecer.");
        if (!instantePopupValido(dados.fimEm)) return avisoPainel("Informe a data e a hora em que o aviso para de aparecer.");
        if (dados.fimEm <= dados.inicioEm) return avisoPainel("O fim do aviso precisa ser depois do início.");
    }
    const agora = agoraSaoPauloInput();
    if (dados.ativo && dados.fimEm <= agora) return avisoPainel("Esse período já terminou. Escolha um fim no futuro.");
    if (dados.ativo && dados.inicioEm <= agora) {
        const confirmou = await confirmarPainel(
            "O aviso entra no ar imediatamente e pode levar até 15 minutos para chegar a todos os visitantes. Continuar?",
            { titulo: "Publicar agora", textoConfirmar: "Publicar" }
        );
        if (!confirmou) return;
    }
    const avisoPopup = {
        ativo: dados.ativo,
        titulo: dados.titulo,
        mensagem: dados.mensagem,
        tipo: TIPOS_AVISO_POPUP.includes(dados.tipo) ? dados.tipo : TIPO_AVISO_POPUP_PADRAO,
        repetir: REPETICOES_AVISO_POPUP.includes(dados.repetir) ? dados.repetir : REPETICAO_AVISO_POPUP_PADRAO,
        inicioEm: dados.inicioEm,
        fimEm: dados.fimEm,
        id: gerarIdAvisoPopup(),
        atualizadoEm: new Date().toISOString()
    };
    try {
        await gravarAgendaConfig({ avisoPopup, atualizado: new Date().toISOString() });
        agendaAvisoPopup = avisoPopup;
        preencherFormularioAvisoPopup(avisoPopup);
        avisoPainel(dados.ativo ? "Pop-up salvo." : "Pop-up salvo e desligado.");
        registrarLog("agenda_salvar_aviso_popup", {
            ativo: avisoPopup.ativo,
            tipo: avisoPopup.tipo,
            inicioEm: avisoPopup.inicioEm,
            fimEm: avisoPopup.fimEm,
            repetir: avisoPopup.repetir
        });
    } catch (e) {
        avisoPainel("Erro ao salvar o pop-up.");
    }
}

// Desligar preserva o texto: e comum o mesmo recado voltar semanas depois.
async function desativarAvisoPopup() {
    if (!exigirAgendaGestaoCarregada()) return;
    const atual = lerAvisoPopupPainel(agendaAvisoPopup);
    if (!agendaAvisoPopup || !atual.ativo) {
        document.getElementById("popup-ativo").checked = false;
        atualizarPreviaAvisoPopup();
        return avisoPainel("O pop-up já está desligado.");
    }
    if (!(await confirmarPainel("Desligar o pop-up de aviso do site agora?", { titulo: "Desativar pop-up", perigo: true, textoConfirmar: "Desativar" }))) return;
    const avisoPopup = { ...agendaAvisoPopup, ativo: false, atualizadoEm: new Date().toISOString() };
    try {
        await gravarAgendaConfig({ avisoPopup, atualizado: new Date().toISOString() });
        agendaAvisoPopup = avisoPopup;
        preencherFormularioAvisoPopup(avisoPopup);
        avisoPainel("Pop-up desativado.");
        registrarLog("agenda_desativar_aviso_popup", { inicioEm: avisoPopup.inicioEm || "", fimEm: avisoPopup.fimEm || "" });
    } catch (e) {
        avisoPainel("Erro ao desativar o pop-up.");
    }
}

function dataConfigParaInput(valor) {
    const texto = String(valor || "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(texto)) return texto;
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(texto)) {
        const p = texto.split("/");
        return `${p[2]}-${p[1]}-${p[0]}`;
    }
    return "";
}

function dataISOValidaAutomacao(valor) {
    const texto = String(valor || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) return false;
    const [ano, mes, dia] = texto.split("-").map(Number);
    const data = new Date(ano, mes - 1, dia);
    return data.getFullYear() === ano && data.getMonth() === mes - 1 && data.getDate() === dia;
}

function segundaDaSemanaPainel(dataISO) {
    if (!dataISOValidaAutomacao(dataISO)) return "";
    const [ano, mes, dia] = dataISO.split("-").map(Number);
    const data = new Date(ano, mes - 1, dia);
    const diaSemana = data.getDay();
    return somarDiasISO(dataISO, diaSemana === 0 ? -6 : 1 - diaSemana);
}

function normalizarAutomacaoPainel(valor) {
    const origem = valor && typeof valor === "object" && !Array.isArray(valor) ? valor : {};
    const diasOrigem = Array.isArray(origem.diasSemana) ? origem.diasSemana : [2, 3, 4, 5];
    const diasSemana = [...new Set(diasOrigem.map(Number).filter(dia => Number.isInteger(dia) && dia >= 1 && dia <= 5))].sort((a, b) => a - b);
    const listaDatas = lista => [...new Set((Array.isArray(lista) ? lista : []).filter(dataISOValidaAutomacao).map(String))].sort();
    const semanasPausadas = [...new Set(listaDatas(origem.semanasPausadas).map(segundaDaSemanaPainel).filter(Boolean))].sort();
    const periodosBloqueados = (Array.isArray(origem.periodosBloqueados) ? origem.periodosBloqueados : [])
        .filter(item => item && dataISOValidaAutomacao(item.inicio) && dataISOValidaAutomacao(item.fim) && item.fim >= item.inicio)
        .map(item => ({ inicio: String(item.inicio), fim: String(item.fim), motivo: String(item.motivo || "").trim().slice(0, 120) }))
        .sort((a, b) => a.inicio.localeCompare(b.inicio) || a.fim.localeCompare(b.fim));
    return {
        ativa: origem.ativa !== false,
        horaAbertura: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(origem.horaAbertura || "")) ? String(origem.horaAbertura) : "08:00",
        diasSemana,
        semanasPausadas,
        datasBloqueadas: listaDatas(origem.datasBloqueadas),
        periodosBloqueados
    };
}

function renderAutomacaoSemanal() {
    const cfg = normalizarAutomacaoPainel(agendaAutomacaoSemanal);
    agendaAutomacaoSemanal = cfg;
    document.getElementById("cfg-auto-ativa").checked = cfg.ativa;
    document.getElementById("cfg-auto-hora").value = cfg.horaAbertura;
    document.querySelectorAll("#cfg-auto-dias input[type='checkbox']").forEach(input => {
        input.checked = cfg.diasSemana.includes(Number(input.value));
    });
    const vazio = '<span class="detalhe-pessoal">Nenhuma exceção cadastrada.</span>';
    document.getElementById("lista-semanas-pausadas").innerHTML = cfg.semanasPausadas.length
        ? cfg.semanasPausadas.map((segunda, indice) => `<span class="chip-excecao">Semana de ${textoSeguro(dataBrISO(segunda))}<button type="button" title="Remover exceção" data-acao="removerSemanaPausada" data-indice="${indice}">x</button></span>`).join("")
        : vazio;
    document.getElementById("lista-datas-bloqueadas").innerHTML = cfg.datasBloqueadas.length
        ? cfg.datasBloqueadas.map((dataISO, indice) => `<span class="chip-excecao">${textoSeguro(dataBrISO(dataISO))}<button type="button" title="Remover exceção" data-acao="removerDataBloqueada" data-indice="${indice}">x</button></span>`).join("")
        : vazio;
    document.getElementById("lista-periodos-bloqueados").innerHTML = cfg.periodosBloqueados.length
        ? cfg.periodosBloqueados.map((periodo, indice) => `<span class="chip-excecao">${textoSeguro(dataBrISO(periodo.inicio))} a ${textoSeguro(dataBrISO(periodo.fim))}${periodo.motivo ? ` · ${textoSeguro(periodo.motivo)}` : ""}<button type="button" title="Remover pausa" data-acao="removerPeriodoBloqueado" data-indice="${indice}">x</button></span>`).join("")
        : vazio;
}

function adicionarSemanaPausada() {
    if (!exigirAgendaGestaoCarregada()) return;
    const input = document.getElementById("cfg-auto-semana-pausada");
    const segunda = segundaDaSemanaPainel(input.value);
    if (!segunda) return avisoPainel("Escolha uma data válida da semana que não terá abertura.");
    agendaAutomacaoSemanal.semanasPausadas = [...new Set([...(agendaAutomacaoSemanal.semanasPausadas || []), segunda])].sort();
    input.value = "";
    renderAutomacaoSemanal();
    // A semana so entra na lista da tela; sem salvar, a automacao abre normalmente.
    mostrarToast(`Semana de ${dataBrISO(segunda)} marcada. Clique em "Salvar automação e exceções" para valer.`, "aviso");
}

function removerSemanaPausada(indice) {
    if (!exigirAgendaGestaoCarregada()) return;
    agendaAutomacaoSemanal.semanasPausadas.splice(indice, 1);
    renderAutomacaoSemanal();
}

function adicionarDataBloqueada() {
    if (!exigirAgendaGestaoCarregada()) return;
    const input = document.getElementById("cfg-auto-data-bloqueada");
    if (!dataISOValidaAutomacao(input.value)) return avisoPainel("Escolha um dia válido para bloquear.");
    agendaAutomacaoSemanal.datasBloqueadas = [...new Set([...(agendaAutomacaoSemanal.datasBloqueadas || []), input.value])].sort();
    input.value = "";
    renderAutomacaoSemanal();
}

function removerDataBloqueada(indice) {
    if (!exigirAgendaGestaoCarregada()) return;
    agendaAutomacaoSemanal.datasBloqueadas.splice(indice, 1);
    renderAutomacaoSemanal();
}

function adicionarPeriodoBloqueado() {
    if (!exigirAgendaGestaoCarregada()) return;
    const inicio = document.getElementById("cfg-auto-ferias-inicio").value;
    const fim = document.getElementById("cfg-auto-ferias-fim").value;
    const motivo = document.getElementById("cfg-auto-ferias-motivo").value.trim();
    if (!dataISOValidaAutomacao(inicio) || !dataISOValidaAutomacao(fim)) return avisoPainel("Informe o início e o fim da pausa.");
    if (fim < inicio) return avisoPainel("O fim da pausa deve ser igual ou posterior ao início.");
    agendaAutomacaoSemanal.periodosBloqueados = [...(agendaAutomacaoSemanal.periodosBloqueados || []), { inicio, fim, motivo }];
    document.getElementById("cfg-auto-ferias-inicio").value = "";
    document.getElementById("cfg-auto-ferias-fim").value = "";
    document.getElementById("cfg-auto-ferias-motivo").value = "";
    renderAutomacaoSemanal();
}

function removerPeriodoBloqueado(indice) {
    if (!exigirAgendaGestaoCarregada()) return;
    agendaAutomacaoSemanal.periodosBloqueados.splice(indice, 1);
    renderAutomacaoSemanal();
}

function automacaoDaTela() {
    const diasSemana = Array.from(document.querySelectorAll("#cfg-auto-dias input[type='checkbox']:checked")).map(input => Number(input.value));
    return normalizarAutomacaoPainel({
        ...agendaAutomacaoSemanal,
        ativa: document.getElementById("cfg-auto-ativa").checked,
        horaAbertura: document.getElementById("cfg-auto-hora").value,
        diasSemana
    });
}

function dataPermitidaPelaAutomacao(cfg, dataISO) {
    if (!cfg.ativa || !cfg.diasSemana.includes(indiceDiaSemana(dataISO))) return false;
    if (cfg.semanasPausadas.includes(segundaDaSemanaPainel(dataISO))) return false;
    if (cfg.datasBloqueadas.includes(dataISO)) return false;
    return !cfg.periodosBloqueados.some(periodo => dataISO >= periodo.inicio && dataISO <= periodo.fim);
}

function semanaTemAtendimentoPainel(cfg, segundaISO) {
    for (let i = 0; i < 5; i++) {
        if (dataPermitidaPelaAutomacao(cfg, somarDiasISO(segundaISO, i))) return true;
    }
    return false;
}

// Espelho de proximaSemanaComAtendimento (functions/agenda-automation.js),
// mas incluindo a propria semana informada.
function primeiraSemanaComAtendimentoPainel(cfg, segundaISO, limiteSemanas = 104) {
    let segunda = segundaDaSemanaPainel(segundaISO);
    if (!segunda) return "";
    for (let i = 0; i < limiteSemanas; i++) {
        if (semanaTemAtendimentoPainel(cfg, segunda)) return segunda;
        segunda = somarDiasISO(segunda, 7);
    }
    return "";
}

// Se o aviso anuncia uma semana que a nova configuracao pulou (pausa, dias
// ou ferias bloqueadas), devolve a data que deve entrar no lugar, em dd/mm/aaaa.
// Sem isso o site seguia anunciando "Novas vagas em 30/11" ate a execucao
// automatica da propria segunda pulada.
function avisoCorrigidoPelaAutomacao(cfg, valorAviso, hoje = hojeISO()) {
    if (!cfg.ativa) return null;
    const anunciada = dataConfigParaInput(valorAviso);
    if (!anunciada || anunciada < hoje) return null;
    const segunda = segundaDaSemanaPainel(anunciada);
    if (!segunda || semanaTemAtendimentoPainel(cfg, segunda)) return null;
    const proxima = primeiraSemanaComAtendimentoPainel(cfg, segunda);
    return proxima ? dataBrISO(proxima) : null;
}

async function salvarAutomacaoSemanal() {
    if (!exigirAgendaGestaoCarregada()) return;
    const cfg = automacaoDaTela();
    if (cfg.ativa && !cfg.diasSemana.length) return avisoPainel("Marque ao menos um dia normal de atendimento ou desative a automação.");
    const btn = document.getElementById("btn-salvar-automacao");
    btn.disabled = true;
    const htmlOriginal = btn.innerHTML;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Salvando...';
    const agora = agoraSaoPauloInput();
    const dias = new Set(agendaDias);
    const geradas = new Set(agendaDatasAutomaticas);
    const publicacoes = { ...agendaPublicacaoDatas };
    const removidas = [];
    const mantidasPorSeguranca = [];

    for (const dataISO of [...geradas]) {
        if (dataPermitidaPelaAutomacao(cfg, dataISO)) continue;
        if (publicacoes[dataISO] && publicacoes[dataISO] > agora) {
            dias.delete(dataISO);
            geradas.delete(dataISO);
            delete publicacoes[dataISO];
            removidas.push(dataISO);
        } else {
            mantidasPorSeguranca.push(dataISO);
        }
    }

    const conteudo = {
        automacaoSemanal: cfg,
        dias: [...dias].sort(),
        publicacaoDatas: publicacoes,
        datasGeradasAutomaticamente: [...geradas].sort(),
        atualizado: new Date().toISOString()
    };
    const avisoTopoCorrigido = avisoCorrigidoPelaAutomacao(cfg, agendaDataNovasVagas);
    if (avisoTopoCorrigido) conteudo.dataNovasVagas = avisoTopoCorrigido;
    const avisoProgramadoCorrigido = agendaAvisoNovasVagasProgramado
        ? avisoCorrigidoPelaAutomacao(cfg, agendaAvisoNovasVagasProgramado.dataNovasVagas)
        : null;
    if (avisoProgramadoCorrigido) {
        conteudo.avisoNovasVagasProgramado = { ...agendaAvisoNovasVagasProgramado, dataNovasVagas: avisoProgramadoCorrigido };
    }

    try {
        await gravarAgendaConfig(conteudo);
        if (avisoTopoCorrigido) agendaDataNovasVagas = avisoTopoCorrigido;
        if (avisoProgramadoCorrigido) agendaAvisoNovasVagasProgramado = conteudo.avisoNovasVagasProgramado;
        if (avisoTopoCorrigido || avisoProgramadoCorrigido) {
            document.getElementById("cfg-data-novas-vagas").value = dataConfigParaInput(avisoProgramadoCorrigido || avisoTopoCorrigido);
        }
        agendaAutomacaoSemanal = cfg;
        agendaDias = [...dias].sort();
        agendaPublicacaoDatas = publicacoes;
        agendaDatasAutomaticas = [...geradas].sort();
        renderAutomacaoSemanal();
        renderAgendaDatas();
        const avisoNovo = avisoProgramadoCorrigido || avisoTopoCorrigido || "";
        await registrarLog("agenda_salvar_automacao_semanal", { removidas, mantidasPorSeguranca, automacao: cfg, avisoNovasVagasCorrigidoPara: avisoNovo });
        const textoAviso = avisoNovo ? ` O aviso do site passou a anunciar novas vagas em ${avisoNovo}.` : "";
        if (mantidasPorSeguranca.length) {
            mostrarToast(`Configuração salva. Datas já publicadas foram mantidas para proteger agendamentos existentes; revise-as manualmente.${textoAviso}`, "aviso");
        } else {
            mostrarToast((removidas.length ? `Automação salva; ${removidas.length} data(s) ainda não publicada(s) foram removidas.` : "Automação semanal salva.") + textoAviso);
        }
    } catch (e) {
        mostrarToast("Erro ao salvar a automação semanal.", "erro");
    } finally {
        btn.disabled = false;
        btn.innerHTML = htmlOriginal;
    }
}

// Grava a configuracao da agenda com update, nao com set/merge.
// set com merge FUNDE mapas: chaves removidas de publicacaoDatas ou de
// horariosPorDiaSemana sobreviveriam no banco, e a remocao nao teria efeito.
// Foi assim que 2026-08-21 ficou com horario de publicacao sem estar em dias.
async function gravarAgendaConfig(conteudo) {
    if (!exigirAgendaGestaoCarregada()) {
        throw new Error("Configuracao da agenda ainda nao carregada.");
    }
    const ref = db.collection("configuracoes").doc("agenda");
    try {
        await ref.update(conteudo);
    } catch (e) {
        // Documento ainda nao existe: nao ha chave antiga a remover.
        if (e && e.code === "not-found") await ref.set(conteudo, { merge: true });
        else throw e;
    }
}

function ordenarDatas(dias) {
    return [...new Set((dias || []).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort();
}

function ordenarHorarios(horarios) {
    const base = Array.isArray(horarios) ? horarios : [];
    return [...new Set(base.filter(h => /^\d{2}:\d{2}$/.test(String(h || ""))).map(String))].sort();
}

function ordenarHorariosEditaveis(horarios) {
    const base = Array.isArray(horarios) ? horarios : [];
    return [...new Set(base.filter(h => /^\d{2}:\d{2}$/.test(String(h || ""))).map(String))].sort();
}

function normalizarHorariosSemana(valor) {
    const origem = valor && typeof valor === "object" && !Array.isArray(valor) ? valor : {};
    const limpo = {};
    for (let dia = 0; dia <= 6; dia++) {
        const chave = String(dia);
        if (Object.prototype.hasOwnProperty.call(origem, chave) && Array.isArray(origem[chave])) {
            // Lista vazia e explicita significa sem atendimento nesse dia.
            limpo[chave] = ordenarHorariosEditaveis(origem[chave]);
        }
    }
    return limpo;
}

function indiceDiaSemana(dataISO) {
    const [ano, mes, dia] = String(dataISO || "").split("-").map(Number);
    if (!ano || !mes || !dia) return -1;
    return new Date(ano, mes - 1, dia).getDay();
}

// Espelho da regra canonica em functions/agenda-grade.js::horariosParaData.
function horariosPadraoParaDataPainel(dataISO) {
    const data = String(dataISO || "");
    if (data < DATA_CORTE_GRADE_NOVA) return [...HORARIOS_LEGADOS];
    if (data < DATA_CORTE_GRADE_SEIS) return [...HORARIOS_NOVOS];
    return [...HORARIOS_SEIS];
}

// ---- Grade de atendimento (horarios e vagas com vigencia por data) ------
// Espelho de functions/agenda-grade.js: normalizarItensGrade,
// normalizarGradesAtendimento e gradeDetalhadaParaData. A recepcao salva uma
// grade com data de inicio; ela vale dali em diante, ate a proxima grade.
// Datas anteriores a primeira grade seguem a regra antiga (cortes fixos ou
// horariosPorDiaSemana), entao nada ja publicado muda sem querer.
const LIMITE_VAGAS_POR_HORARIO = 10;
const LIMITE_HORARIOS_POR_DIA = 40;
const LIMITE_GRADES_ATENDIMENTO = 60;
const FORMATO_HORA_GRADE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DIAS_SEMANA_CURTOS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

function normalizarVagasHorarioPainel(valor) {
    const numero = Number(valor);
    if (!Number.isInteger(numero) || numero < 1) return 1;
    return Math.min(numero, LIMITE_VAGAS_POR_HORARIO);
}

function normalizarItensGradePainel(valor) {
    const base = Array.isArray(valor) ? valor : [];
    const porHora = new Map();
    for (const item of base) {
        const objeto = item && typeof item === "object" && !Array.isArray(item);
        const hora = String(objeto ? item.hora : item || "");
        if (!FORMATO_HORA_GRADE.test(hora)) continue;
        const vagas = objeto ? normalizarVagasHorarioPainel(item.vagas) : 1;
        porHora.set(hora, Math.max(porHora.get(hora) || 0, vagas));
    }
    return [...porHora.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .slice(0, LIMITE_HORARIOS_POR_DIA)
        .map(([hora, vagas]) => ({ hora, vagas }));
}

function normalizarGradesPainel(valor) {
    const base = Array.isArray(valor) ? valor : [];
    const porInicio = new Map();
    for (const item of base) {
        if (!item || typeof item !== "object" || Array.isArray(item)) continue;
        const inicio = String(item.inicio || "");
        if (!dataISOValidaAutomacao(inicio)) continue;
        const porDiaSemana = {};
        const origemDias = item.porDiaSemana && typeof item.porDiaSemana === "object" && !Array.isArray(item.porDiaSemana)
            ? item.porDiaSemana
            : {};
        for (let dia = 0; dia <= 6; dia++) {
            const chave = String(dia);
            if (Object.prototype.hasOwnProperty.call(origemDias, chave) && Array.isArray(origemDias[chave])) {
                porDiaSemana[chave] = normalizarItensGradePainel(origemDias[chave]);
            }
        }
        porInicio.set(inicio, { inicio, horarios: normalizarItensGradePainel(item.horarios), porDiaSemana });
    }
    return [...porInicio.values()]
        .sort((a, b) => a.inicio.localeCompare(b.inicio))
        .slice(-LIMITE_GRADES_ATENDIMENTO);
}

function gradeVigentePainel(grades, dataISO) {
    let vigente = null;
    for (const grade of grades) {
        if (grade.inicio <= dataISO) vigente = grade;
    }
    return vigente;
}

function itensDaGradeNoDia(grade, dataISO) {
    const chave = String(indiceDiaSemana(dataISO));
    return Object.prototype.hasOwnProperty.call(grade.porDiaSemana, chave)
        ? grade.porDiaSemana[chave]
        : grade.horarios;
}

// Horarios da data com as vagas de cada um. `grades` permite simular uma
// grade antes de salvar.
function gradeDetalhadaParaDataPainel(dataISO, grades = agendaGradesAtendimento) {
    const vigente = gradeVigentePainel(grades, String(dataISO || ""));
    if (vigente) return itensDaGradeNoDia(vigente, dataISO).map(item => ({ ...item }));
    const chave = String(indiceDiaSemana(dataISO));
    const horarios = Object.prototype.hasOwnProperty.call(agendaHorariosPorDiaSemana, chave)
        ? agendaHorariosPorDiaSemana[chave]
        : horariosPadraoParaDataPainel(dataISO);
    return horarios.map(hora => ({ hora, vagas: 1 }));
}

function horariosDaData(dataISO) {
    return gradeDetalhadaParaDataPainel(dataISO).map(item => item.hora);
}

function vagasDaData(dataISO) {
    return gradeDetalhadaParaDataPainel(dataISO).reduce((total, item) => total + item.vagas, 0);
}

function totalVagasItens(itens) {
    return itens.reduce((total, item) => total + item.vagas, 0);
}

function resumoItensGrade(itens) {
    if (!itens.length) return "sem atendimento";
    const vagas = totalVagasItens(itens);
    return `${itens.length} horário${itens.length === 1 ? "" : "s"} · ${vagas} vaga${vagas === 1 ? "" : "s"}`;
}

function proximaSegundaISO() {
    return somarDiasISO(segundaDaSemanaPainel(hojeISO()), 7);
}

// Estado do formulario. Guarda so o que ainda nao foi salvo.
let edicaoGrade = null;

function novaEdicaoGrade(base) {
    const hoje = hojeISO();
    const origem = base || gradeVigentePainel(agendaGradesAtendimento, proximaSegundaISO());
    const padrao = origem
        ? origem.horarios.map(item => ({ ...item }))
        : gradeDetalhadaParaDataPainel(proximaSegundaISO()).map(item => ({ ...item }));
    const porDiaSemana = {};
    if (origem) {
        Object.keys(origem.porDiaSemana).forEach(chave => {
            porDiaSemana[chave] = origem.porDiaSemana[chave].map(item => ({ ...item }));
        });
    }
    let vigencia = "proxima";
    let dataInicio = proximaSegundaISO();
    if (base && base.inicio !== dataInicio) {
        vigencia = base.inicio === hoje ? "atual" : "data";
        dataInicio = base.inicio;
    }
    return { vigencia, dataInicio, padrao, porDiaSemana, diaSelecionado: "padrao" };
}

function inicioDaEdicaoGrade() {
    if (!edicaoGrade) return "";
    if (edicaoGrade.vigencia === "atual") return hojeISO();
    if (edicaoGrade.vigencia === "proxima") return proximaSegundaISO();
    return dataISOValidaAutomacao(edicaoGrade.dataInicio) ? edicaoGrade.dataInicio : "";
}

// Lista em edicao: a grade padrao ou a de um dia da semana personalizado.
function itensEmEdicaoGrade() {
    const dia = edicaoGrade.diaSelecionado;
    if (dia === "padrao") return edicaoGrade.padrao;
    return Object.prototype.hasOwnProperty.call(edicaoGrade.porDiaSemana, dia) ? edicaoGrade.porDiaSemana[dia] : null;
}

function definirItensEmEdicaoGrade(itens) {
    const ordenados = normalizarItensGradePainel(itens);
    if (edicaoGrade.diaSelecionado === "padrao") edicaoGrade.padrao = ordenados;
    else edicaoGrade.porDiaSemana[edicaoGrade.diaSelecionado] = ordenados;
}

function gradeDaEdicao() {
    return {
        inicio: inicioDaEdicaoGrade(),
        horarios: normalizarItensGradePainel(edicaoGrade.padrao),
        porDiaSemana: Object.fromEntries(Object.entries(edicaoGrade.porDiaSemana)
            .map(([chave, itens]) => [chave, normalizarItensGradePainel(itens)]))
    };
}

function diasAtendimentoAutomacao() {
    const cfg = normalizarAutomacaoPainel(agendaAutomacaoSemanal);
    return cfg.diasSemana;
}

function htmlResumoGradeAtual() {
    const hoje = hojeISO();
    const segunda = proximaSegundaISO();
    const vigenteHoje = gradeVigentePainel(agendaGradesAtendimento, hoje);
    const linhas = [
        `<li><strong>Hoje (${textoSeguro(DIAS_SEMANA_CURTOS[indiceDiaSemana(hoje)])} ${textoSeguro(dataBrISO(hoje))}):</strong> ${textoSeguro(resumoItensGrade(gradeDetalhadaParaDataPainel(hoje)))}${vigenteHoje ? "" : " <span class=\"grade-etiqueta\">regra anterior</span>"}</li>`,
        `<li><strong>Semana de ${textoSeguro(dataBrISO(segunda))}:</strong> ${diasAtendimentoAutomacao().map(dia => {
            const data = somarDiasISO(segunda, dia - 1);
            return `${textoSeguro(DIAS_SEMANA_CURTOS[dia])} ${textoSeguro(resumoItensGrade(gradeDetalhadaParaDataPainel(data)))}`;
        }).join(" &middot; ") || "nenhum dia de atendimento na automação"}</li>`
    ];
    return `<ul class="grade-resumo">${linhas.join("")}</ul>`;
}

function htmlGradesSalvas() {
    const hoje = hojeISO();
    if (!agendaGradesAtendimento.length) {
        return '<p class="detalhe-pessoal">Nenhuma grade salva ainda. Até a primeira, vale a grade fixa: 6 horários com 1 vaga cada desde 21/09/2026.</p>';
    }
    const vigenteHoje = gradeVigentePainel(agendaGradesAtendimento, hoje);
    return `<div class="grade-lista">${[...agendaGradesAtendimento].reverse().map(grade => {
        const futura = grade.inicio > hoje;
        const emVigor = vigenteHoje && vigenteHoje.inicio === grade.inicio;
        if (!futura && !emVigor) return "";
        const personalizados = Object.keys(grade.porDiaSemana).map(Number).sort()
            .map(dia => `${DIAS_SEMANA_CURTOS[dia]}: ${resumoItensGrade(grade.porDiaSemana[String(dia)])}`);
        return `
            <div class="grade-item${emVigor ? " em-vigor" : ""}">
                <div>
                    <strong>${emVigor ? "Em vigor desde" : "Programada para"} ${textoSeguro(dataBrISO(grade.inicio))}</strong>
                    <span>${textoSeguro(grade.horarios.map(item => item.vagas > 1 ? `${item.hora} (${item.vagas})` : item.hora).join(", ") || "sem horários")}</span>
                    <small>${textoSeguro(resumoItensGrade(grade.horarios))} por dia${personalizados.length ? ` · ${textoSeguro(personalizados.join(" · "))}` : ""}</small>
                </div>
                <div class="grade-item-acoes">
                    <button type="button" class="btn btn-sm btn-secundario" data-acao="editarGradeSalva" data-inicio="${textoSeguro(grade.inicio)}"><i class="fa-solid fa-pen"></i> Usar como base</button>
                    ${futura ? `<button type="button" class="btn btn-sm btn-perigo" data-acao="excluirGradeAtendimento" data-inicio="${textoSeguro(grade.inicio)}"><i class="fa-solid fa-trash"></i> Excluir</button>` : ""}
                </div>
            </div>`;
    }).join("")}</div>`;
}

function htmlAbasDiasGrade() {
    const abas = [["padrao", "Todos os dias"], ...[1, 2, 3, 4, 5, 6].map(dia => [String(dia), DIAS_SEMANA[dia]])];
    return `<div class="grade-abas" role="group" aria-label="Dia em edição">${abas.map(([valor, rotulo]) => {
        const personalizado = valor !== "padrao" && Object.prototype.hasOwnProperty.call(edicaoGrade.porDiaSemana, valor);
        const ativo = edicaoGrade.diaSelecionado === valor;
        return `<button type="button" class="grade-aba${ativo ? " ativa" : ""}${personalizado ? " personalizada" : ""}" aria-pressed="${ativo}" data-acao="selecionarDiaGrade" data-dia="${valor}">${textoSeguro(rotulo)}${personalizado ? " *" : ""}</button>`;
    }).join("")}</div>`;
}

function htmlItensEdicaoGrade(itens) {
    const linhas = itens.length
        ? itens.map((item, indice) => `
            <div class="grade-linha">
                <input type="time" value="${textoSeguro(item.hora)}" aria-label="Horário" data-change="editarHoraGrade" data-indice="${indice}">
                <label class="grade-vagas">
                    <input type="number" min="1" max="${LIMITE_VAGAS_POR_HORARIO}" value="${item.vagas}" aria-label="Vagas às ${textoSeguro(item.hora)}" data-change="editarVagasGrade" data-indice="${indice}">
                    <span>vaga${item.vagas === 1 ? "" : "s"}</span>
                </label>
                <button type="button" class="grade-remover" title="Remover horário" aria-label="Remover ${textoSeguro(item.hora)}" data-acao="removerHorarioGrade" data-indice="${indice}"><i class="fa-solid fa-xmark"></i></button>
            </div>`).join("")
        : '<p class="detalhe-pessoal">Sem horários: não haverá atendimento neste dia.</p>';
    return `<div class="grade-linhas">${linhas}</div>
        <div class="grade-linha grade-linha-nova">
            <input type="time" id="grade-novo-horario" aria-label="Novo horário">
            <label class="grade-vagas">
                <input type="number" id="grade-novo-vagas" min="1" max="${LIMITE_VAGAS_POR_HORARIO}" value="1" aria-label="Vagas do novo horário">
                <span>vagas</span>
            </label>
            <button type="button" class="btn btn-atualizar" data-acao="adicionarHorarioGrade"><i class="fa-solid fa-plus"></i> Adicionar</button>
        </div>`;
}

function htmlGeradorGrade() {
    return `
        <details class="grade-gerador">
            <summary>Gerar horários automaticamente</summary>
            <div class="grade-gerador-campos">
                <div class="input-group"><label for="grade-gerar-inicio">Primeiro horário</label><input type="time" id="grade-gerar-inicio" value="14:30"></div>
                <div class="input-group"><label for="grade-gerar-intervalo">Intervalo (min)</label><input type="number" id="grade-gerar-intervalo" min="5" max="240" value="25"></div>
                <div class="input-group"><label for="grade-gerar-quantidade">Quantos horários</label><input type="number" id="grade-gerar-quantidade" min="1" max="${LIMITE_HORARIOS_POR_DIA}" value="6"></div>
                <div class="input-group"><label for="grade-gerar-vagas">Vagas em cada</label><input type="number" id="grade-gerar-vagas" min="1" max="${LIMITE_VAGAS_POR_HORARIO}" value="1"></div>
            </div>
            <button type="button" class="btn btn-atualizar" data-acao="gerarHorariosGrade"><i class="fa-solid fa-wand-magic-sparkles"></i> Gerar e substituir a lista</button>
        </details>`;
}

function htmlEdicaoDiaGrade() {
    const dia = edicaoGrade.diaSelecionado;
    const itens = itensEmEdicaoGrade();
    if (dia !== "padrao" && itens === null) {
        return `
            <p class="grade-dia-padrao">${textoSeguro(DIAS_SEMANA[Number(dia)])} segue a lista de <strong>todos os dias</strong> (${textoSeguro(resumoItensGrade(normalizarItensGradePainel(edicaoGrade.padrao)))}).</p>
            <button type="button" class="btn btn-atualizar" data-acao="personalizarDiaGrade"><i class="fa-solid fa-pen"></i> Horários diferentes neste dia</button>`;
    }
    const cabecalho = dia === "padrao"
        ? '<p class="grade-dia-padrao">Vale para todos os dias de atendimento, menos os que tiverem horários próprios.</p>'
        : `<p class="grade-dia-padrao">${textoSeguro(DIAS_SEMANA[Number(dia)])} tem horários próprios. <button type="button" class="grade-link" data-acao="voltarDiaGradePadrao">Usar a lista de todos os dias</button></p>`;
    return `${cabecalho}${htmlGeradorGrade()}${htmlItensEdicaoGrade(itens)}`;
}

function htmlTotaisEdicaoGrade() {
    const grade = gradeDaEdicao();
    const dias = diasAtendimentoAutomacao();
    const inicio = grade.inicio;
    if (!inicio) return '<p class="grade-totais">Escolha a data de início.</p>';
    const semana = segundaDaSemanaPainel(inicio);
    const porDia = dias.map(dia => {
        const itens = itensDaGradeNoDia(grade, somarDiasISO(semana, dia - 1));
        return { dia, vagas: totalVagasItens(itens) };
    });
    const totalSemana = porDia.reduce((total, item) => total + item.vagas, 0);
    return `<p class="grade-totais"><strong>${textoSeguro(resumoItensGrade(grade.horarios))}</strong> por dia
        &middot; <strong>${totalSemana} vagas por semana</strong>
        ${dias.length ? `(${porDia.map(item => `${DIAS_SEMANA_CURTOS[item.dia]} ${item.vagas}`).join(", ")}, conforme os dias de atendimento da automação)` : "(nenhum dia de atendimento marcado na automação)"}</p>`;
}

function renderGradeAtendimento() {
    const box = document.getElementById("grade-atendimento");
    if (!box) return;
    if (!edicaoGrade) edicaoGrade = novaEdicaoGrade();
    const hoje = hojeISO();
    const segunda = proximaSegundaISO();
    const opcaoVigencia = (valor, rotulo, detalhe) => `
        <label class="grade-vigencia-opcao${edicaoGrade.vigencia === valor ? " ativa" : ""}">
            <input type="radio" name="grade-vigencia" value="${valor}" data-change="alterarVigenciaGrade"${edicaoGrade.vigencia === valor ? " checked" : ""}>
            <span><strong>${rotulo}</strong><small>${detalhe}</small></span>
        </label>`;
    box.innerHTML = `
        <div class="grade-bloco">
            <h4>O que vale agora</h4>
            ${htmlResumoGradeAtual()}
            ${htmlGradesSalvas()}
        </div>
        <div class="grade-bloco">
            <h4>Nova grade</h4>
            <div class="grade-vigencia" role="radiogroup" aria-label="A partir de quando vale">
                ${opcaoVigencia("proxima", `Próxima semana`, `a partir de segunda, ${textoSeguro(dataBrISO(segunda))}`)}
                ${opcaoVigencia("atual", `Ainda esta semana`, `a partir de hoje, ${textoSeguro(dataBrISO(hoje))}`)}
                ${opcaoVigencia("data", `Outra data`, `escolha o dia de início`)}
            </div>
            ${edicaoGrade.vigencia === "data" ? `<div class="input-group grade-data-inicio"><label for="grade-data-inicio">Vale a partir de</label><input type="date" id="grade-data-inicio" min="${textoSeguro(hoje)}" value="${textoSeguro(edicaoGrade.dataInicio)}" data-change="alterarDataInicioGrade"></div>` : ""}
            ${edicaoGrade.vigencia === "atual" ? '<p class="horarios-aviso-geral"><i class="fa-solid fa-triangle-exclamation"></i> Vale para datas <strong>já publicadas</strong>. Quem já agendou não perde a vaga: antes de salvar o painel lista os agendamentos que ficarem fora da nova grade.</p>' : ""}
            ${htmlAbasDiasGrade()}
            <div class="grade-dia">${htmlEdicaoDiaGrade()}</div>
            ${htmlTotaisEdicaoGrade()}
            <div class="grade-acoes">
                <button type="button" class="btn btn-config" data-acao="salvarGradeAtendimento"><i class="fa-solid fa-floppy-disk"></i> Salvar grade</button>
                <button type="button" class="btn btn-fantasma" data-acao="descartarEdicaoGrade"><i class="fa-solid fa-rotate-left"></i> Descartar alterações</button>
            </div>
            <small class="automacao-ajuda">Os dias da semana em que há atendimento continuam definidos em <strong>Automação semanal</strong>. Para a próxima semana, salve antes de segunda às 07:50.</small>
        </div>`;
}

function alterarVigenciaGrade(el) {
    if (!edicaoGrade || !el.checked) return;
    edicaoGrade.vigencia = el.value;
    if (el.value === "data" && !dataISOValidaAutomacao(edicaoGrade.dataInicio)) edicaoGrade.dataInicio = proximaSegundaISO();
    renderGradeAtendimento();
}

function alterarDataInicioGrade(el) {
    if (!edicaoGrade) return;
    edicaoGrade.dataInicio = el.value;
    renderGradeAtendimento();
}

function selecionarDiaGrade(dia) {
    if (!edicaoGrade) return;
    edicaoGrade.diaSelecionado = dia === "padrao" ? "padrao" : String(Number(dia));
    renderGradeAtendimento();
}

function personalizarDiaGrade() {
    if (!edicaoGrade || edicaoGrade.diaSelecionado === "padrao") return;
    edicaoGrade.porDiaSemana[edicaoGrade.diaSelecionado] = edicaoGrade.padrao.map(item => ({ ...item }));
    renderGradeAtendimento();
}

function voltarDiaGradePadrao() {
    if (!edicaoGrade || edicaoGrade.diaSelecionado === "padrao") return;
    delete edicaoGrade.porDiaSemana[edicaoGrade.diaSelecionado];
    renderGradeAtendimento();
}

function editarHoraGrade(el) {
    const itens = itensEmEdicaoGrade();
    const indice = Number(el.dataset.indice);
    if (!itens || !itens[indice]) return;
    if (!FORMATO_HORA_GRADE.test(el.value)) {
        avisoPainel("Informe um horário válido.");
        return renderGradeAtendimento();
    }
    const copia = itens.map(item => ({ ...item }));
    copia[indice].hora = el.value;
    definirItensEmEdicaoGrade(copia);
    renderGradeAtendimento();
}

function editarVagasGrade(el) {
    const itens = itensEmEdicaoGrade();
    const indice = Number(el.dataset.indice);
    if (!itens || !itens[indice]) return;
    itens[indice].vagas = normalizarVagasHorarioPainel(el.value);
    renderGradeAtendimento();
}

function removerHorarioGrade(indice) {
    const itens = itensEmEdicaoGrade();
    if (!itens) return;
    definirItensEmEdicaoGrade(itens.filter((_, i) => i !== indice));
    renderGradeAtendimento();
}

function adicionarHorarioGrade() {
    const itens = itensEmEdicaoGrade();
    if (!itens) return;
    const hora = document.getElementById("grade-novo-horario").value;
    const vagas = normalizarVagasHorarioPainel(document.getElementById("grade-novo-vagas").value);
    if (!FORMATO_HORA_GRADE.test(hora)) return avisoPainel("Informe o horário a adicionar.");
    if (itens.some(item => item.hora === hora)) return avisoPainel(`${hora} já está na lista. Ajuste as vagas dele.`);
    if (itens.length >= LIMITE_HORARIOS_POR_DIA) return avisoPainel(`No máximo ${LIMITE_HORARIOS_POR_DIA} horários por dia.`);
    definirItensEmEdicaoGrade([...itens, { hora, vagas }]);
    renderGradeAtendimento();
}

function gerarHorariosGrade() {
    if (!itensEmEdicaoGrade()) return;
    const inicio = document.getElementById("grade-gerar-inicio").value;
    const intervalo = Number(document.getElementById("grade-gerar-intervalo").value);
    const quantidade = Number(document.getElementById("grade-gerar-quantidade").value);
    const vagas = normalizarVagasHorarioPainel(document.getElementById("grade-gerar-vagas").value);
    if (!FORMATO_HORA_GRADE.test(inicio)) return avisoPainel("Informe o primeiro horário.");
    if (!Number.isInteger(intervalo) || intervalo < 5 || intervalo > 240) return avisoPainel("O intervalo deve ficar entre 5 e 240 minutos.");
    if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > LIMITE_HORARIOS_POR_DIA) return avisoPainel(`Informe de 1 a ${LIMITE_HORARIOS_POR_DIA} horários.`);
    const [h, m] = inicio.split(":").map(Number);
    const itens = [];
    for (let i = 0; i < quantidade; i++) {
        const minutos = h * 60 + m + i * intervalo;
        if (minutos >= 24 * 60) break;
        itens.push({ hora: `${String(Math.floor(minutos / 60)).padStart(2, "0")}:${String(minutos % 60).padStart(2, "0")}`, vagas });
    }
    if (itens.length < quantidade) avisoPainel(`Só couberam ${itens.length} horários antes da meia-noite.`);
    definirItensEmEdicaoGrade(itens);
    renderGradeAtendimento();
}

function descartarEdicaoGrade() {
    edicaoGrade = null;
    renderGradeAtendimento();
}

function editarGradeSalva(inicio) {
    const grade = agendaGradesAtendimento.find(item => item.inicio === inicio);
    if (!grade) return;
    // Uma grade ja em vigor vira base para a proxima semana; uma programada e
    // reaberta na propria data.
    edicaoGrade = novaEdicaoGrade(grade.inicio > hojeISO() ? grade : { ...grade, inicio: proximaSegundaISO() });
    renderGradeAtendimento();
    const alvo = document.getElementById("grade-atendimento");
    if (alvo) alvo.querySelector(".grade-bloco:last-child").scrollIntoView({ behavior: "smooth", block: "start" });
}

// Agendamentos ativos que ficariam fora de `grades` a partir de `inicio`:
// horario que deixa de existir ou horario com mais gente que vagas. Eles NAO
// sao apagados; a recepcao decide o que fazer com cada um.
async function agendamentosForaDaGrade(grades, inicio) {
    const desde = inicio > hojeISO() ? inicio : hojeISO();
    const snap = await db.collection("dados_cidadaos").where("dataISO", ">=", desde).get({ source: "server" });
    const porHorario = new Map();
    snap.docs.forEach(doc => {
        const d = doc.data();
        if (d.ativo === false || d.insercaoManual || ["cancelado", "cancelado_cidadao", "cancelado_camara"].includes(d.status)) return;
        if (d.status === "remarcado" && d.remarcadoParaAgendamentoId) return;
        const chave = `${d.dataISO}_${d.hora}`;
        if (!porHorario.has(chave)) porHorario.set(chave, { dataISO: d.dataISO, hora: d.hora, nomes: [] });
        porHorario.get(chave).nomes.push(String(d.nome || "Sem nome"));
    });
    const problemas = [];
    porHorario.forEach(grupo => {
        const item = gradeDetalhadaParaDataPainel(grupo.dataISO, grades).find(h => h.hora === grupo.hora);
        if (!item) {
            problemas.push(`${dataBrISO(grupo.dataISO)} ${grupo.hora}: ${grupo.nomes.join(", ")} (horário deixa de existir)`);
        } else if (grupo.nomes.length > item.vagas) {
            problemas.push(`${dataBrISO(grupo.dataISO)} ${grupo.hora}: ${grupo.nomes.length} agendados para ${item.vagas} vaga(s)`);
        }
    });
    return problemas.sort();
}

async function salvarGradeAtendimento() {
    if (!exigirAgendaGestaoCarregada() || !edicaoGrade) return;
    const grade = gradeDaEdicao();
    const hoje = hojeISO();
    if (!grade.inicio) return avisoPainel("Escolha a data a partir da qual a grade vale.");
    if (grade.inicio < hoje) return avisoPainel("A grade não pode começar numa data passada.");
    if (!grade.horarios.length) return avisoPainel("Inclua ao menos um horário em Todos os dias. Para uma semana sem atendimento, use a Automação semanal.");

    const resultantes = normalizarGradesPainel([...agendaGradesAtendimento.filter(item => item.inicio !== grade.inicio), grade]);
    const posteriores = resultantes.filter(item => item.inicio > grade.inicio);
    const btn = document.querySelector('[data-acao="salvarGradeAtendimento"]');
    if (btn) btn.disabled = true;
    try {
        let problemas = [];
        try {
            problemas = await agendamentosForaDaGrade(resultantes, grade.inicio);
        } catch (e) {
            if (await encerrarSessaoPorAcessoRevogado(e)) return;
            problemas = ["Não foi possível conferir os agendamentos já feitos. Revise a lista depois de salvar."];
        }
        const partes = [
            `A partir de ${dataBrISO(grade.inicio)}: ${resumoItensGrade(grade.horarios)} por dia.`,
            ...Object.keys(grade.porDiaSemana).map(Number).sort()
                .map(dia => `${DIAS_SEMANA[dia]}: ${resumoItensGrade(grade.porDiaSemana[String(dia)])}.`)
        ];
        if (posteriores.length) {
            partes.push(`\nContinua programada a grade de ${posteriores.map(item => dataBrISO(item.inicio)).join(", ")}, que passa a valer na data dela.`);
        }
        if (problemas.length) {
            partes.push(`\nAtenção: ${problemas.length} horário(s) com agendamentos que ficam fora da nova grade. Ninguém perde a vaga automaticamente — confira e, se preciso, remarque:\n- ${problemas.slice(0, 12).join("\n- ")}${problemas.length > 12 ? `\n- e mais ${problemas.length - 12}` : ""}`);
        }
        const confirmou = await confirmarPainel(`${partes.join("\n")}\n\nSalvar esta grade?`, {
            titulo: "Salvar grade de atendimento",
            perigo: problemas.length > 0,
            textoConfirmar: "Salvar grade"
        });
        if (!confirmou) return;
        await gravarAgendaConfig({ gradesAtendimento: resultantes, atualizado: new Date().toISOString() });
        agendaGradesAtendimento = resultantes;
        edicaoGrade = null;
        renderGradeAtendimento();
        atualizarResumo();
        atualizarEstadoConfigHub();
        mostrarToast(`Grade salva. Vale a partir de ${dataBrISO(grade.inicio)}.`);
        registrarLog("agenda_salvar_grade_atendimento", { grade, conflitos: problemas.length });
    } catch (e) {
        if (await encerrarSessaoPorAcessoRevogado(e)) return;
        mostrarToast("Erro ao salvar a grade.", "erro");
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function excluirGradeAtendimento(inicio) {
    if (!exigirAgendaGestaoCarregada()) return;
    if (!(inicio > hojeISO())) return avisoPainel("Só é possível excluir uma grade que ainda não começou. Para mudar a grade em vigor, salve uma nova.");
    const confirmou = await confirmarPainel(`Excluir a grade programada para ${dataBrISO(inicio)}? As datas a partir dela voltam a seguir a grade anterior.`, {
        titulo: "Excluir grade programada",
        perigo: true,
        textoConfirmar: "Excluir"
    });
    if (!confirmou) return;
    const resultantes = agendaGradesAtendimento.filter(item => item.inicio !== inicio);
    try {
        await gravarAgendaConfig({ gradesAtendimento: resultantes, atualizado: new Date().toISOString() });
        agendaGradesAtendimento = resultantes;
        renderGradeAtendimento();
        atualizarResumo();
        atualizarEstadoConfigHub();
        mostrarToast("Grade programada excluída.");
        registrarLog("agenda_excluir_grade_atendimento", { inicio });
    } catch (e) {
        if (await encerrarSessaoPorAcessoRevogado(e)) return;
        mostrarToast("Erro ao excluir a grade.", "erro");
    }
}

function somarDiasISO(dataISO, dias) {
    const [a, m, d] = dataISO.split("-").map(Number);
    const data = new Date(a, m - 1, d + dias);
    return `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, "0")}-${String(data.getDate()).padStart(2, "0")}`;
}

function amanhaISO() {
    return somarDiasISO(hojeISO(), 1);
}

function ontemISO() {
    return somarDiasISO(hojeISO(), -1);
}

function fimPeriodoPadraoISO() {
    return somarDiasISO(hojeISO(), 90);
}

function configurarPeriodoPadraoLista() {
    const inicio = document.getElementById("consulta-inicio");
    const fim = document.getElementById("consulta-fim");
    if (inicio && !inicio.value) inicio.value = ontemISO();
    if (fim && !fim.value) fim.value = fimPeriodoPadraoISO();
}

function cpfNumeros(valor) {
    return String(valor || "").replace(/\D/g, "");
}

function cpfFormatado(cpf) {
    const n = cpfNumeros(cpf);
    return n.length === 11 ? `${n.slice(0, 3)}.${n.slice(3, 6)}.${n.slice(6, 9)}-${n.slice(9)}` : String(cpf || "");
}

function protocoloNormalizado(valor) {
    return String(valor || "").trim().toUpperCase();
}

function ordenarAgendamentosCache() {
    agendamentosCache.sort((a, b) => {
        const da = `${a.dados.dataISO || ""}_${a.dados.hora || ""}`;
        const dbb = `${b.dados.dataISO || ""}_${b.dados.hora || ""}`;
        return da.localeCompare(dbb);
    });
}

function deduplicarAgendamentos(lista) {
    const mapa = new Map();
    lista.forEach(ag => {
        if (ag && ag.id && !mapa.has(ag.id)) mapa.set(ag.id, ag);
    });
    return [...mapa.values()];
}

function dataHoraAtendimento(dados) {
    return `${dataBrISO(dados.dataISO)} ${dados.hora || ""}`.trim();
}

function semanaFimISO() {
    return somarDiasISO(hojeISO(), 6);
}

function bloqueioAtivo(dados) {
    return dados.bloqueioAtivo === true && (!dados.bloqueadoAte || dados.bloqueadoAte >= hojeISO());
}

function statusValor(dados) {
    const status = dados.status;
    if (status === "cancelado_cidadao" || status === "cancelado_camara") return "cancelado";
    return STATUS_LABELS[status] ? status : "agendado";
}

function statusLabel(status) {
    return STATUS_LABELS[status] || STATUS_LABELS.agendado;
}

function dataNascBR(valor) {
    return String(valor || "").split("-").reverse().join("/");
}

function textoBusca(ag) {
    const d = ag.dados;
    return [
        d.nome,
        d.cpf,
        cpfNumeros(d.cpf),
        d.telefone,
        cpfNumeros(d.telefone),
        d.email,
        d.protocolo,
        dataBrISO(d.dataISO),
        d.hora
    ].join(" ").toLowerCase();
}

function mostrarToast(mensagem, tipo = "sucesso", duracao = 4200) {
    const box = document.getElementById("toast-container");
    if (!box) return;
    const toast = document.createElement("div");
    const classeTipo = tipo === "erro" ? " erro" : (tipo === "aviso" ? " aviso" : "");
    const icone = tipo === "erro" ? "fa-circle-exclamation" : (tipo === "aviso" ? "fa-circle-info" : "fa-circle-check");
    toast.className = `toast-painel${classeTipo}`;
    toast.innerHTML = `<i class="fa-solid ${icone}"></i><span>${textoSeguro(mensagem)}</span>`;
    box.appendChild(toast);
    setTimeout(() => toast.remove(), duracao);
}

// Substitui os antigos alertas nativos: erro vira toast vermelho, informativo vira toast âmbar.
function avisoPainel(mensagem, tipo) {
    const texto = String(mensagem || "");
    const tipoFinal = tipo || (/^(erro|falha|n[aã]o foi|acesso negado)/i.test(texto.trim()) ? "erro" : "aviso");
    mostrarToast(texto, tipoFinal, 5600);
}

// Substitui as confirmações nativas por um modal com promessa (true = confirmou).
let confirmacaoResolver = null;
function confirmarPainel(mensagem, opcoes = {}) {
    return new Promise(resolve => {
        if (confirmacaoResolver) confirmacaoResolver(false);
        confirmacaoResolver = resolve;
        document.getElementById("confirmacao-titulo").innerHTML =
            `<i class="fa-solid fa-triangle-exclamation icone-alerta" aria-hidden="true"></i> ${textoSeguro(opcoes.titulo || "Confirmar ação")}`;
        document.getElementById("confirmacao-mensagem").textContent = mensagem;
        const ok = document.getElementById("btn-confirmacao-ok");
        ok.textContent = opcoes.textoConfirmar || "Confirmar";
        ok.classList.toggle("btn-perigo-solido", !!opcoes.perigo);
        // Em acao perigosa o foco comeca em "Voltar": um Enter distraido nao
        // registra falta nem cancela.
        abrirModalComFoco("modal-confirmacao", opcoes.perigo ? "btn-confirmacao-voltar" : "btn-confirmacao-ok");
    });
}
function resolverConfirmacao(valor) {
    fecharModalComFoco("modal-confirmacao");
    const resolver = confirmacaoResolver;
    confirmacaoResolver = null;
    if (resolver) resolver(valor);
}

// Modais: guardam quem os abriu e devolvem o foco ao fechar (WCAG 2.4.3).
const origemFocoModais = {};
function abrirModalComFoco(id, idFoco) {
    const modal = document.getElementById(id);
    if (!modal) return;
    if (modal.style.display !== "flex") origemFocoModais[id] = document.activeElement;
    modal.style.display = "flex";
    const alvo = (idFoco && document.getElementById(idFoco))
        || modal.querySelector("input:not([type=hidden]):not([disabled]), textarea, select, button");
    if (alvo) alvo.focus();
}
function fecharModalComFoco(id) {
    const modal = document.getElementById(id);
    if (!modal || modal.style.display !== "flex") return;
    modal.style.display = "none";
    const origem = origemFocoModais[id];
    origemFocoModais[id] = null;
    if (elementoFocavelVisivel(origem)) origem.focus();
    else {
        if (modal.contains(document.activeElement)) document.activeElement.blur();
        if (detalheAbertoId) focarDrawer();
    }
}

function elementoFocavelVisivel(el) {
    return !!el && el !== document.body && document.contains(el) && el.offsetParent !== null
        && !el.disabled && typeof el.focus === "function";
}

// Todos os modais fecham com Esc ou clique fora da caixa.
const FECHADORES_MODAIS = {
    "modal-manual": () => fecharModal(),
    "modal-remarcar": () => fecharRemarcacao(),
    "modal-lote-flexivel": () => fecharModalLoteFlex(),
    "modal-observacao": () => fecharObservacao(),
    "modal-atalhos": () => fecharAtalhos(),
    "modal-confirmacao": () => resolverConfirmacao(false)
};
Object.keys(FECHADORES_MODAIS).forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener("click", e => { if (e.target === el) FECHADORES_MODAIS[id](); });
});
// Esc fecha so a camada de cima: a confirmacao (ultima da lista) antes do
// modal que a chamou, e qualquer modal antes da gaveta de detalhes.
document.addEventListener("keydown", e => {
    if (e.key !== "Escape") return;
    const abertos = Object.keys(FECHADORES_MODAIS).filter(id => {
        const el = document.getElementById(id);
        return el && el.style.display === "flex";
    });
    if (abertos.length) {
        FECHADORES_MODAIS[abertos[abertos.length - 1]]();
        return;
    }
    if (menuPerfilAberto()) {
        fecharMenuPerfil(true);
        return;
    }
    if (detalheAbertoId) fecharDetalhes();
});

function destacarAtendimento(id) {
    ["row-ag-", "fila-ag-"].forEach(prefixo => {
        const el = document.getElementById(`${prefixo}${id}`);
        if (!el) return;
        el.classList.remove("linha-destaque");
        void el.offsetWidth;
        el.classList.add("linha-destaque");
    });
}

function aplicarVariaveisTemplate(template, dados) {
    const valores = {
        nome: dados.nome || "",
        data: dataBrISO(dados.dataISO),
        hora: dados.hora || "",
        protocolo: dados.protocolo || "não informado"
    };
    return String(template || TEMPLATE_LEMBRETE_PADRAO).replace(/\{(nome|data|hora|protocolo)\}/g, (_, chave) => valores[chave]);
}

function mensagemLembrete(d) {
    return aplicarVariaveisTemplate(templateLembrete, d);
}

async function salvarPreferenciasOperacionais() {
    if (!exigirAgendaGestaoCarregada()) return;
    const responsavel = document.getElementById("cfg-responsavel-posto").value.trim();
    const template = document.getElementById("cfg-template-lembrete").value.trim();
    if (responsavel.length < 3) return avisoPainel("Informe o nome do responsável do posto.");
    if (!template || template.length > 2500) return avisoPainel("Informe uma mensagem de lembrete válida.");
    responsavelPosto = responsavel;
    templateLembrete = template;
    try {
        await db.collection("configuracoes").doc("agenda").set({
            responsavelPosto,
            mensagemLembreteTemplate: templateLembrete,
            atualizado: new Date().toISOString()
        }, { merge: true });
        await registrarLog("agenda_salvar_preferencias", {});
        mostrarToast("Preferências operacionais salvas.");
    } catch (e) {
        mostrarToast("Erro ao salvar preferências.", "erro");
    }
}

function documentosComprovanteHTML(nascBR) {
    let fotoLI = '';
    if (nascBR && /^\d{2}\/\d{2}\/\d{4}$/.test(nascBR)) {
        const partes = nascBR.split("/");
        const dia = parseInt(partes[0], 10);
        const mes = parseInt(partes[1], 10);
        const ano = parseInt(partes[2], 10);

        const nascDate = new Date(ano, mes - 1, dia);
        const hoje = new Date();
        let idade = hoje.getFullYear() - nascDate.getFullYear();
        const m = hoje.getMonth() - nascDate.getMonth();
        if (m < 0 || (m === 0 && hoje.getDate() < nascDate.getDate())) {
            idade--;
        }
        if (idade < 3) {
            fotoLI = '<li style="color:#b45309; font-weight:bold;">ATENÇÃO: Por ser menor de 3 anos, além dos documentos acima, é OBRIGATÓRIO levar 1 foto 3x4 recente.</li>';
        }
    } else {
        fotoLI = '<li>Menores de 3 anos: além dos documentos acima, levar 1 foto 3x4 recente.</li>';
    }
    return `
        <ul>
            <li><strong>A certidão pode ser ORIGINAL, DIGITAL emitida pelo cartório ou CÓPIA AUTENTICADA, sem rasgos, rasuras ou alterações.</strong></li>
            <li>Certidão de nascimento, se solteiro, ou certidão de casamento, se casado.</li>
            <li>Se viúvo ou divorciado, a certidão de casamento deve estar averbada.</li>
            <li>Número do CPF: basta informá-lo; não é necessário apresentar cartão ou comprovante de inscrição.</li>
            <li>Comprovante de residência.</li>
            <li>Menores de 16 anos devem estar acompanhados do responsável legal com RG ou CNH. Quando o acompanhante não for o pai nem a mãe, é necessário também apresentar a documentação que comprove a representação ou a guarda.</li>
            ${fotoLI}
        </ul>
        <div class="aviso-taxa">${avisoTaxaHTML()}</div>
    `;
}

function linhaComprovante(rotulo, valor) {
    if (!valor) return "";
    return `<div class="linha"><span>${textoSeguro(rotulo)}</span><strong>${textoSeguro(valor)}</strong></div>`;
}

function emitirComprovantePDF(dados) {
    const dataBR = dados.dataBR || dataBrISO(dados.dataISO);
    const nascBR = dados.nascimentoBR || dataNascBR(dados.dataNasc);
    const protocolo = dados.protocolo || "Não informado";
    const janela = window.open("", "_blank");
    if (!janela) {
        avisoPainel("O navegador bloqueou a janela do comprovante. Permita pop-ups para emitir o PDF.");
        return false;
    }

    janela.document.write(`<!DOCTYPE html>
<html lang="pt-br">
<head>
    <meta charset="UTF-8">
    <title>Comprovante ${textoSeguro(protocolo)}</title>
    <style>
* { box-sizing: border-box; }
body { font-family: Arial, sans-serif; margin: 0; background: #f1f5f9; color: #0f172a; }
.pagina { max-width: 760px; margin: 24px auto; background: white; padding: 34px; border: 1px solid #e2e8f0; }
.topo { text-align: center; border-bottom: 3px solid #0056b3; padding-bottom: 18px; margin-bottom: 24px; }
.topo img { max-width: 190px; margin-bottom: 12px; }
h1 { margin: 0; font-size: 22px; color: #003d82; text-transform: uppercase; }
.sub { margin: 6px 0 0; color: #475569; font-size: 14px; }
.protocolo { margin: 22px 0; padding: 16px; text-align: center; border: 1px dashed #94a3b8; border-radius: 10px; }
.protocolo strong { display: block; font-size: 24px; color: #0056b3; margin-top: 4px; letter-spacing: 1px; }
.linha { display: flex; justify-content: space-between; gap: 18px; padding: 11px 0; border-bottom: 1px solid #e2e8f0; }
.linha span { color: #64748b; font-weight: 700; }
.linha strong { text-align: right; color: #0f172a; }
.box { margin-top: 24px; background: #fffbeb; border: 1px solid #fde68a; border-left: 5px solid #f59e0b; padding: 16px 18px; border-radius: 10px; }
.box h2 { margin: 0 0 8px; font-size: 16px; color: #92400e; }
.box ul { margin: 0; padding-left: 20px; line-height: 1.55; color: #78350f; }
.aviso-taxa { margin-top: 14px; padding: 12px 14px; background: white; border: 1px solid #f59e0b; border-radius: 8px; color: #78350f; line-height: 1.45; }
.aviso-taxa p { margin: 8px 0 0; }
.aviso-taxa p:first-child { margin-top: 0; }
.aviso-taxa a { color: #78350f; font-weight: bold; }
.rodape { margin-top: 26px; color: #64748b; font-size: 12px; text-align: center; }
.acoes { max-width: 760px; margin: 0 auto 24px; display: flex; justify-content: center; gap: 10px; }
button { border: none; border-radius: 8px; padding: 11px 18px; font-weight: 700; cursor: pointer; }
.imprimir { background: #0056b3; color: white; }
.fechar { background: #e2e8f0; color: #0f172a; }
@media print {
    body { background: white; }
    .pagina { margin: 0; max-width: none; border: none; }
    .acoes { display: none; }
}
    </style>
</head>
<body>
    <div class="pagina">
<div class="topo">
    <img src="/assets/header-logo.png" alt="Câmara Municipal de Itanhandu">
    <h1>Comprovante de Agendamento</h1>
    <p class="sub">Carteira de Identidade Nacional - CIN</p>
</div>
<div class="protocolo">Protocolo<strong>${textoSeguro(protocolo)}</strong></div>
${linhaComprovante("Nome", dados.nome)}
${linhaComprovante("Data", dataBR)}
${linhaComprovante("Horário", dados.hora)}
${linhaComprovante("CPF", dados.cpf)}
${linhaComprovante("Nascimento", nascBR)}
${linhaComprovante("Telefone", dados.telefone)}
${linhaComprovante("Local", "Câmara Municipal de Itanhandu")}
<div class="box">
    <h2>Documentos necessários</h2>
    ${documentosComprovanteHTML(nascBR)}
</div>
<div class="rodape">Comprovante emitido em ${new Date().toLocaleString("pt-BR")} pelo sistema de agendamento da Câmara Municipal de Itanhandu.</div>
    </div>
    <div class="acoes">
<button class="imprimir" id="acao-imprimir">Imprimir / Salvar em PDF</button>
<button class="fechar" id="acao-fechar">Fechar</button>
    </div>
</body>
</html>`);
    janela.document.close();
    prepararJanelaImpressao(janela, { autoImprimir: true });
    return true;
}

function emitirComprovanteDaLista(id) {
    const ag = buscarAgendamentoCache(id);
    if (!ag) return avisoPainel("Agendamento não encontrado na lista atual.");
    if (!emitirComprovantePDF(ag.dados)) return;
    registrarLog("emitir_comprovante", { agendamentoId: id, protocolo: ag.dados.protocolo || "" });
}

function emitirDeclaracaoComparecimentoPDF(dados) {
    const dataBR = dados.dataBR || dataBrISO(dados.dataISO);
    const nascBR = dados.nascimentoBR || dataNascBR(dados.dataNasc);
    const protocolo = dados.protocolo || "Nao informado";
    const emitidoEm = new Date().toLocaleString("pt-BR");
    const janela = window.open("", "_blank");
    if (!janela) {
        avisoPainel("O navegador bloqueou a janela da declaracao. Permita pop-ups para emitir o PDF.");
        return false;
    }

    janela.document.write(`<!DOCTYPE html>
<html lang="pt-br">
<head>
    <meta charset="UTF-8">
    <title>Declaracao de Comparecimento ${textoSeguro(protocolo)}</title>
    <style>
* { box-sizing: border-box; }
body { font-family: Arial, sans-serif; margin: 0; background: #f1f5f9; color: #0f172a; }
.pagina { max-width: 760px; min-height: 1040px; margin: 24px auto; background: white; padding: 46px 44px; border: 1px solid #e2e8f0; }
.topo { text-align: center; border-bottom: 3px solid #0056b3; padding-bottom: 18px; margin-bottom: 34px; }
.topo img { max-width: 190px; margin-bottom: 12px; }
h1 { margin: 0; font-size: 23px; color: #003d82; text-transform: uppercase; letter-spacing: 0.4px; }
.sub { margin: 7px 0 0; color: #475569; font-size: 14px; }
.dados { margin: 22px 0 28px; border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden; }
.linha { display: flex; justify-content: space-between; gap: 18px; padding: 11px 14px; border-bottom: 1px solid #e2e8f0; }
.linha:last-child { border-bottom: none; }
.linha span { color: #64748b; font-weight: 700; }
.linha strong { text-align: right; color: #0f172a; }
.texto-declaracao { margin: 36px 0; font-size: 16px; line-height: 1.85; text-align: justify; color: #111827; }
.texto-declaracao p { margin: 0 0 18px; }
.assinatura { margin: 72px auto 0; max-width: 360px; text-align: center; color: #334155; }
.assinatura .linha-assinatura { border-top: 1px solid #334155; padding-top: 9px; font-weight: 700; }
.rodape { margin-top: 42px; color: #64748b; font-size: 12px; text-align: center; line-height: 1.5; }
.acoes { max-width: 760px; margin: 0 auto 24px; display: flex; justify-content: center; gap: 10px; }
button { border: none; border-radius: 8px; padding: 11px 18px; font-weight: 700; cursor: pointer; }
.imprimir { background: #0056b3; color: white; }
.fechar { background: #e2e8f0; color: #0f172a; }
@page { size: A4; margin: 14mm; }
@media print {
    body { background: white; }
    .pagina { margin: 0; max-width: none; min-height: auto; border: none; padding: 0; }
    .acoes { display: none; }
}
    </style>
</head>
<body>
    <div class="pagina">
<div class="topo">
    <img src="/assets/header-logo.png" alt="Camara Municipal de Itanhandu">
    <h1>Declaracao de Comparecimento</h1>
    <p class="sub">Atendimento para emissao da Carteira de Identidade Nacional - CIN/RG</p>
</div>
<div class="dados">
    ${linhaComprovante("Nome", dados.nome)}
    ${linhaComprovante("CPF", dados.cpf)}
    ${linhaComprovante("Nascimento", nascBR)}
    ${linhaComprovante("Data do atendimento", dataBR)}
    ${linhaComprovante("Horario", dados.hora)}
    ${linhaComprovante("Protocolo", protocolo)}
</div>
<div class="texto-declaracao">
    <p>Declaramos, para os devidos fins, que <strong>${textoSeguro(dados.nome || "cidadao")}</strong>${dados.cpf ? `, inscrito(a) no CPF <strong>${textoSeguro(dados.cpf)}</strong>` : ""}, compareceu a <strong>Camara Municipal de Itanhandu</strong> no dia <strong>${textoSeguro(dataBR || "____/____/______")}</strong>${dados.hora ? `, as <strong>${textoSeguro(dados.hora)}</strong>` : ""}, para atendimento referente a emissao da Carteira de Identidade Nacional - CIN/RG.</p>
    <p>A presente declaracao e emitida a pedido do(a) interessado(a), para fins de comprovacao de comparecimento.</p>
</div>
<div class="assinatura">
    <div class="linha-assinatura">${textoSeguro(responsavelPosto)}</div>
    <div style="font-size:12px; margin-top:4px;">Identificador do Posto</div>
</div>
<div class="rodape">Declaracao emitida em ${textoSeguro(emitidoEm)} pelo sistema de agendamento da Camara Municipal de Itanhandu.</div>
    </div>
    <div class="acoes">
<button class="imprimir" id="acao-imprimir">Imprimir / Salvar em PDF</button>
<button class="fechar" id="acao-fechar">Fechar</button>
    </div>
</body>
</html>`);
    janela.document.close();
    prepararJanelaImpressao(janela, { autoImprimir: true });
    return true;
}

async function emitirDeclaracaoComparecimentoDaLista(id) {
    const ag = buscarAgendamentoCache(id);
    if (!ag) return avisoPainel("Agendamento nao encontrado na lista atual.");
    if (statusValor(ag.dados) !== "compareceu" && !(await confirmarPainel("Este atendimento ainda não está marcado como Compareceu. Deseja emitir a declaração mesmo assim?", { titulo: "Declaração de comparecimento", textoConfirmar: "Emitir declaração" }))) {
        return;
    }
    if (!emitirDeclaracaoComparecimentoPDF(ag.dados)) return;
    registrarLog("emitir_declaracao_comparecimento", { agendamentoId: id, protocolo: ag.dados.protocolo || "" });
}

async function registrarLog(acao, detalhes) {
    try {
        const log = {
            acao,
            detalhes: detalhes || {},
            adminEmail: auth.currentUser ? auth.currentUser.email : "",
            criadoEm: firebase.firestore.FieldValue.serverTimestamp(),
            criado: new Date().toISOString()
        };
        await db.collection("logs_admin").add(log);
        logsRecentes.unshift(log);
        logsRecentes = logsRecentes.slice(0, 20);
        renderLogsAdmin();
    } catch (e) {
        console.warn("Falha ao registrar log", e);
    }
}

function acaoLogLabel(acao) {
    return ({
        alterar_status: "Status atualizado",
        rg_pronto: "RG pronto (aviso WhatsApp)",
        rg_pronto_desfeito: "RG pronto desfeito",
        atualizar_observacao: "Observação atualizada",
        whatsapp_lembrete: "Lembrete WhatsApp",
        lembrete_lote: "Lembrete em lote",
        liberar_bloqueio: "Bloqueio liberado",
        cancelar_agendamento_painel: "Agendamento cancelado",
        remarcacao_painel: "Agendamento remarcado",
        agenda_adicionar_data: "Data adicionada",
        agenda_remover_data: "Data removida",
        agenda_automacao_semanal: "Automação semanal executada",
        agenda_salvar_automacao_semanal: "Automação semanal salva",
        agenda_salvar_horarios_semana: "Horários salvos",
        agenda_salvar_preferencias: "Preferências salvas",
        agenda_salvar_aviso_popup: "Pop-up de aviso salvo",
        agenda_desativar_aviso_popup: "Pop-up de aviso desativado",
        credencial_cadastrar: "Credencial cadastrada",
        credencial_pronta: "Credencial pronta",
        credencial_aviso_whatsapp: "Aviso WhatsApp credencial",
        credencial_entregue: "Credencial entregue",
        credencial_reabrir: "Credencial reaberta",
        credencial_remover: "Credencial removida",
        whatsapp_conversa_resposta: "Resposta pelo WhatsApp (painel)",
        whatsapp_conversa_devolvida: "Conversa devolvida ao robô"
    })[acao] || String(acao || "Ação administrativa").replace(/_/g, " ");
}

function logEhDeHoje(log) {
    if (!log.criado) return true;
    return new Date(log.criado).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }) === hojeISO();
}

function nomeCidadaoDoLog(log) {
    // Conversa do WhatsApp: o registro guarda so o final do numero.
    if (log.detalhes && typeof log.detalhes.conversa === "string" && log.detalhes.conversa) return log.detalhes.conversa;
    const id = log.agendamentoId || (log.detalhes && log.detalhes.agendamentoId) || "";
    const ag = buscarAgendamentoCache(id);
    return ag ? ag.dados.nome : (id ? `Registro ${id.slice(0, 8)}` : "Configuração do painel");
}

function renderLogsAdmin() {
    const box = document.getElementById("logs-lista");
    if (!box) return;
    const logs = logsRecentes.filter(logEhDeHoje).slice(0, 20);
    if (!logs.length) {
        box.innerHTML = '<span class="detalhe-pessoal">Nenhuma ação registrada hoje.</span>';
        return;
    }
    box.innerHTML = logs.map(log => {
        const hora = log.criado ? new Date(log.criado).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "--:--";
        return `<div class="log-item"><strong>${textoSeguro(hora)}</strong><span>${textoSeguro(acaoLogLabel(log.acao))}</span><span>${textoSeguro(nomeCidadaoDoLog(log))}</span><span>${textoSeguro(log.adminEmail || "sistema")}</span></div>`;
    }).join("");
}

async function carregarLogsAdmin() {
    const box = document.getElementById("logs-lista");
    if (box) box.innerHTML = '<span class="detalhe-pessoal"><i class="fa-solid fa-spinner fa-spin"></i> Carregando histórico...</span>';
    try {
        const listarLogs = functions.httpsCallable("listarLogsAdmin");
        const resposta = await listarLogs({ limite: 80 });
        logsRecentes = Array.isArray(resposta.data.logs) ? resposta.data.logs : [];
        renderLogsAdmin();
    } catch (e) {
        if (box) box.innerHTML = '<span class="detalhe-pessoal">Não foi possível carregar o histórico.</span>';
    }
}

auth.onAuthStateChanged(async user => {
    const splash = document.getElementById('boot-splash');
    if (user) {
        document.getElementById('login-screen').style.display='none';
        document.getElementById('painel-screen').style.display='none';
        if (splash) {
            splash.style.display = 'flex';
            const texto = splash.querySelector('span');
            if (texto) texto.textContent = 'Validando acesso administrativo...';
        }
        let cadastro = {};
        try {
            cadastro = await validarAdministradorAtivo(user) || {};
        } catch (e) {
            if (splash) splash.style.display = 'none';
            if (e && e.code === "email-nao-verificado") {
                // Continua logado: o envio da confirmacao precisa da sessao.
                // Sem o e-mail verificado as regras recusam qualquer dado.
                mostrarVerificacaoEmail(user);
                return;
            }
            if (await encerrarSessaoPorAcessoRevogado(e)) return;
            try { await auth.signOut(); } catch (erroLogout) { console.warn("Falha ao reiniciar login", erroLogout); }
            document.getElementById('login-screen').style.display='block';
            mostrarErroLogin("Não foi possível validar seu acesso agora. Verifique a conexão e tente entrar novamente.");
            return;
        }
        if (splash) splash.style.display = 'none';
        // conversas: false no cadastro tira so a aba das conversas do WhatsApp.
        // Fora da validacao de proposito: um defeito nesta aba nao pode
        // impedir ninguem de entrar no painel.
        try { aplicarAcessoConversas(cadastro.conversas !== false); } catch (erro) { console.warn("Aba de conversas indisponivel", erro); }
        esconderVerificacaoEmail();
        document.getElementById('login-screen').style.display='none';
        document.getElementById('painel-screen').style.display='block';
        resetarTimerInatividade();
        // Impede selecionar datas passadas no input de nova data.
        document.getElementById('cfg-data').min = hojeISO();
        document.getElementById('m-data').min = hojeISO();
        document.getElementById('remarcar-data').min = hojeISO();
        document.getElementById('cfg-publicar-em-data').min = agoraSaoPauloInput();
        document.getElementById('cfg-publicar-em-aviso').min = agoraSaoPauloInput();
        // popup-inicio e popup-fim ficam sem `min` de proposito: a
        // recepcao precisa poder reabrir um aviso antigo para
        // reaproveitar o texto, e a validacao de fim futuro esta em
        // salvarAvisoPopup.
        ["cfg-auto-semana-pausada", "cfg-auto-data-bloqueada", "cfg-auto-ferias-inicio", "cfg-auto-ferias-fim"].forEach(id => {
            document.getElementById(id).min = hojeISO();
        });
        configurarPeriodoPadraoLista();
        agendaGestaoCarregada = false;
        definirMutacoesAgendaHabilitadas(false);
        listaAgendamentosCarregada = false;
        totalAtendimentosCarregado = false;
        totalAtendimentosIndisponivel = false;
        relatoriosIniciados = false;
        metricasAberturaCarregadas = false;
        marcarIndicadoresHistoricosCarregando();
        preencherPerfil(user);
        diaFila = hojeISO();
        await carregarAgendaGestao();
        await listarAgendamentos();
        // Indicadores historicos e historico de acoes: so ao abrir Relatorios.
        atualizarEstadoConfigHub();
        mostrarVistaPainel("hoje");
        agendarAtualizacaoAutomatica();
    }
    else {
        if (splash) splash.style.display = 'none';
        geracaoConsultaAgendamentos++;
        carregamentoListaEmAndamento = false;
        atualizacaoDiasEmAndamento = false;
        clearInterval(timerAtualizacaoAutomatica);
        limparTelaDeConversas();
        agendaGestaoCarregada = false;
        definirMutacoesAgendaHabilitadas(false);
        esconderVerificacaoEmail();
        document.getElementById('login-screen').style.display='block';
        document.getElementById('painel-screen').style.display='none';
        document.title = "Recepção CIN — Câmara de Itanhandu";
    }
});

async function fazerLogin() {
    const email = document.getElementById("email").value.trim();
    const senha = document.getElementById("senha").value;
    const btn = document.getElementById("btn-login");
    const erroEl = document.getElementById("login-erro");
    erroEl.style.display = "none";
    if (!email || !senha) {
        erroEl.textContent = "Informe e-mail e senha para entrar.";
        erroEl.style.display = "block";
        return;
    }
    const htmlOriginal = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Entrando…';
    try {
        await auth.signInWithEmailAndPassword(email, senha);
    } catch (e) {
        const codigo = (e && e.code) || "";
        let msg;
        if (codigo === "auth/invalid-email") msg = "E-mail inválido. Confira o endereço digitado.";
        else if (["auth/user-not-found", "auth/wrong-password", "auth/invalid-credential", "auth/invalid-login-credentials"].includes(codigo)) msg = "E-mail ou senha incorretos.";
        else if (codigo === "auth/too-many-requests") msg = "Muitas tentativas seguidas. Aguarde alguns minutos e tente novamente.";
        else if (codigo === "auth/network-request-failed") msg = "Sem conexão com a internet. Verifique a rede e tente novamente.";
        else msg = "Não foi possível entrar. Tente novamente.";
        erroEl.textContent = msg;
        erroEl.style.display = "block";
    } finally {
        btn.disabled = false;
        btn.innerHTML = htmlOriginal;
    }
}
["email", "senha"].forEach(id => document.getElementById(id).addEventListener("keydown", e => {
    if (e.key === "Enter") fazerLogin();
}));
// Conta com senha certa mas e-mail ainda nao confirmado. A sessao fica aberta
// so para pedir e conferir a confirmacao; o banco recusa qualquer dado ate la.
function mostrarVerificacaoEmail(user) {
    document.getElementById('painel-screen').style.display = 'none';
    document.getElementById('login-screen').style.display = 'block';
    document.getElementById('login-screen').classList.add('aguardando-verificacao');
    document.getElementById('verificacao-email-endereco').textContent = String(user && user.email || "");
    document.getElementById('verificacao-email').style.display = 'block';
    document.getElementById('login-erro').style.display = 'none';
}

function esconderVerificacaoEmail() {
    document.getElementById('login-screen').classList.remove('aguardando-verificacao');
    document.getElementById('verificacao-email').style.display = 'none';
    document.getElementById('verificacao-email-status').textContent = "";
}

function statusVerificacaoEmail(mensagem) {
    document.getElementById('verificacao-email-status').textContent = mensagem;
}

async function enviarVerificacaoEmail() {
    const user = auth.currentUser;
    if (!user) return;
    const btn = document.getElementById('btn-enviar-verificacao');
    btn.disabled = true;
    try {
        await user.sendEmailVerification();
        statusVerificacaoEmail(`Enviamos o link para ${user.email}. Abra o e-mail, toque no link e depois volte aqui e toque em "Já confirmei". Confira também a caixa de spam.`);
    } catch (e) {
        const codigo = (e && e.code) || "";
        statusVerificacaoEmail(codigo === "auth/too-many-requests"
            ? "Já enviamos vários links há pouco. Aguarde alguns minutos antes de pedir outro."
            : "Não foi possível enviar o e-mail agora. Verifique a conexão e tente novamente.");
    } finally {
        btn.disabled = false;
    }
}

async function conferirEmailVerificado() {
    const user = auth.currentUser;
    if (!user) return;
    try {
        await user.reload();
        if (!auth.currentUser.emailVerified) {
            statusVerificacaoEmail("O e-mail ainda não aparece como confirmado. Toque no link recebido e tente de novo.");
            return;
        }
        // Token novo com email_verified: o antigo segue valendo por ate uma
        // hora e as regras continuariam recusando.
        await auth.currentUser.getIdToken(true);
        window.location.reload();
    } catch (e) {
        statusVerificacaoEmail("Não foi possível conferir agora. Verifique a conexão e tente novamente.");
    }
}

// Usada pelo Sair, pelo "Sair e entrar com outra conta" e pelas 8 h sem uso.
// Recarrega depois de sair: sem isso, os nomes, CPFs e telefones ja lidos
// continuariam na pagina escondida do computador da recepcao.
async function fazerLogout() {
    clearTimeout(timerAviso);
    clearTimeout(timerLogout);
    clearInterval(timerAtualizacaoAutomatica);
    removerAvisoSessao();
    try {
        await auth.signOut();
    } catch (e) {
        console.warn("Falha ao sair", e);
        avisoPainel("Não foi possível sair agora. Tente de novo.");
        return;
    }
    window.location.reload();
}

function abrirModal() {
    marcarErroManual([]);
    // Encaixe aberto na tela do dia ja vem com o dia que esta na tela.
    const campoData = document.getElementById("m-data");
    if (campoData && !campoData.value && vistaPainelAtual === "hoje" && diaFila >= hojeISO()) campoData.value = diaFila;
    abrirModalComFoco("modal-manual", "m-nome");
}
function fecharModal() { marcarErroManual([]); fecharModalComFoco("modal-manual"); }
function fecharRemarcacao() { fecharModalComFoco("modal-remarcar"); }
function fecharObservacao() { fecharModalComFoco("modal-observacao"); }

function abrirObservacao(id) {
    const ag = buscarAgendamentoCache(id);
    if (!ag) return avisoPainel("Agendamento não encontrado.");
    document.getElementById("observacao-id").value = id;
    document.getElementById("observacao-nome").value = ag.dados.nome || "";
    document.getElementById("observacao-texto").value = ag.dados.observacaoInterna || "";
    document.getElementById("observacao-meta").textContent = ag.dados.observacaoAtualizadaPor
        ? `Última atualização por ${ag.dados.observacaoAtualizadaPor}.`
        : "Sem observação registrada.";
    abrirModalComFoco("modal-observacao", "observacao-texto");
}

async function salvarObservacao() {
    const id = document.getElementById("observacao-id").value;
    const texto = document.getElementById("observacao-texto").value.trim();
    const ag = buscarAgendamentoCache(id);
    if (!ag) return avisoPainel("Agendamento não encontrado.");
    const btn = document.getElementById("btnSalvarObservacao");
    btn.disabled = true;
    try {
        const atualizarObservacao = functions.httpsCallable("atualizarObservacaoAdmin");
        await atualizarObservacao({ agendamentoId: id, observacaoInterna: texto });
        ag.dados.observacaoInterna = texto;
        ag.dados.observacaoAtualizadaPor = auth.currentUser ? auth.currentUser.email : "";
        ag.dados.observacaoAtualizadaEm = new Date().toISOString();
        fecharObservacao();
        renderTabelaAgendamentos();
        renderFilaHoje();
        mostrarToast("Observação interna salva.");
        carregarLogsAdmin();
    } catch (e) {
        mostrarToast("Erro ao salvar observação.", "erro");
    } finally {
        btn.disabled = false;
    }
}

function renderAgendaDatas() {
    const lista = document.getElementById("lista-datas-agenda");
    const acoes = document.getElementById("datas-encerradas-acoes");
    const hoje = hojeISO();
    const datasFuturas = agendaDias.filter(dataISO => dataISO >= hoje);
    const datasPassadas = agendaDias.filter(dataISO => dataISO < hoje);
    const datasVisiveis = mostrarDatasPassadas ? [...datasFuturas, ...datasPassadas] : datasFuturas;
    lista.innerHTML = "";
    if (acoes) acoes.innerHTML = "";
    if (!agendaDias.length) {
        lista.innerHTML = '<span style="color:#64748b; font-size:0.9rem;">Nenhuma data cadastrada.</span>';
        return;
    }
    if (!datasVisiveis.length) {
        lista.innerHTML = '<span style="color:#64748b; font-size:0.9rem;">Nenhuma data futura cadastrada.</span>';
    }
    datasVisiveis.forEach(dataISO => {
        const chip = document.createElement("span");
        chip.className = "chip-data" + (dataISO < hoje ? " passada" : "") + (estaProgramada(dataISO) ? " programada" : "");
        const label = document.createElement("span");
        label.textContent = dataBrISO(dataISO)
            + (dataISO < hoje ? " - encerrada" : "")
            + (agendaDatasAutomaticas.includes(dataISO) ? " - automática" : "")
            + (estaProgramada(dataISO) ? ` - libera ${dataHoraBr(agendaPublicacaoDatas[dataISO])}` : "");
        const btn = document.createElement("button");
        btn.type = "button";
        btn.title = "Remover data";
        btn.textContent = "x";
        btn.onclick = () => removerDataAgenda(dataISO);
        chip.appendChild(label);
        chip.appendChild(btn);
        lista.appendChild(chip);
    });
    if (acoes && datasPassadas.length) {
        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = "btn-toggle-datas";
        toggle.textContent = `${mostrarDatasPassadas ? "Ocultar" : "Mostrar"} datas encerradas (${datasPassadas.length})`;
        toggle.onclick = alternarDatasPassadasAgenda;
        acoes.appendChild(toggle);
    }
}

function alternarDatasPassadasAgenda() {
    mostrarDatasPassadas = !mostrarDatasPassadas;
    try {
        localStorage.setItem("cin_mostrar_datas_passadas", mostrarDatasPassadas ? "true" : "false");
    } catch (e) {}
    renderAgendaDatas();
}

async function carregarAgendaGestao() {
    const lista = document.getElementById("lista-datas-agenda");
    lista.innerHTML = '<span style="color:#64748b; font-size:0.9rem;">Carregando datas...</span>';
    agendaGestaoCarregada = false;
    definirMutacoesAgendaHabilitadas(false);
    try {
        const doc = await db.collection("configuracoes").doc("agenda").get({ source: "server" });
        const cfg = doc.exists ? doc.data() : {};
        agendaDias = ordenarDatas(Array.isArray(cfg.dias) ? cfg.dias : []);
        agendaHorarios = ordenarHorarios(cfg.horarios);
        agendaHorariosPorDiaSemana = normalizarHorariosSemana(cfg.horariosPorDiaSemana);
        agendaGradesAtendimento = normalizarGradesPainel(cfg.gradesAtendimento);
        agendaPublicacaoDatas = normalizarPublicacaoDatas(cfg.publicacaoDatas);
        agendaAutomacaoSemanal = normalizarAutomacaoPainel(cfg.automacaoSemanal);
        agendaDatasAutomaticas = ordenarDatas(Array.isArray(cfg.datasGeradasAutomaticamente) ? cfg.datasGeradasAutomaticamente : []);
        responsavelPosto = String(cfg.responsavelPosto || RESPONSAVEL_POSTO_PADRAO).trim();
        templateLembrete = String(cfg.mensagemLembreteTemplate || TEMPLATE_LEMBRETE_PADRAO);
        document.getElementById("cfg-responsavel-posto").value = responsavelPosto;
        document.getElementById("cfg-template-lembrete").value = templateLembrete;
        agendaAvisoPopup = cfg.avisoPopup && typeof cfg.avisoPopup === "object" && !Array.isArray(cfg.avisoPopup)
            ? cfg.avisoPopup
            : null;
        preencherFormularioAvisoPopup(agendaAvisoPopup);
        const avisoProgramado = cfg.avisoNovasVagasProgramado && typeof cfg.avisoNovasVagasProgramado === "object" ? cfg.avisoNovasVagasProgramado : null;
        agendaDataNovasVagas = String(cfg.dataNovasVagas || "");
        agendaAvisoNovasVagasProgramado = avisoProgramado ? { ...avisoProgramado } : null;
        const agora = agoraSaoPauloInput();
        document.getElementById("cfg-data-novas-vagas").value = dataConfigParaInput(
            avisoProgramado && avisoProgramado.publicarEm && avisoProgramado.publicarEm <= agora
                ? avisoProgramado.dataNovasVagas
                : cfg.dataNovasVagas
        );
        if (avisoProgramado && avisoProgramado.publicarEm && avisoProgramado.publicarEm > agora) {
            document.getElementById("cfg-data-novas-vagas").value = dataConfigParaInput(avisoProgramado.dataNovasVagas);
            document.getElementById("cfg-disponibilidade-aviso").value = "programar";
            document.getElementById("cfg-publicar-em-aviso").value = avisoProgramado.publicarEm;
        } else {
            document.getElementById("cfg-disponibilidade-aviso").value = "agora";
            document.getElementById("cfg-publicar-em-aviso").value = "";
        }
        alternarProgramacaoAviso();
        renderAgendaDatas();
        renderAutomacaoSemanal();
        edicaoGrade = null;
        renderGradeAtendimento();
        agendaGestaoCarregada = true;
        definirMutacoesAgendaHabilitadas(true);
        atualizarResumo();
    } catch (e) {
        definirMutacoesAgendaHabilitadas(false);
        if (await encerrarSessaoPorAcessoRevogado(e)) return;
        lista.innerHTML = '<span style="color:#dc2626; font-size:0.9rem;">Erro ao carregar a configuração.</span> <button type="button" class="btn btn-atualizar" data-acao="carregarAgendaGestao"><i class="fa-solid fa-rotate"></i> Tentar novamente</button>';
    }
}

async function salvarAgendaGestao(msg) {
    if (!exigirAgendaGestaoCarregada()) throw new Error("Configuracao da agenda ainda nao carregada.");
    agendaPublicacaoDatas = normalizarPublicacaoDatas(agendaPublicacaoDatas);
    Object.keys(agendaPublicacaoDatas).forEach(data => {
        if (!agendaDias.includes(data)) delete agendaPublicacaoDatas[data];
    });
    await gravarAgendaConfig({
        dias: agendaDias,
        horarios: agendaHorarios.length ? agendaHorarios : HORARIOS_PADRAO,
        horariosPorDiaSemana: agendaHorariosPorDiaSemana,
        publicacaoDatas: agendaPublicacaoDatas,
        automacaoSemanal: agendaAutomacaoSemanal,
        datasGeradasAutomaticamente: agendaDatasAutomaticas,
        atualizado: new Date().toISOString()
    });
    renderAgendaDatas();
    if (msg) avisoPainel(msg);
}

async function adicionarDataAgenda() {
    if (!exigirAgendaGestaoCarregada()) return;
    const input = document.getElementById("cfg-data");
    const data = input.value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return avisoPainel("Escolha uma data valida.");
    if (data < hojeISO()) return avisoPainel("Nao e possivel adicionar data que ja passou.");
    if (agendaDias.includes(data)) return avisoPainel("Esta data ja esta cadastrada.");
    const modo = document.getElementById("cfg-disponibilidade-data").value;
    const publicarEm = document.getElementById("cfg-publicar-em-data").value;
    if (modo === "programar") {
        if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(publicarEm)) return avisoPainel("Informe a data e hora de liberacao.");
        if (publicarEm <= agoraSaoPauloInput()) return avisoPainel("Escolha uma data e hora futura para liberar a data.");
        agendaPublicacaoDatas[data] = publicarEm;
    } else {
        delete agendaPublicacaoDatas[data];
    }
    agendaDias = ordenarDatas([...agendaDias, data]);
    input.value = "";
    try {
        await salvarAgendaGestao("Data adicionada.");
        document.getElementById("cfg-disponibilidade-data").value = "agora";
        document.getElementById("cfg-publicar-em-data").value = "";
        alternarProgramacaoData();
        registrarLog("agenda_adicionar_data", { dataISO: data, publicarEm: agendaPublicacaoDatas[data] || "agora" });
    }
    catch (e) { avisoPainel("Erro ao salvar data."); carregarAgendaGestao(); }
}

async function removerDataAgenda(data) {
    if (!exigirAgendaGestaoCarregada()) return;
    if (!(await confirmarPainel(`Remover a data ${dataBrISO(data)} da agenda?`, { titulo: "Remover data", perigo: true, textoConfirmar: "Remover" }))) return;
    agendaDias = agendaDias.filter(d => d !== data);
    delete agendaPublicacaoDatas[data];
    if (agendaDatasAutomaticas.includes(data)) {
        agendaDatasAutomaticas = agendaDatasAutomaticas.filter(d => d !== data);
        agendaAutomacaoSemanal.datasBloqueadas = [...new Set([...(agendaAutomacaoSemanal.datasBloqueadas || []), data])].sort();
    }
    try {
        await salvarAgendaGestao("Data removida.");
        renderAutomacaoSemanal();
        registrarLog("agenda_remover_data", { dataISO: data, bloqueadaNaAutomacao: agendaAutomacaoSemanal.datasBloqueadas.includes(data) });
    }
    catch (e) { avisoPainel("Erro ao remover data."); carregarAgendaGestao(); }
}

function abrirModalLoteFlex() {
    const inicio = document.getElementById("lote-flex-inicio");
    const fim = document.getElementById("lote-flex-fim");
    if (inicio) {
        inicio.min = hojeISO();
        inicio.value = "";
    }
    if (fim) {
        fim.min = hojeISO();
        fim.value = "";
    }
    document.getElementById("lote-flex-disp").value = "agora";
    document.getElementById("lote-flex-pub-data").value = "";
    alternarProgLoteFlex();
    document.getElementById("box-previa-lote").style.display = "none";
    document.getElementById("box-previa-lote").innerHTML = "";
    document.getElementById("modal-lote-flexivel").style.display = "flex";
}

function fecharModalLoteFlex() {
    document.getElementById("modal-lote-flexivel").style.display = "none";
}

function alternarProgLoteFlex() {
    const prog = document.getElementById("lote-flex-disp").value === "programar";
    document.getElementById("box-lote-flex-pub").style.display = prog ? "block" : "none";
}

function gerarPreviaLote() {
    const inicio = document.getElementById("lote-flex-inicio").value;
    const fim = document.getElementById("lote-flex-fim").value;
    const box = document.getElementById("box-previa-lote");

    if (!inicio || !fim) return avisoPainel("Informe a data inicial e a data final.");
    if (fim < inicio) return avisoPainel("A data final deve ser igual ou posterior a inicial.");

    box.innerHTML = "";
    let dataAtual = inicio;
    let qtd = 0;

    while (dataAtual <= fim) {
        const [ano, mes, dia] = dataAtual.split("-").map(Number);
        const diaSem = new Date(ano, mes - 1, dia).getDay();

        if (diaSem !== 0 && diaSem !== 6) {
            const label = document.createElement("label");
            label.className = "filtro-check lote-data-item";

            const checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.value = dataAtual;
            checkbox.className = "cb-data-previa";

            if (agendaDias.includes(dataAtual)) {
                checkbox.disabled = true;
                checkbox.checked = false;
                label.classList.add("data-existente");
                label.title = "Ja cadastrada na agenda";
            } else {
                checkbox.checked = true;
            }

            const nomesDias = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sab"];
            const texto = document.createElement("span");
            texto.textContent = `${nomesDias[diaSem]}, ${dataBrISO(dataAtual)}${checkbox.disabled ? " (ja cadastrada)" : ""}`;

            label.appendChild(checkbox);
            label.appendChild(texto);
            box.appendChild(label);
            qtd++;
        }
        dataAtual = somarDiasISO(dataAtual, 1);
    }

    box.style.display = qtd > 0 ? "grid" : "none";
    if (qtd === 0) avisoPainel("Nenhum dia util (segunda a sexta) encontrado neste periodo.");
}

async function salvarLoteFlexivel() {
    if (!exigirAgendaGestaoCarregada()) return;
    const checkboxes = document.querySelectorAll(".cb-data-previa:checked:not(:disabled)");
    const datasSelecionadas = Array.from(checkboxes).map(cb => cb.value);

    if (datasSelecionadas.length === 0) return avisoPainel("Nenhuma data nova foi selecionada.");

    const modo = document.getElementById("lote-flex-disp").value;
    const publicarEm = document.getElementById("lote-flex-pub-data").value;

    if (modo === "programar") {
        if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(publicarEm)) return avisoPainel("Informe a data e hora para liberacao.");
        if (publicarEm <= agoraSaoPauloInput()) return avisoPainel("Escolha uma data/hora futura para publicar.");
    }

    const btn = document.getElementById("btnSalvarLoteFlex");
    btn.disabled = true;
    btn.innerText = "Salvando...";

    try {
        datasSelecionadas.forEach(dataISO => {
            if (!agendaDias.includes(dataISO)) {
                agendaDias.push(dataISO);
                if (modo === "programar") {
                    agendaPublicacaoDatas[dataISO] = publicarEm;
                } else {
                    delete agendaPublicacaoDatas[dataISO];
                }
            }
        });

        agendaDias = ordenarDatas(agendaDias);
        await salvarAgendaGestao(`${datasSelecionadas.length} data(s) adicionada(s) com sucesso.`);
        registrarLog("agenda_adicionar_lote_flexivel", { qtd: datasSelecionadas.length, modo });
        fecharModalLoteFlex();
    } catch (e) {
        avisoPainel("Erro ao salvar multiplas datas.");
        carregarAgendaGestao();
    } finally {
        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> 2. Salvar Datas Marcadas';
    }
}

async function salvarAvisoNovasVagas() {
    if (!exigirAgendaGestaoCarregada()) return;
    const input = document.getElementById("cfg-data-novas-vagas");
    const data = input.value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return avisoPainel("Escolha uma data valida para o aviso.");
    const modo = document.getElementById("cfg-disponibilidade-aviso").value;
    const publicarEm = document.getElementById("cfg-publicar-em-aviso").value;
    const payload = { atualizado: new Date().toISOString() };
    if (modo === "programar") {
        if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(publicarEm)) return avisoPainel("Informe a data e hora para exibir o aviso.");
        if (publicarEm <= agoraSaoPauloInput()) return avisoPainel("Escolha uma data e hora futura para exibir o aviso.");
        payload.avisoNovasVagasProgramado = {
            dataNovasVagas: dataBrISO(data),
            publicarEm
        };
    } else {
        payload.dataNovasVagas = dataBrISO(data);
        payload.avisoNovasVagasProgramado = null;
    }
    try {
        await db.collection("configuracoes").doc("agenda").set(payload, { merge: true });
        if (payload.dataNovasVagas) agendaDataNovasVagas = payload.dataNovasVagas;
        agendaAvisoNovasVagasProgramado = payload.avisoNovasVagasProgramado || null;
        avisoPainel(modo === "programar" ? "Aviso de novas vagas programado." : "Aviso de novas vagas atualizado.");
        registrarLog("agenda_salvar_aviso_novas_vagas", {
            dataNovasVagas: dataBrISO(data),
            publicarEm: modo === "programar" ? publicarEm : "agora"
        });
    } catch (e) {
        avisoPainel("Erro ao salvar aviso.");
    }
}

function aguardar(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function consultarFirestoreServidorComRetentativa(consulta, tentativas = 3) {
    let ultimoErro = null;
    for (let tentativa = 1; tentativa <= tentativas; tentativa++) {
        try {
            // Nunca substitui a tela por um snapshot vazio do cache offline.
            return await consulta.get({ source: "server" });
        } catch (e) {
            ultimoErro = e;
            const codigo = String(e && e.code || "");
            if (codigo.includes("permission-denied") || codigo.includes("unauthenticated") || tentativa === tentativas) break;
            await aguardar(350 * (2 ** (tentativa - 1)));
        }
    }
    throw ultimoErro || new Error("Não foi possível consultar o servidor.");
}

function marcarFalhaAtualizacaoLista() {
    const horaAnterior = ultimaAtualizacaoLista
        ? ultimaAtualizacaoLista.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
        : "ainda não concluída";
    ["fila-atualizado", "lista-atualizado"].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        el.classList.add("falha");
        el.innerHTML = `<i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> Sem conexão; mantendo dados de ${textoSeguro(horaAnterior)}`;
    });
}

async function listarAgendamentos(opcoes = {}) {
    const silencioso = opcoes.silencioso === true;
    const preservarFiltros = opcoes.preservarFiltros === true;
    const corpo = document.getElementById("corpo-tabela");
    const tinhaDadosVisiveis = listaAgendamentosCarregada || agendamentosCache.length > 0;
    if (!silencioso && !tinhaDadosVisiveis) {
        corpo.innerHTML = linhaVaziaTabela("Carregando...", "carregando");
        listaAgendamentosCarregada = false;
    }
    configurarPeriodoPadraoLista();
    const inicio = document.getElementById("consulta-inicio").value || ontemISO();
    const fim = document.getElementById("consulta-fim").value || fimPeriodoPadraoISO();
    const info = document.getElementById("info-periodo-lista");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(inicio) || !/^\d{4}-\d{2}-\d{2}$/.test(fim)) {
        avisoPainel("Informe um período válido.");
        return;
    }
    if (fim < inicio) {
        avisoPainel("A data final precisa ser igual ou posterior à data inicial.");
        return;
    }
    const geracao = ++geracaoConsultaAgendamentos;
    carregamentoListaEmAndamento = true;
    try {
        const consulta = db.collection("dados_cidadaos")
            .where("dataISO", ">=", inicio)
            .where("dataISO", "<=", fim)
            .orderBy("dataISO")
            .limit(900);
        const snap = await consultarFirestoreServidorComRetentativa(consulta);
        if (geracao !== geracaoConsultaAgendamentos) return;
        agendamentosCache = snap.docs.map(doc => ({ id: doc.id, dados: doc.data() }));
        origemAgendamentosCache = "lista";
        ordenarAgendamentosCache();
        listaAgendamentosCarregada = true;
        if (!preservarFiltros) {
            filtroRapidoAtual = "";
            marcarFiltroRapidoVisual("");
        }
        if (info) {
            info.textContent = `Carregados ${agendamentosCache.length} agendamentos de ${dataBrISO(inicio)} até ${dataBrISO(fim)}.`
                + (snap.size >= 900 ? " Resultado limitado a 900 registros; reduza o período se faltar algo." : "");
        }
        atualizarResumo();
        renderTabelaAgendamentos();
        marcarAtualizacaoLista();
    } catch (e) {
        console.warn("Erro ao carregar lista", e);
        if (geracao !== geracaoConsultaAgendamentos) return;
        if (await encerrarSessaoPorAcessoRevogado(e)) return;
        marcarFalhaAtualizacaoLista();
        if (tinhaDadosVisiveis) {
            listaAgendamentosCarregada = true;
            atualizarResumo();
            renderTabelaAgendamentos();
            renderFilaHoje();
            if (!silencioso) avisoPainel("Falha de conexão. A lista anterior foi mantida e será atualizada automaticamente.");
        } else {
            corpo.innerHTML = linhaVaziaTabela("Sem conexão com o servidor. Tentando novamente...", "erro");
            if (!silencioso) avisoPainel("Falha de conexão. Tentaremos novamente automaticamente.");
            setTimeout(() => {
                if (auth.currentUser && !listaAgendamentosCarregada) {
                    listarAgendamentos({ silencioso: true, preservarFiltros: true });
                }
            }, 5000);
        }
    } finally {
        if (geracao === geracaoConsultaAgendamentos) carregamentoListaEmAndamento = false;
    }
}

function marcarIndicadoresHistoricosCarregando() {
    ["ind-total-cin", "ind-total-faltas", "ind-taxa-faltas", "ind-melhor-dia", "ind-media-dia"].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.textContent = "...";
    });
    ["ind-cin-mes-top", "ind-faltas-mes-top", "ind-melhor-dia-data"].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.textContent = "Carregando...";
    });
    const cinMes = document.getElementById("ind-cin-mes");
    const faltasMes = document.getElementById("ind-faltas-mes");
    if (cinMes) cinMes.innerHTML = '<span class="indicador-vazio">Carregando...</span>';
    if (faltasMes) faltasMes.innerHTML = '<span class="indicador-vazio">Carregando...</span>';
}

function marcarIndicadoresHistoricosIndisponiveis() {
    ["ind-total-cin", "ind-total-faltas", "ind-taxa-faltas", "ind-melhor-dia", "ind-media-dia"].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.textContent = "Indisponível";
    });
    ["ind-cin-mes-top", "ind-faltas-mes-top", "ind-melhor-dia-data"].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.textContent = "Histórico indisponível";
    });
    const cinMes = document.getElementById("ind-cin-mes");
    const faltasMes = document.getElementById("ind-faltas-mes");
    if (cinMes) cinMes.innerHTML = '<span class="indicador-vazio">Histórico indisponível. Tente recarregar o painel.</span>';
    if (faltasMes) faltasMes.innerHTML = '<span class="indicador-vazio">Histórico indisponível. Tente recarregar o painel.</span>';
}

function mesLabel(mes) {
    const partes = String(mes || "").split("-").map(Number);
    if (partes.length !== 2 || !partes[0] || !partes[1]) return mes;
    return new Date(partes[0], partes[1] - 1, 1).toLocaleDateString("pt-BR", { month: "short", year: "numeric" }).replace(".", "");
}

function contadorPorCampo(lista, obterCampo) {
    return lista.reduce((acc, item) => {
        const chave = obterCampo(item.dados || {});
        if (!chave) return acc;
        acc[chave] = (acc[chave] || 0) + 1;
        return acc;
    }, {});
}

function maiorEntrada(contagem) {
    return Object.entries(contagem).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] || null;
}

function renderSerieMensal(id, contagem) {
    const el = document.getElementById(id);
    if (!el) return;
    const entradas = Object.entries(contagem).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 12);
    if (!entradas.length) {
        el.innerHTML = '<span class="indicador-vazio">Sem registros.</span>';
        return;
    }
    const maior = Math.max(...entradas.map(([, total]) => total), 1);
    el.innerHTML = entradas.map(([mes, total]) => `
        <div class="linha-serie">
            <span>${textoSeguro(mesLabel(mes))}</span>
            <div class="barra-serie"><span style="width:${Math.max(6, Math.round((total / maior) * 100))}%"></span></div>
            <strong>${total}</strong>
        </div>
    `).join("");
}

function renderIndicadoresHistoricos() {
    const cin = estatisticasHistoricas.cin;
    const faltas = estatisticasHistoricas.faltas;
    const cinPorMes = contadorPorCampo(cin, d => /^\d{4}-\d{2}-\d{2}$/.test(String(d.dataISO || "")) ? d.dataISO.slice(0, 7) : "");
    const faltasPorMes = contadorPorCampo(faltas, d => /^\d{4}-\d{2}-\d{2}$/.test(String(d.dataISO || "")) ? d.dataISO.slice(0, 7) : "");
    const cinPorDia = contadorPorCampo(cin, d => /^\d{4}-\d{2}-\d{2}$/.test(String(d.dataISO || "")) ? d.dataISO : "");
    const melhorMesCin = maiorEntrada(cinPorMes);
    const piorMesFaltas = maiorEntrada(faltasPorMes);
    const melhorDia = maiorEntrada(cinPorDia);
    const totalBase = cin.length + faltas.length;
    const taxaFaltas = totalBase ? Math.round((faltas.length / totalBase) * 100) : 0;
    const diasComAtendimento = Object.keys(cinPorDia).length;
    const mediaDia = diasComAtendimento ? (cin.length / diasComAtendimento).toFixed(1).replace(".", ",") : "0";

    document.getElementById("ind-total-cin").textContent = cin.length;
    document.getElementById("ind-total-faltas").textContent = faltas.length;
    document.getElementById("ind-taxa-faltas").textContent = `${taxaFaltas}%`;
    document.getElementById("ind-melhor-dia").textContent = melhorDia ? melhorDia[1] : 0;
    document.getElementById("ind-media-dia").textContent = mediaDia;
    document.getElementById("ind-cin-mes-top").textContent = melhorMesCin ? `${mesLabel(melhorMesCin[0])}: ${melhorMesCin[1]}` : "Sem registros";
    document.getElementById("ind-faltas-mes-top").textContent = piorMesFaltas ? `${mesLabel(piorMesFaltas[0])}: ${piorMesFaltas[1]}` : "Sem registros";
    document.getElementById("ind-melhor-dia-data").textContent = melhorDia ? dataBrISO(melhorDia[0]) : "Sem registros";
    renderSerieMensal("ind-cin-mes", cinPorMes);
    renderSerieMensal("ind-faltas-mes", faltasPorMes);
}

// Cache diario dos indicadores historicos. A consulta original lia TODO o historico
// (compareceu + nao_compareceu, que cresce sem limite) a cada login/recarga. Os indicadores
// so usam dataISO, entao guardamos uma versao enxuta no navegador valida pelo dia corrente:
// a varredura completa roda no maximo 1x/dia/navegador, e mudancas de status feitas na sessao
// atualizam o cache na hora (atualizarEstatisticasLocalmente). Indicadores sao de tendencia,
// entao defasagem de ate 1 dia entre dispositivos diferentes e aceitavel.
const STATS_HIST_CACHE_KEY = "statsHistoricas_v1";

function persistirStatsHistoricas() {
    try {
        const enxugar = bucket => (estatisticasHistoricas[bucket] || []).map(ag => ({
            id: ag.id,
            dataISO: (ag.dados && ag.dados.dataISO) || ""
        }));
        localStorage.setItem(STATS_HIST_CACHE_KEY, JSON.stringify({
            dia: hojeISO(),
            cin: enxugar("cin"),
            faltas: enxugar("faltas")
        }));
    } catch (e) { /* localStorage indisponivel: segue sem cache */ }
}

function lerStatsHistoricasCache() {
    try {
        const bruto = localStorage.getItem(STATS_HIST_CACHE_KEY);
        if (!bruto) return null;
        const dados = JSON.parse(bruto);
        if (!dados || dados.dia !== hojeISO() || !Array.isArray(dados.cin) || !Array.isArray(dados.faltas)) return null;
        const hidratar = lista => lista.map(item => ({ id: item.id, dados: { dataISO: item.dataISO || "" } }));
        return { cin: hidratar(dados.cin), faltas: hidratar(dados.faltas) };
    } catch (e) {
        return null;
    }
}

async function carregarTotalAtendimentosRealizados() {
    const historicoAnteriorValido = totalAtendimentosCarregado && !totalAtendimentosIndisponivel;
    totalAtendimentosCarregado = false;
    totalAtendimentosIndisponivel = false;
    marcarIndicadoresHistoricosCarregando();

    const cache = lerStatsHistoricasCache();
    if (cache) {
        estatisticasHistoricas = cache;
        aplicarStatusPendentesHistorico();
        totalAtendimentosRealizados = estatisticasHistoricas.cin.length;
        totalAtendimentosCarregado = true;
        totalAtendimentosIndisponivel = false;
        renderIndicadoresHistoricos();
        atualizarResumo();
        return;
    }

    try {
        const [cinSnap, faltasSnap] = await Promise.all([
            db.collection("dados_cidadaos").where("status", "==", "compareceu").get(),
            db.collection("dados_cidadaos").where("status", "==", "nao_compareceu").get()
        ]);
        estatisticasHistoricas = {
            cin: cinSnap.docs.map(doc => ({ id: doc.id, dados: doc.data() })),
            faltas: faltasSnap.docs.map(doc => ({ id: doc.id, dados: doc.data() }))
        };
        // A leitura e do servidor e ja traz as mudancas; aplicar de novo e
        // inocuo (mesmo id sai e entra) e esvazia a fila.
        aplicarStatusPendentesHistorico();
        totalAtendimentosRealizados = estatisticasHistoricas.cin.length;
        totalAtendimentosCarregado = true;
        totalAtendimentosIndisponivel = false;
        persistirStatsHistoricas();
        renderIndicadoresHistoricos();
        atualizarResumo();
    } catch (e) {
        console.warn("Erro ao carregar total historico de atendimentos realizados", e);
        if (await encerrarSessaoPorAcessoRevogado(e)) return;
        if (historicoAnteriorValido) {
            totalAtendimentosRealizados = estatisticasHistoricas.cin.length;
            totalAtendimentosCarregado = true;
            renderIndicadoresHistoricos();
            atualizarResumo();
            return;
        }
        totalAtendimentosRealizados = null;
        totalAtendimentosCarregado = false;
        totalAtendimentosIndisponivel = true;
        atualizarResumo();
        marcarIndicadoresHistoricosIndisponiveis();
    }
}

// Com os relatorios sob demanda, o historico pode ainda nao ter sido lido
// quando a recepcao muda um status. A mudanca fica guardada aqui e entra nos
// indicadores quando eles carregarem (inclusive pelo cache diario do
// navegador, que nao a conhece).
const statusPendentesHistorico = new Map();

function moverNoHistorico(id, novoStatus, dadosAtualizados) {
    ["cin", "faltas"].forEach(bucket => {
        estatisticasHistoricas[bucket] = estatisticasHistoricas[bucket].filter(ag => ag.id !== id);
    });
    if (novoStatus === "compareceu") {
        estatisticasHistoricas.cin.push({ id, dados: dadosAtualizados });
    } else if (novoStatus === "nao_compareceu") {
        estatisticasHistoricas.faltas.push({ id, dados: dadosAtualizados });
    }
}

function aplicarStatusPendentesHistorico() {
    if (!statusPendentesHistorico.size) return;
    statusPendentesHistorico.forEach(({ novoStatus, dados }, id) => moverNoHistorico(id, novoStatus, dados));
    statusPendentesHistorico.clear();
    totalAtendimentosRealizados = estatisticasHistoricas.cin.length;
    persistirStatsHistoricas();
}

function atualizarEstatisticasLocalmente(id, novoStatus, dadosAtualizados) {
    if (!totalAtendimentosCarregado) {
        statusPendentesHistorico.set(id, { novoStatus, dados: dadosAtualizados });
        atualizarResumo();
        return;
    }
    moverNoHistorico(id, novoStatus, dadosAtualizados);
    totalAtendimentosRealizados = estatisticasHistoricas.cin.length;
    persistirStatsHistoricas();
    renderIndicadoresHistoricos();
    atualizarResumo();
}

async function buscarHistoricoAgendamento() {
    const termo = document.getElementById("filtro-busca").value.trim();
    const cpf = cpfNumeros(termo);
    const protocolo = protocoloNormalizado(termo);
    const corpo = document.getElementById("corpo-tabela");
    const info = document.getElementById("info-periodo-lista");
    if (cpf.length !== 11 && protocolo.length < 6) {
        avisoPainel("Digite um CPF completo ou protocolo no campo Buscar.");
        return;
    }
    const geracao = ++geracaoConsultaAgendamentos;
    carregamentoListaEmAndamento = false;
    corpo.innerHTML = linhaVaziaTabela("Buscando histórico...", "carregando");
    try {
        const consultas = [];
        if (cpf.length === 11) {
            consultas.push(consultarFirestoreServidorComRetentativa(db.collection("dados_cidadaos").where("cpf", "==", cpfFormatado(cpf)).limit(20)));
            consultas.push(consultarFirestoreServidorComRetentativa(db.collection("dados_cidadaos").where("cpf", "==", cpf).limit(20)));
            consultas.push(consultarFirestoreServidorComRetentativa(db.collection("dados_cidadaos").where("bloqueioCpf", "==", cpf).limit(20)));
        } else {
            consultas.push(consultarFirestoreServidorComRetentativa(db.collection("dados_cidadaos").where("protocolo", "==", protocolo).limit(20)));
        }
        const snaps = await Promise.all(consultas);
        if (geracao !== geracaoConsultaAgendamentos) return;
        agendamentosCache = deduplicarAgendamentos(snaps.flatMap(snap => snap.docs.map(doc => ({ id: doc.id, dados: doc.data() }))));
        origemAgendamentosCache = "historico";
        ordenarAgendamentosCache();
        filtroRapidoAtual = "";
        marcarFiltroRapidoVisual("");
        document.getElementById("filtro-futuros").checked = false;
        if (info) info.textContent = `Busca histórica retornou ${agendamentosCache.length} registro(s) para ${cpf.length === 11 ? cpfFormatado(cpf) : protocolo}.`;
        atualizarResumo();
        renderTabelaAgendamentos();
    } catch (e) {
        console.error("Erro na busca histórica", e);
        if (geracao !== geracaoConsultaAgendamentos) return;
        renderTabelaAgendamentos();
        marcarFalhaAtualizacaoLista();
        avisoPainel("Erro ao buscar histórico.");
    }
}

async function carregarBloqueadosAtivos() {
    const corpo = document.getElementById("corpo-tabela");
    const info = document.getElementById("info-periodo-lista");
    const geracao = ++geracaoConsultaAgendamentos;
    carregamentoListaEmAndamento = false;
    corpo.innerHTML = linhaVaziaTabela("Carregando bloqueios...", "carregando");
    try {
        const consulta = db.collection("dados_cidadaos")
            .where("bloqueioAtivo", "==", true)
            .limit(500);
        const snap = await consultarFirestoreServidorComRetentativa(consulta);
        if (geracao !== geracaoConsultaAgendamentos) return;
        agendamentosCache = snap.docs
            .map(doc => ({ id: doc.id, dados: doc.data() }))
            .filter(ag => bloqueioAtivo(ag.dados));
        origemAgendamentosCache = "bloqueados";
        ordenarAgendamentosCache();
        filtroRapidoAtual = "bloqueados";
        document.getElementById("filtro-futuros").checked = false;
        marcarFiltroRapidoVisual("bloqueados");
        if (info) info.textContent = `Carregados ${agendamentosCache.length} CPF(s) com bloqueio ativo.`;
        atualizarResumo();
        renderTabelaAgendamentos();
    } catch (e) {
        console.error("Erro ao carregar bloqueios", e);
        if (geracao !== geracaoConsultaAgendamentos) return;
        renderTabelaAgendamentos();
        marcarFalhaAtualizacaoLista();
        avisoPainel("Erro ao carregar bloqueios.");
    }
}

// Lista independente do periodo carregado: quem foi atendido mas nao conseguiu fazer o RG
// na hora fica aqui ate ser marcado como compareceu (ou outro status) num retorno.
async function carregarRetornosPendentes() {
    const corpo = document.getElementById("corpo-tabela");
    const info = document.getElementById("info-periodo-lista");
    const geracao = ++geracaoConsultaAgendamentos;
    carregamentoListaEmAndamento = false;
    corpo.innerHTML = linhaVaziaTabela("Carregando lista de retorno...", "carregando");
    try {
        const consulta = db.collection("dados_cidadaos")
            .where("status", "==", "vai_voltar")
            .limit(500);
        const snap = await consultarFirestoreServidorComRetentativa(consulta);
        if (geracao !== geracaoConsultaAgendamentos) return;
        agendamentosCache = snap.docs.map(doc => ({ id: doc.id, dados: doc.data() }));
        origemAgendamentosCache = "retornos";
        ordenarAgendamentosCache();
        filtroRapidoAtual = "retornos";
        document.getElementById("filtro-data").value = "";
        document.getElementById("filtro-status").value = "";
        document.getElementById("filtro-futuros").checked = false;
        marcarFiltroRapidoVisual("retornos");
        if (info) info.textContent = `${agendamentosCache.length} cidadão(s) marcado(s) para voltar depois.`;
        renderTabelaAgendamentos();
    } catch (e) {
        console.error("Erro ao carregar lista de retorno", e);
        if (geracao !== geracaoConsultaAgendamentos) return;
        renderTabelaAgendamentos();
        marcarFalhaAtualizacaoLista();
        avisoPainel("Erro ao carregar a lista de quem vai voltar depois.");
    }
}

function atualizarResumo() {
    if (!agendaGestaoCarregada || !listaAgendamentosCarregada) return;
    // Busca historica, bloqueados e retornos nao representam o periodo: os
    // contadores e o titulo da aba ficam com os numeros do periodo carregado.
    if (origemAgendamentosCache !== "lista") {
        renderFilaHoje();
        return;
    }
    const hoje = hojeISO();
    const amanha = amanhaISO();
    const ativos = agendamentosCache.filter(ag => statusValor(ag.dados) !== "cancelado");
    const totalHoje = ativos.filter(ag => ag.dados.dataISO === hoje).length;
    const totalAmanha = ativos.filter(ag => ag.dados.dataISO === amanha).length;
    // diasAtivos ja filtra apenas datas >= hojeISO(), entao o KPI de vagas restantes ignora datas encerradas.
    const diasAtivos = agendaDias.filter(d => d >= hoje);
    // Um horario pode ter mais de uma vaga: soma as vagas da grade de cada data.
    const vagasLivresDoDia = data => gradeDetalhadaParaDataPainel(data).reduce((total, item) => {
        const ocupadas = ativos.filter(ag => !ag.dados.insercaoManual && ag.dados.dataISO === data && ag.dados.hora === item.hora).length;
        return total + Math.max(0, item.vagas - ocupadas);
    }, 0);
    const vagasRestantes = diasAtivos.reduce((total, data) => total + vagasLivresDoDia(data), 0);
    const lotadas = diasAtivos.filter(data => vagasDaData(data) > 0 && vagasLivresDoDia(data) === 0).length;
    document.getElementById("kpi-hoje").textContent = totalHoje;
    document.getElementById("kpi-amanha").textContent = totalAmanha;
    document.getElementById("kpi-vagas").textContent = vagasRestantes;
    document.getElementById("kpi-lotadas").textContent = lotadas;
    atualizarTituloPainel(totalHoje, ativos.filter(ag => ag.dados.dataISO === hoje && statusValor(ag.dados) === "nao_compareceu").length);
    renderFilaHoje();
}

function atualizarTituloPainel(totalHoje = 0, faltasHoje = 0) {
    document.title = `(${totalHoje} hoje | ${faltasHoje} faltaram) — Recepção CIN`;
}

// ---- Atendimentos do dia ------------------------------------------------
// A tela principal do painel. Le so o que ja esta em agendamentosCache (o
// periodo carregado em Agendamentos, de ontem em diante por padrao): trocar
// de dia, filtrar ou buscar nao faz nenhuma leitura nova no Firestore.

// Selo de situacao: icone + texto, para nao depender so da cor.
const ICONES_STATUS = {
    agendado: "fa-clock",
    remarcado: "fa-calendar-check",
    compareceu: "fa-circle-check",
    vai_voltar: "fa-arrow-rotate-left",
    nao_compareceu: "fa-circle-xmark",
    cancelado: "fa-ban"
};

function seloStatus(status, title) {
    const st = STATUS_LABELS[status] ? status : "agendado";
    const dica = title ? ` title="${textoSeguro(title)}"` : "";
    return `<span class="badge-status st-${st}"${dica}><i class="fa-solid ${ICONES_STATUS[st]}" aria-hidden="true"></i> ${textoSeguro(statusLabel(st))}</span>`;
}

function iconeWhatsApp() {
    return '<svg class="icone-marca" aria-hidden="true"><use href="#ico-whatsapp"></use></svg>';
}

function linhaVaziaTabela(mensagem, tipo, colunas = 4, extra = "") {
    const icone = tipo === "carregando"
        ? '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>'
        : (tipo === "erro" ? '<i class="fa-solid fa-wifi" aria-hidden="true"></i>' : '<i class="fa-solid fa-inbox" aria-hidden="true"></i>');
    return `<tr><td colspan="${colunas}" class="td-vazio">${icone}<strong>${textoSeguro(mensagem)}</strong>${extra}</td></tr>`;
}

// Dia exibido na tela do dia. Navega so dentro do periodo ja carregado.
let diaFila = "";
let filtroSituacaoFila = "todos";

function diaFilaAtual() {
    if (!diaFila) diaFila = hojeISO();
    return diaFila;
}

function limitesPeriodoCarregado() {
    const inicio = (document.getElementById("consulta-inicio") || {}).value || ontemISO();
    const fim = (document.getElementById("consulta-fim") || {}).value || fimPeriodoPadraoISO();
    return { inicio, fim };
}

function mudarDiaFila(passo) {
    const hoje = hojeISO();
    const { inicio, fim } = limitesPeriodoCarregado();
    const alvo = passo === 0 ? hoje : somarDiasISO(diaFilaAtual(), passo);
    if (alvo < inicio || alvo > fim) {
        avisoPainel(`Esse dia está fora do período carregado (${dataBrISO(inicio)} a ${dataBrISO(fim)}). Use Agendamentos para outro período.`);
        return;
    }
    diaFila = alvo;
    filtroSituacaoFila = "todos";
    renderFilaHoje();
}

function situacaoFila(status) {
    return ["agendado", "remarcado"].includes(status) ? "aguardando" : status;
}

// Proximo a ser chamado: o primeiro ainda aguardando cujo horario nao passou
// ha mais de 20 minutos (quem chega um pouco atrasado continua sendo o
// proximo).
const TOLERANCIA_PROXIMO_MIN = 20;
function horarioMaisProximoHoje(lista) {
    const agora = agoraSaoPauloInput().slice(11, 16);
    const [h, m] = agora.split(":").map(Number);
    const limiteMin = Math.max(0, h * 60 + m - TOLERANCIA_PROXIMO_MIN);
    const limite = `${String(Math.floor(limiteMin / 60)).padStart(2, "0")}:${String(limiteMin % 60).padStart(2, "0")}`;
    return lista
        .filter(ag => ["agendado", "remarcado"].includes(statusValor(ag.dados)) && String(ag.dados.hora || "") >= limite)
        .sort((a, b) => String(a.dados.hora || "").localeCompare(String(b.dados.hora || "")))[0] || null;
}

function minutosAte(hora) {
    const agora = agoraSaoPauloInput().slice(11, 16);
    const paraMin = valor => { const [h, m] = String(valor || "").split(":").map(Number); return (h || 0) * 60 + (m || 0); };
    return paraMin(hora) - paraMin(agora);
}

function textoRelativoHorario(hora) {
    const diff = minutosAte(hora);
    if (diff > 59) return `em ${Math.floor(diff / 60)} h ${diff % 60 ? `${diff % 60} min` : ""}`.trim();
    if (diff > 0) return `em ${diff} min`;
    if (diff === 0) return "agora";
    return `${-diff} min de atraso`;
}

// Botoes de situacao com verbo. "Compareceu" e "Faltou" aparecem so para quem
// ainda aguarda; quem vai voltar depois so precisa do atalho de conclusao.
function acoesStatusDiretas(ag, opcoes = {}) {
    const status = statusValor(ag.dados);
    const id = textoSeguro(ag.id);
    const nome = textoSeguro(ag.dados.nome || "cidadão");
    const botao = (classe, statusNovo, icone, rotulo, rotuloCurto) => `<button type="button" class="btn-situacao ${classe}" data-acao="alterar-status" data-id="${id}" data-status="${statusNovo}" aria-label="${rotulo}: ${nome}"><i class="fa-solid ${icone}" aria-hidden="true"></i> ${rotuloCurto ? `<span class="rotulo-longo">${rotulo}</span>` : rotulo}</button>`;
    if (status === "vai_voltar") {
        return botao("s-compareceu", "compareceu", "fa-check", "Voltou e foi atendido");
    }
    if (!["agendado", "remarcado"].includes(status)) return "";
    const curto = opcoes.curto === true;
    return [
        botao("s-compareceu", "compareceu", "fa-check", "Compareceu"),
        curto ? botao("s-voltar", "vai_voltar", "fa-arrow-rotate-left", "Volta depois", true) : botao("s-voltar", "vai_voltar", "fa-arrow-rotate-left", "Volta depois"),
        curto ? botao("s-falta", "nao_compareceu", "fa-user-xmark", "Faltou", true) : botao("s-falta", "nao_compareceu", "fa-user-xmark", "Faltou")
    ].join("");
}

function botaoDetalhes(ag) {
    return `<button type="button" class="btn btn-fantasma btn-sm btn-icone btn-detalhes" data-acao="abrir-detalhes" data-id="${textoSeguro(ag.id)}" aria-label="Detalhes de ${textoSeguro(ag.dados.nome || "cidadão")}" title="Detalhes"><i class="fa-solid fa-chevron-right" aria-hidden="true"></i></button>`;
}

// Nome (abre os detalhes) + protocolo + etiquetas. Sem CPF, telefone ou
// e-mail na lista: esses ficam nos detalhes, um clique adiante.
function celulaCidadao(ag, opcoes = {}) {
    const d = ag.dados;
    const etiquetas = [];
    if (opcoes.atrasado) etiquetas.push('<span class="etiqueta atraso"><i class="fa-solid fa-hourglass-half" aria-hidden="true"></i> Atrasado</span>');
    if (d.insercaoManual) etiquetas.push('<span class="etiqueta">Manual</span>');
    if (d.observacaoInterna) etiquetas.push('<span class="etiqueta nota" title="Tem observação interna"><i class="fa-solid fa-note-sticky" aria-hidden="true"></i> Nota</span>');
    if (bloqueioAtivo(d)) etiquetas.push(`<span class="etiqueta alerta"><i class="fa-solid fa-lock" aria-hidden="true"></i> Bloqueado até ${textoSeguro(dataBrISO(d.bloqueadoAte))}</span>`);
    return `
        <button type="button" class="ld-nome" data-acao="abrir-detalhes" data-id="${textoSeguro(ag.id)}">${textoSeguro(d.nome || d.bloqueioNome || "Sem nome")}</button>
        <div class="ld-meta"><span class="protocolo">${textoSeguro(d.protocolo || "sem protocolo")}</span>${etiquetas.join("")}</div>`;
}

function renderResumoDia(contagens) {
    const box = document.getElementById("resumo-dia");
    if (!box) return;
    const chips = [
        ["todos", "Todos", "", contagens.todos],
        ["aguardando", "Aguardando", "fa-clock c-aguardando", contagens.aguardando],
        ["compareceu", "Compareceram", "fa-circle-check c-compareceu", contagens.compareceu],
        ["vai_voltar", "Voltam depois", "fa-arrow-rotate-left c-vai_voltar", contagens.vai_voltar],
        ["nao_compareceu", "Faltaram", "fa-circle-xmark c-nao_compareceu", contagens.nao_compareceu]
    ];
    if (contagens.cancelado) chips.push(["cancelado", "Cancelados", "fa-ban c-cancelado", contagens.cancelado]);
    box.innerHTML = chips.map(([chave, rotulo, icone, total]) => `
        <button type="button" class="chip-situacao" data-acao="filtro-situacao" data-situacao="${chave}" aria-pressed="${filtroSituacaoFila === chave ? "true" : "false"}">
            ${icone ? `<i class="fa-solid ${icone}" aria-hidden="true"></i>` : ""}${rotulo} <b>${total}</b>
        </button>`).join("");
}

function renderProximoAtendimento(proximo) {
    const box = document.getElementById("fila-proximo");
    if (!box) return;
    if (!proximo) {
        box.innerHTML = "";
        return;
    }
    const d = proximo.dados;
    box.innerHTML = `
        <section class="proximo" aria-label="Próximo atendimento">
            <div class="proximo-quando">
                <span class="proximo-rotulo">Próximo</span>
                <span class="proximo-hora">${textoSeguro(d.hora || "--:--")}</span>
                <span class="proximo-relativo">${textoSeguro(textoRelativoHorario(d.hora))}</span>
            </div>
            <div class="proximo-pessoa">${celulaCidadao(proximo)}</div>
            <div class="proximo-acoes">${acoesStatusDiretas(proximo)}</div>
        </section>`;
}

function renderAvisoFila() {
    const box = document.getElementById("fila-aviso");
    if (!box) return false;
    // Busca historica, bloqueados e retornos trocam o cache inteiro: a lista
    // do dia ficaria com so uma fatia, sem avisar. Melhor dizer e oferecer a
    // volta ao periodo.
    if (listaAgendamentosCarregada && origemAgendamentosCache !== "lista") {
        box.innerHTML = `<div class="aviso-lista" role="status"><span><i class="fa-solid fa-circle-info" aria-hidden="true"></i> Agendamentos está mostrando uma busca específica, então esta lista ficou incompleta.</span><button type="button" class="btn btn-secundario btn-sm" data-acao="listarAgendamentos">Recarregar o período</button></div>`;
        return true;
    }
    box.innerHTML = "";
    return false;
}

function renderFilaHoje() {
    const corpo = document.getElementById("fila-hoje-corpo");
    if (!corpo) return;
    const hoje = hojeISO();
    const dia = diaFilaAtual();
    const ehHoje = dia === hoje;
    const busca = String(document.getElementById("busca-fila-hoje").value || "").trim().toLowerCase();
    const doDia = agendamentosCache
        .filter(ag => ag.dados.dataISO === dia)
        .sort((a, b) => String(a.dados.hora || "").localeCompare(String(b.dados.hora || "")));
    const contagens = { todos: 0, aguardando: 0, compareceu: 0, vai_voltar: 0, nao_compareceu: 0, cancelado: 0 };
    doDia.forEach(ag => {
        const situacao = situacaoFila(statusValor(ag.dados));
        contagens[situacao] = (contagens[situacao] || 0) + 1;
        if (situacao !== "cancelado") contagens.todos++;
    });
    if (filtroSituacaoFila === "cancelado" && !contagens.cancelado) filtroSituacaoFila = "todos";

    atualizarCabecalhoFila(contagens.todos, contagens.compareceu, contagens.nao_compareceu, contagens.vai_voltar);
    renderResumoDia(contagens);
    const avisoAtivo = renderAvisoFila();

    const ativos = doDia.filter(ag => statusValor(ag.dados) !== "cancelado");
    const proximo = ehHoje && !avisoAtivo ? horarioMaisProximoHoje(ativos) : null;
    renderProximoAtendimento(filtroSituacaoFila === "todos" || filtroSituacaoFila === "aguardando" ? proximo : null);

    const filtrados = doDia.filter(ag => {
        const situacao = situacaoFila(statusValor(ag.dados));
        if (filtroSituacaoFila === "todos" ? situacao === "cancelado" : situacao !== filtroSituacaoFila) return false;
        return !busca || textoBusca(ag).includes(busca);
    });

    const legenda = document.getElementById("fila-legenda");
    if (legenda) legenda.textContent = `Atendimentos de ${dataBrISO(dia)}: ${filtrados.length} exibido(s)`;

    if (!listaAgendamentosCarregada && !agendamentosCache.length) {
        corpo.innerHTML = linhaVaziaTabela("Carregando...", "carregando");
        renderDetalhesAbertos();
        return;
    }
    if (!filtrados.length) {
        let mensagem = ehHoje ? "Nenhum agendamento para hoje." : "Nenhum agendamento neste dia.";
        let extra = "";
        if (busca) {
            mensagem = `Nada encontrado para "${busca}".`;
            extra = '<span>Para buscar em outras datas, use Agendamentos › Buscar em todo o histórico.</span>';
        } else if (doDia.length) {
            mensagem = "Nenhum atendimento nesta situação.";
            extra = '<button type="button" class="btn btn-secundario btn-sm" data-acao="filtro-situacao" data-situacao="todos">Mostrar todos</button>';
        }
        corpo.innerHTML = linhaVaziaTabela(mensagem, "vazio", 4, extra);
        renderDetalhesAbertos();
        return;
    }

    const agora = agoraSaoPauloInput().slice(11, 16);
    corpo.innerHTML = filtrados.map(ag => {
        const d = ag.dados;
        const status = statusValor(d);
        const atrasado = ehHoje && ["agendado", "remarcado"].includes(status) && String(d.hora || "") < agora && !(proximo && proximo.id === ag.id);
        const classe = proximo && proximo.id === ag.id ? ' class="proximo-linha"' : "";
        return `
            <tr id="fila-ag-${textoSeguro(ag.id)}" data-status="${status}"${classe}>
                <td class="td-hora">${textoSeguro(d.hora || "--:--")}</td>
                <td class="td-pessoa">${celulaCidadao(ag, { atrasado })}</td>
                <td class="td-situacao">${seloStatus(status)}</td>
                <td class="td-acoes"><div class="acoes-linha">${acoesStatusDiretas(ag, { curto: true })}${botaoDetalhes(ag)}</div></td>
            </tr>`;
    }).join("");
    renderDetalhesAbertos();
}

// ---- Detalhes de um atendimento (gaveta lateral) ------------------------
let detalheAbertoId = "";
let origemFocoDetalhes = null;

function abrirDetalhes(id, gatilho) {
    const ag = buscarAgendamentoCache(id);
    if (!ag) return avisoPainel("Agendamento não encontrado.");
    if (!detalheAbertoId) origemFocoDetalhes = gatilho || document.activeElement;
    detalheAbertoId = id;
    renderDetalhes();
    document.getElementById("drawer-fundo").hidden = false;
    document.getElementById("drawer-detalhes").hidden = false;
    focarDrawer();
}

function focarDrawer() {
    const drawer = document.getElementById("drawer-detalhes");
    const fechar = drawer && drawer.querySelector("[data-acao='fecharDetalhes']");
    if (fechar) fechar.focus(); else if (drawer) drawer.focus();
}

function fecharDetalhes() {
    if (!detalheAbertoId) return;
    detalheAbertoId = "";
    document.getElementById("drawer-fundo").hidden = true;
    const drawer = document.getElementById("drawer-detalhes");
    drawer.hidden = true;
    drawer.innerHTML = "";
    const origem = origemFocoDetalhes;
    origemFocoDetalhes = null;
    // A linha pode ter sido redesenhada: devolve o foco ao botao equivalente.
    if (origem && document.contains(origem)) origem.focus();
    else if (origem && origem.dataset && origem.dataset.id) {
        const equivalente = document.querySelector(`[data-acao="abrir-detalhes"][data-id="${CSS.escape(origem.dataset.id)}"]`);
        if (equivalente) equivalente.focus();
    }
}

function renderDetalhesAbertos() {
    if (detalheAbertoId) renderDetalhes();
}

function linhaDado(rotulo, valor, copiar) {
    const texto = String(valor || "").trim();
    const conteudo = texto ? textoSeguro(texto) : '<span class="texto-vazio">Não informado</span>';
    const botaoCopiar = texto && copiar
        ? `<button type="button" class="btn-copiar-contato" title="Copiar ${textoSeguro(rotulo.toLowerCase())}" aria-label="Copiar ${textoSeguro(rotulo.toLowerCase())}" data-rotulo="${textoSeguro(rotulo)}" data-copia="${encodeURIComponent(texto)}" data-acao="copiar-contato"><i class="fa-solid fa-copy" aria-hidden="true"></i></button>`
        : "";
    return `<dt>${textoSeguro(rotulo)}</dt><dd>${conteudo}${botaoCopiar}</dd>`;
}

function renderDetalhes() {
    const drawer = document.getElementById("drawer-detalhes");
    const ag = buscarAgendamentoCache(detalheAbertoId);
    if (!drawer) return;
    if (!ag) {
        // Saiu do cache (lista recarregada com outro periodo): fecha sem erro.
        fecharDetalhes();
        return;
    }
    const d = ag.dados;
    const id = textoSeguro(ag.id);
    const status = statusValor(d);
    const focoAntes = document.activeElement && drawer.contains(document.activeElement)
        ? (document.activeElement.dataset.acao || "") + "|" + (document.activeElement.dataset.status || "")
        : "";
    const alteradoPor = d.alteradoPor || d.statusAtualizadoPor || "";
    const alteradoEm = d.statusAtualizadoEm ? new Date(d.statusAtualizadoEm) : null;
    const quandoAlterado = alteradoEm && !Number.isNaN(alteradoEm.getTime())
        ? alteradoEm.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
        : "";
    const diaSemana = d.dataISO ? new Date(`${d.dataISO}T12:00:00`).toLocaleDateString("pt-BR", { weekday: "long" }) : "";
    const opcoesStatus = STATUS_ORDEM.map(s => `<option value="${s}" ${s === status ? "selected" : ""}>${statusLabel(s)}</option>`).join("");
    const acoes = acoesStatusDiretas(ag);
    const telefone = d.telefone || d.bloqueioTelefone || "";

    drawer.innerHTML = `
        <div class="drawer-topo">
            <div>
                <span class="drawer-quando">${textoSeguro(diaSemana)} · ${textoSeguro(dataBrISO(d.dataISO))} às ${textoSeguro(d.hora || "--:--")}</span>
                <h2 id="drawer-titulo">${textoSeguro(d.nome || d.bloqueioNome || "Sem nome")}</h2>
                ${seloStatus(status, alteradoPor ? `Última alteração por ${alteradoPor}` : "")}
            </div>
            <button type="button" class="btn btn-fantasma btn-icone" data-acao="fecharDetalhes" aria-label="Fechar detalhes" title="Fechar (Esc)"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
        </div>
        <div class="drawer-corpo">
            ${bloqueioAtivo(d) ? `<div class="alerta-bloqueio"><span><i class="fa-solid fa-lock" aria-hidden="true"></i> CPF bloqueado até <b>${textoSeguro(dataBrISO(d.bloqueadoAte))}</b> por falta.</span><button type="button" class="btn btn-sm btn-secundario" data-acao="liberarBloqueio" data-id="${id}"><i class="fa-solid fa-unlock" aria-hidden="true"></i> Liberar bloqueio</button></div>` : ""}
            ${acoes ? `<div class="drawer-acoes">${acoes}</div>` : ""}

            <section class="drawer-secao">
                <h3>Contato</h3>
                <dl class="dados">
                    ${linhaDado("Telefone", telefone, true)}
                    ${linhaDado("E-mail", d.email, true)}
                </dl>
                ${d.telefone
                    ? `<div class="lista-botoes espaco-topo"><button type="button" class="btn btn-sm btn-lembrete" data-acao="abrirZapLembrete" data-id="${id}">${iconeWhatsApp()} Enviar lembrete no WhatsApp</button></div>`
                    : (telefone ? `<div class="lista-botoes espaco-topo"><button type="button" class="btn btn-sm btn-lembrete" data-acao="abrirZapBloqueio" data-id="${id}">${iconeWhatsApp()} Chamar no WhatsApp</button></div>` : "")}
            </section>

            <section class="drawer-secao">
                <h3>Identificação</h3>
                <dl class="dados">
                    ${linhaDado("Protocolo", d.protocolo, true)}
                    ${linhaDado("CPF", cpfFormatado(d.cpf || d.bloqueioCpf), false)}
                    ${linhaDado("Nascimento", dataNascBR(d.dataNasc), false)}
                </dl>
            </section>

            <section class="drawer-secao">
                <h3>Observação interna</h3>
                ${d.observacaoInterna ? `<div class="nota-interna">${textoSeguro(d.observacaoInterna)}</div>` : '<p class="texto-vazio">Nenhuma observação.</p>'}
                <button type="button" class="btn btn-sm btn-secundario espaco-topo" data-acao="abrirObservacao" data-id="${id}"><i class="fa-solid fa-pen" aria-hidden="true"></i> ${d.observacaoInterna ? "Editar observação" : "Adicionar observação"}</button>
            </section>

            <section class="drawer-secao">
                <h3>Documentos</h3>
                <div class="lista-botoes">
                    <button type="button" class="btn btn-sm btn-secundario" data-acao="emitirComprovanteDaLista" data-id="${id}"><i class="fa-solid fa-file-pdf" aria-hidden="true"></i> Comprovante</button>
                    <button type="button" class="btn btn-sm btn-secundario" data-acao="emitirDeclaracaoComparecimentoDaLista" data-id="${id}"><i class="fa-solid fa-file-signature" aria-hidden="true"></i> Declaração de comparecimento</button>
                </div>
            </section>

            <section class="drawer-secao">
                <h3>Agendamento</h3>
                <div class="lista-botoes">
                    <button type="button" class="btn btn-sm btn-secundario" data-acao="abrirRemarcacao" data-id="${id}"><i class="fa-solid fa-calendar-check" aria-hidden="true"></i> Remarcar</button>
                    ${status !== "cancelado" ? `<button type="button" class="btn btn-sm btn-perigo" data-acao="cancelarAgendamentoPainel" data-id="${id}"><i class="fa-solid fa-ban" aria-hidden="true"></i> Cancelar agendamento</button>` : ""}
                </div>
                <label class="rotulo-bloco" for="drawer-status">Corrigir situação</label>
                <div class="corrigir-situacao">
                    <select id="drawer-status">${opcoesStatus}</select>
                    <button type="button" class="btn btn-secundario" data-acao="aplicar-status" data-id="${id}">Aplicar</button>
                </div>
                <p class="modal-ajuda">Use para desfazer um clique errado. Falta e cancelamento pedem confirmação.</p>
            </section>

            <p class="drawer-rodape">
                ${d.insercaoManual ? "Encaixe manual. " : ""}${alteradoPor ? `Última alteração por ${textoSeguro(alteradoPor)}${quandoAlterado ? ` em ${textoSeguro(quandoAlterado)}` : ""}.` : "Sem alteração registrada."}
            </p>
        </div>`;

    if (focoAntes) {
        const [acao, statusFoco] = focoAntes.split("|");
        const alvo = drawer.querySelector(`[data-acao="${CSS.escape(acao)}"]${statusFoco ? `[data-status="${CSS.escape(statusFoco)}"]` : ""}`);
        if (alvo) alvo.focus(); else focarDrawer();
    }
}

function aplicarStatusDetalhes(id) {
    const campo = document.getElementById("drawer-status");
    const ag = buscarAgendamentoCache(id);
    if (!campo || !ag) return;
    if (campo.value === statusValor(ag.dados)) return mostrarToast("A situação já é essa.", "aviso");
    return alterarStatus(id, campo.value);
}

// Mantem o Tab dentro da gaveta enquanto ela esta aberta (aria-modal).
document.addEventListener("keydown", evento => {
    if (evento.key !== "Tab" || !detalheAbertoId) return;
    const algumModal = Object.keys(FECHADORES_MODAIS).some(id => {
        const el = document.getElementById(id);
        return el && el.style.display === "flex";
    });
    if (algumModal) return;
    const drawer = document.getElementById("drawer-detalhes");
    const focaveis = [...drawer.querySelectorAll("button:not([disabled]), select, input, a[href]")].filter(el => el.offsetParent !== null);
    if (!focaveis.length) return;
    const primeiro = focaveis[0];
    const ultimo = focaveis[focaveis.length - 1];
    if (evento.shiftKey && (document.activeElement === primeiro || !drawer.contains(document.activeElement))) {
        evento.preventDefault();
        ultimo.focus();
    } else if (!evento.shiftKey && (document.activeElement === ultimo || !drawer.contains(document.activeElement))) {
        evento.preventDefault();
        primeiro.focus();
    }
});

async function copiarContatoFila(botao) {
    const valor = decodeURIComponent(String(botao && botao.dataset && botao.dataset.copia || ""));
    const rotulo = String(botao && botao.dataset && botao.dataset.rotulo || "Contato");
    if (!valor) return mostrarToast(`${rotulo} não informado.`, "aviso");
    try {
        if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(valor);
        } else {
            const campo = document.createElement("textarea");
            campo.value = valor;
            campo.setAttribute("readonly", "");
            campo.style.position = "fixed";
            campo.style.opacity = "0";
            document.body.appendChild(campo);
            campo.select();
            if (!document.execCommand("copy")) throw new Error("Cópia não suportada");
            campo.remove();
        }
        mostrarToast(`${rotulo} copiado.`);
    } catch (e) {
        mostrarToast(`Não foi possível copiar ${rotulo.toLowerCase()}.`, "erro");
    }
}

// Quatro areas: duas de operacao diaria (hoje/lista) e duas de uso
// eventual (config/relatorios). As credenciais de estacionamento sairam em
// 16/10/2026. A configuracao saiu da lista para que
// a tela de operacao nao carregue mais dez blocos numa rolagem so.
const VISTAS_PAINEL = ["hoje", "lista", "retirada", "conversas", "config", "relatorios"];

function mostrarVistaPainel(vista) {
    const anterior = vistaPainelAtual;
    vistaPainelAtual = VISTAS_PAINEL.includes(vista) ? vista : "hoje";
    if (vistaPainelAtual === "conversas" && conversasEstado.semAcesso) vistaPainelAtual = "hoje";
    VISTAS_PAINEL.forEach(nome => {
        const alvo = document.getElementById("vista-" + nome);
        if (alvo) alvo.hidden = vistaPainelAtual !== nome;
    });
    VISTAS_PAINEL.forEach(nome => {
        const btn = document.getElementById("btn-vista-" + nome);
        if (!btn) return;
        const ativa = vistaPainelAtual === nome;
        btn.classList.toggle("ativo", ativa);
        btn.setAttribute("aria-selected", ativa ? "true" : "false");
    });
    if (vistaPainelAtual === "hoje") renderFilaHoje();
    if (vistaPainelAtual === "config") atualizarEstadoConfigHub();
    if (vistaPainelAtual === "relatorios") iniciarRelatorios();
    if (vistaPainelAtual === "retirada") iniciarRgPronto();
    if (anterior !== vistaPainelAtual) window.scrollTo({ top: 0 });
    atualizarFaixaEstado();
    // Depois da faixa de estado: a altura da moldura das conversas depende dela.
    if (vistaPainelAtual === "conversas") iniciarConversas();
    else if (anterior === "conversas") pararConversas();
}

// ---- Conversas do WhatsApp ------------------------------------------------
// O numero do RG no painel, "como um zap web" (pedido de 29/12/2026). O painel
// nao fala com o WhatsApp: chama a callable conversasWhatsappAdmin, que confere
// o admin e repassa ao n8n da Camara. So texto: foto, audio e documento
// aparecem como marca. Quem responde por aqui para o robo naquela conversa por
// 24 h; "Devolver ao robô" desfaz. Nada das conversas e guardado no navegador.
// Como funciona e como tirar o acesso de alguem: docs/CONVERSAS-WHATSAPP-PAINEL.md
//
// Atualizacao: so com a aba do navegador e esta tela visiveis. Conversa aberta
// a cada 15 s, lista a cada 60 s. Depois de 10 min sem ninguem mexer, para e
// avisa; qualquer toque na tela retoma.
const CONVERSAS_PAGINA = 50;
const CONVERSAS_LISTA_MS = 60 * 1000;
const CONVERSAS_ABERTA_MS = 15 * 1000;
const CONVERSAS_OCIOSO_MS = 10 * 60 * 1000;
const CONVERSAS_TEXTO_MAXIMO = 1500;
const CONVERSAS_UMA_COLUNA = "(max-width: 860px)";

function estadoInicialDaConversa() {
    return {
        mensagens: [], paginasMensagens: 0, temMaisAntigas: false, carregandoAntigas: false, conversaEm: 0,
        pausadoAte: "", pausaFalhou: false, saiu: false, agenda: null, erroConversa: "",
        novasForaDaVista: false, retomando: false, conferirEnvio: null, recadoEnvio: null
    };
}

const conversasEstado = {
    lista: [], temMais: false, paginasLista: 0, listaEm: 0, listaFalhou: false, carregandoLista: false, buscaDaLista: null, erroLista: "",
    filtro: "",
    aberta: null, // { id, nome, telefone }
    geracao: 0, geracaoCarregando: -1, enviando: false, enviandoPara: "", noHistorico: false, rolagemDaLista: 0,
    ultimoUso: 0, ocioso: false, semAcesso: false, sessao: 0,
    ...estadoInicialDaConversa()
};
const conversasRascunhos = new Map();
// Envio cujo resultado ficou incerto, por conversa. Fica fora do estado da
// conversa aberta para sobreviver a troca de conversa: ao reabrir, se a
// mensagem ja aparece la, o texto sai da caixa em vez de ser enviado de novo.
const conversasEnviosIncertos = new Map();
let timerConversas = null;

const HORA_CONVERSA = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
const DIA_ISO_CONVERSA = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" });
const DIA_CURTO_CONVERSA = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" });
const DIA_LONGO_CONVERSA = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long", day: "numeric", month: "long" });

const MIDIA_CONVERSA = {
    "foto": ["fa-image", "Foto"], "vídeo": ["fa-video", "Vídeo"], "áudio": ["fa-microphone", "Áudio"],
    "documento": ["fa-file-lines", "Documento"], "figurinha": ["fa-note-sticky", "Figurinha"],
    "localização": ["fa-location-dot", "Localização"], "contato": ["fa-address-card", "Contato"],
    "enquete": ["fa-square-poll-vertical", "Enquete"], "mídia": ["fa-paperclip", "Arquivo"]
};
const SITUACAO_CONVERSA = {
    pending: ["fa-clock", "enviando"], server: ["fa-check", "enviada"],
    device: ["fa-check-double", "entregue"], read: ["fa-check-double", "lida"], played: ["fa-check-double", "ouvida"]
};

function telefoneConversa(telefone) {
    const d = String(telefone || "").replace(/\D/g, "");
    return /^55\d{11}$/.test(d) ? `(${d.slice(2, 4)}) ${d.slice(4, 9)}-${d.slice(9)}` : "";
}

function tituloConversa(c) {
    return c.nome || telefoneConversa(c.telefone) || "Número não identificado";
}

function diaIsoConversa(ms) {
    return DIA_ISO_CONVERSA.format(new Date(ms));
}

// Na lista: a hora se foi hoje, "ontem", ou o dia.
function quandoNaListaConversas(ms) {
    if (!ms) return "";
    const dia = diaIsoConversa(ms);
    if (dia === hojeISO()) return HORA_CONVERSA.format(new Date(ms));
    if (dia === diaIsoConversa(Date.now() - 86400000)) return "ontem";
    const curto = DIA_CURTO_CONVERSA.format(new Date(ms));
    return dia.slice(0, 4) === hojeISO().slice(0, 4) ? curto : `${curto}/${dia.slice(2, 4)}`;
}

// Entre as mensagens: "Hoje", "Ontem" ou o dia por extenso.
function diaNaConversa(ms) {
    const dia = diaIsoConversa(ms);
    if (dia === hojeISO()) return "Hoje";
    if (dia === diaIsoConversa(Date.now() - 86400000)) return "Ontem";
    const longo = DIA_LONGO_CONVERSA.format(new Date(ms));
    return dia.slice(0, 4) === hojeISO().slice(0, 4) ? longo : `${longo} de ${dia.slice(0, 4)}`;
}

// *negrito*, _italico_ e ~riscado~ do WhatsApp. O texto e escapado ANTES: o
// que a pessoa escreveu nunca vira marcacao, e link nao vira link.
function textoWhatsappHtml(texto) {
    return textoSeguro(texto)
        .replace(/(^|[^\w*])\*(\S(?:[^*\n]*\S)?)\*(?![\w*])/g, "$1<strong>$2</strong>")
        .replace(/(^|[^\w_])_(\S(?:[^_\n]*\S)?)_(?![\w_])/g, "$1<em>$2</em>")
        .replace(/(^|[^\w~])~(\S(?:[^~\n]*\S)?)~(?![\w~])/g, "$1<s>$2</s>");
}

// A linha da lista. O servidor manda anexo como "[foto] legenda".
function previaConversaHtml(texto) {
    const limpo = String(texto || "").replace(/\s+/g, " ").trim();
    const marca = /^\[([^\]]{3,12})\]\s?/.exec(limpo);
    const midia = marca ? MIDIA_CONVERSA[marca[1]] : null;
    if (!midia) return textoSeguro(limpo || "Sem texto");
    return `<i class="fa-solid ${midia[0]}" aria-hidden="true"></i> ${midia[1]}${limpo.length > marca[0].length ? ": " + textoSeguro(limpo.slice(marca[0].length)) : ""}`;
}

function conversaPausada() {
    const ate = conversasEstado.pausadoAte ? new Date(conversasEstado.pausadoAte).getTime() : 0;
    return Number.isFinite(ate) && ate > Date.now();
}

function conversasEmUmaColuna() {
    return typeof window.matchMedia === "function" && window.matchMedia(CONVERSAS_UMA_COLUNA).matches;
}

// Com mouse e teclado, Enter envia. No toque, Enter pula linha e o botao envia.
function teclaEnterEnviaConversa() {
    return typeof window.matchMedia === "function" && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
}

function noFimDasMensagens(caixa) {
    return caixa.scrollHeight - caixa.scrollTop - caixa.clientHeight < 80;
}

async function pedirConversas(dados) {
    const chamar = functions.httpsCallable("conversasWhatsappAdmin", { timeout: 40000 });
    const resposta = await chamar(dados);
    return (resposta && resposta.data) || {};
}

function motivoErroConversas(erro) {
    const detalhes = erro && erro.details;
    return detalhes && typeof detalhes === "object" && typeof detalhes.motivo === "string" ? detalhes.motivo : "";
}

// A frase para a recepcao. No envio, quando nao da para ter certeza de que a
// mensagem saiu, a frase diz isso em vez de afirmar que nao saiu.
function fraseErroConversas(erro, quando) {
    const motivo = motivoErroConversas(erro);
    const semInternet = navigator.onLine === false;
    if (motivo === "sem_acesso") return "Seu cadastro não dá acesso às conversas. Fale com o responsável pelo sistema.";
    if (motivo === "muitas") return "Muitos pedidos em pouco tempo. Espere um minuto e tente de novo.";
    if (motivo === "configuracao") return "As conversas ainda não estão ligadas no servidor. Avise o responsável pelo sistema.";
    if (motivo === "sem_conversa") return "Esta pessoa ainda não tem conversa com o número do RG. Daqui só dá para responder a quem já escreveu.";
    if (motivo === "texto_vazio") return "Escreva a mensagem antes de enviar.";
    if (motivo === "texto_longo") return "A mensagem passou de 1.500 letras. Divida em duas.";
    if (motivo === "pedido") return "O servidor recusou o pedido. Atualize a página e tente de novo.";
    if (quando === "enviar") {
        return semInternet
            ? "Sem internet. Quando a conexão voltar, confira na conversa se a mensagem saiu antes de enviar de novo."
            : "Não deu para confirmar se a mensagem saiu. Confira a conversa antes de enviar de novo.";
    }
    if (semInternet) return "Sem internet. Confira a conexão e tente de novo.";
    if (quando === "retomar") return "Não foi possível devolver a conversa ao robô agora. Tente de novo em instantes.";
    if (motivo === "whatsapp") return "O WhatsApp do RG não respondeu. Tente de novo em instantes.";
    return "Não foi possível carregar agora. Tente de novo em instantes.";
}

// true quando o erro ja foi tratado: sessao encerrada ou pessoa sem acesso.
async function falhaDeAcessoConversas(erro) {
    if (motivoErroConversas(erro) === "sem_acesso") {
        aplicarAcessoConversas(false);
        avisoPainel(fraseErroConversas(erro), "erro");
        return true;
    }
    return encerrarSessaoPorAcessoRevogado(erro);
}

// Cadastro com conversas: false (admins/{email}) nao ve a aba. O servidor
// confere de novo a cada pedido: esconder a aba e so para nao oferecer o que
// a pessoa nao pode abrir.
function aplicarAcessoConversas(liberado) {
    conversasEstado.semAcesso = !liberado;
    const botao = document.getElementById("btn-vista-conversas");
    if (botao) botao.hidden = !liberado;
    if (liberado) return;
    const estavaNaTela = vistaPainelAtual === "conversas";
    limparTelaDeConversas();
    conversasEstado.semAcesso = true;
    if (estavaNaTela) mostrarVistaPainel("hoje");
}

// Ao sair do painel (ou perder o acesso) nada das conversas fica na pagina.
function limparTelaDeConversas() {
    pararConversas();
    const e = conversasEstado;
    e.geracao += 1;
    e.sessao += 1;
    // Conversa aberta no celular deixa a rolagem do historico por conta desta
    // tela (abrirConversa); ao limpar, ela volta para o navegador.
    if (e.noHistorico && "scrollRestoration" in history) history.scrollRestoration = "auto";
    Object.assign(e, {
        lista: [], temMais: false, paginasLista: 0, listaEm: 0, listaFalhou: false, carregandoLista: false, buscaDaLista: null, erroLista: "",
        filtro: "", aberta: null, geracaoCarregando: -1, enviando: false, enviandoPara: "", noHistorico: false, rolagemDaLista: 0,
        ultimoUso: 0, ocioso: false, semAcesso: false
    }, estadoInicialDaConversa());
    conversasRascunhos.clear();
    conversasEnviosIncertos.clear();
    const busca = document.getElementById("conversas-busca");
    const campo = document.getElementById("conversa-texto");
    if (busca) busca.value = "";
    if (campo) campo.value = "";
    renderListaConversas();
    renderConversaAberta();
    marcarAtualizacaoConversas();
    anunciarConversas("");
}

function anunciarConversas(texto) {
    const alvo = document.getElementById("conversas-anuncio");
    if (alvo) alvo.textContent = texto;
}

function marcarAtualizacaoConversas() {
    const alvo = document.getElementById("conversas-atualizado");
    if (!alvo) return;
    const e = conversasEstado;
    const hora = e.listaEm ? HORA_CONVERSA.format(new Date(e.listaEm)) : "";
    let texto = hora ? `Atualizado às ${hora}` : "Aguardando atualização";
    if (e.ocioso) texto = "Atualização pausada";
    else if (e.listaFalhou) texto = hora ? `Sem atualizar desde ${hora}` : "Não foi possível atualizar";
    alvo.classList.toggle("falha", e.ocioso || e.listaFalhou);
    alvo.innerHTML = `<i class="fa-solid fa-rotate" aria-hidden="true"></i> ${textoSeguro(texto)}`;
}

// A moldura ocupa o que sobra da janela: a medida de cima depende de quantas
// linhas o cabecalho e a faixa de estado tomam em cada largura.
function ajustarAlturaConversas() {
    const moldura = document.getElementById("conversas");
    if (!moldura || vistaPainelAtual !== "conversas") return;
    const topo = Math.round(moldura.getBoundingClientRect().top + window.scrollY);
    moldura.style.setProperty("--conversas-topo", `${topo}px`);
}

// ---- lista

function conversaCombinaComBusca(c, filtro) {
    const digitos = filtro.replace(/\D/g, "");
    const letras = normalizarNomeBusca(filtro);
    if (digitos.length >= 3 && !letras) return `${c.telefone} ${c.id}`.includes(digitos);
    return Boolean(letras) && normalizarNomeBusca(c.nome).includes(letras);
}

function renderListaConversas() {
    const ul = document.getElementById("conversas-lista");
    if (!ul) return;
    const e = conversasEstado;
    const filtro = e.filtro.trim();
    const visiveis = filtro ? e.lista.filter(c => conversaCombinaComBusca(c, filtro)) : e.lista;
    const ativo = document.activeElement && ul.contains(document.activeElement) ? document.activeElement : null;
    const foco = ativo ? ativo.dataset.id : "";
    const focoEmMais = Boolean(ativo && ativo.dataset.acao === "conversasMais");
    const quantasAntes = ul.querySelectorAll(".conversa-item").length;
    const itens = visiveis.map(c => {
        const aberta = Boolean(e.aberta && e.aberta.id === c.id);
        const daPessoa = Boolean(c.ultima && c.ultima.origem === "pessoa");
        const quem = daPessoa
            ? '<span class="conversa-item-ponto" aria-hidden="true"></span><span class="sr-only">A última mensagem é da pessoa: </span>'
            : (c.ultima ? '<span class="conversa-item-quem">Câmara: </span>' : "");
        return `<li><button type="button" class="conversa-item${aberta ? " aberta" : ""}${daPessoa ? " da-pessoa" : ""}" data-acao="abrir-conversa" data-id="${textoSeguro(c.id)}"${aberta ? ' aria-current="true"' : ""}>
            <span class="conversa-item-topo"><span class="conversa-item-nome">${textoSeguro(tituloConversa(c))}</span><span class="conversa-item-quando">${textoSeguro(quandoNaListaConversas(c.quando))}</span></span>
            <span class="conversa-item-previa">${quem}${previaConversaHtml(c.ultima ? c.ultima.texto : "")}</span>
        </button></li>`;
    });
    if (e.erroLista) {
        itens.unshift(`<li class="conversas-recado recado-erro" role="alert"><span>${textoSeguro(e.erroLista)}</span> <button type="button" class="btn btn-sm btn-secundario" data-acao="carregarConversas">Tentar de novo</button></li>`);
    }
    if (!e.lista.length && !e.erroLista) {
        itens.push(`<li class="conversas-recado">${e.carregandoLista || !e.listaEm ? "Carregando as conversas..." : "Nenhuma conversa ainda. Elas aparecem aqui quando alguém escreve para o número do RG."}</li>`);
    } else if (filtro && !visiveis.length && e.lista.length) {
        const total = e.lista.length;
        itens.push(`<li class="conversas-recado">Nenhuma conversa com “${textoSeguro(filtro)}” entre as ${total} ${total === 1 ? "carregada" : "carregadas"}.${e.temMais ? " Carregue mais para procurar nas antigas." : ""}</li>`);
    }
    if (e.temMais && e.lista.length) {
        itens.push(`<li class="conversas-mais"><button type="button" class="btn btn-secundario" data-acao="conversasMais"${e.carregandoLista ? ' aria-disabled="true"' : ""}>${e.carregandoLista ? "Carregando..." : "Mais conversas"}</button></li>`);
    }
    ul.innerHTML = itens.join("");
    // A lista e redesenhada a cada atualizacao: quem navega pelo teclado nao
    // perde o lugar. Depois de "Mais conversas", o foco vai para a primeira
    // das que chegaram.
    const botoes = [...ul.querySelectorAll(".conversa-item")];
    let alvo = null;
    if (foco) alvo = botoes.find(botao => botao.dataset.id === foco);
    else if (focoEmMais) alvo = botoes.length > quantasAntes ? botoes[quantasAntes] : (ul.querySelector('[data-acao="conversasMais"]') || botoes[botoes.length - 1]);
    if (alvo) alvo.focus({ preventScroll: true });
}

// Junta o que chegou ao que ja estava (as paginas de baixo continuam) e
// reordena pela mensagem mais recente.
// O que a lista mostra de uma mensagem: uma linha, sem os sinais de
// formatacao, anexo como "[foto] legenda" (igual ao que o servidor manda).
function previaDeMensagemConversa(m) {
    const marca = m.tipo && m.tipo !== "texto" ? `[${m.tipo}] ` : "";
    return (marca + String(m.texto || "")).replace(/[*_~]/g, "").replace(/\s+/g, " ").trim().slice(0, 160);
}

// A conversa aberta se atualiza mais vezes que a lista: a linha dela na lista
// acompanha a ultima mensagem que esta na tela.
function espelharConversaAbertaNaLista() {
    const e = conversasEstado;
    const ultima = e.mensagens[e.mensagens.length - 1];
    const item = e.aberta && e.lista.find(c => c.id === e.aberta.id);
    if (!ultima || !item || ultima.quando < item.quando) return;
    const previa = previaDeMensagemConversa(ultima);
    if (item.quando === ultima.quando && item.ultima && item.ultima.texto === previa && item.ultima.origem === ultima.origem) return;
    item.quando = ultima.quando;
    item.ultima = { texto: previa, origem: ultima.origem };
    juntarListaConversas([]);
    renderListaConversas();
}

function juntarListaConversas(recebidas) {
    const porId = new Map(conversasEstado.lista.map(c => [c.id, c]));
    recebidas.forEach(c => porId.set(c.id, c));
    conversasEstado.lista = [...porId.values()].sort((a, b) => (b.quando - a.quando) || a.id.localeCompare(b.id));
}

// Uma busca da lista por vez (buscaDaLista). A atualizacao sozinha desiste se
// ja ha uma no meio. O pedido da pessoa (Atualizar, Mais conversas) espera a
// que esta no meio acabar e roda em seguida: o clique nao se perde.
// carregandoLista e so "a pessoa pediu e esta esperando": e o que muda o
// botao para "Carregando...".
async function carregarConversas({ silencioso = false, mais = false } = {}) {
    const e = conversasEstado;
    if (e.semAcesso) return;
    // sessao muda quando a tela e limpa (saida do painel, acesso retirado): a
    // resposta de um pedido antigo nao volta para a tela.
    const sessao = e.sessao;
    if (silencioso) {
        if (e.buscaDaLista) return;
    } else {
        if (e.carregandoLista) return;
        e.carregandoLista = true;
        registrarUsoConversas();
        renderListaConversas();
        if (e.buscaDaLista) await e.buscaDaLista;
        if (sessao !== e.sessao) return;
    }
    const busca = buscarListaDeConversas({ silencioso, mais, sessao });
    e.buscaDaLista = busca;
    try {
        await busca;
    } finally {
        if (sessao === e.sessao) {
            e.buscaDaLista = null;
            if (!silencioso) e.carregandoLista = false;
            renderListaConversas();
            marcarAtualizacaoConversas();
        }
    }
}

// Nunca rejeita: o erro vira estado da tela.
async function buscarListaDeConversas({ silencioso, mais, sessao }) {
    const e = conversasEstado;
    try {
        const r = await pedirConversas({ acao: "conversas", limite: CONVERSAS_PAGINA, pulo: mais ? e.paginasLista * CONVERSAS_PAGINA : 0 });
        if (sessao !== e.sessao) return;
        const recebidas = Array.isArray(r.conversas) ? r.conversas : [];
        const anterior = new Map(e.lista.map(c => [c.id, c.quando]));
        juntarListaConversas(recebidas);
        if (mais) e.paginasLista += 1;
        else e.paginasLista = Math.max(e.paginasLista, 1);
        if (mais || e.paginasLista <= 1) e.temMais = r.temMais === true;
        e.listaEm = Date.now();
        e.listaFalhou = false;
        e.erroLista = "";
        if (silencioso && !mais && anterior.size) {
            const novas = recebidas.filter(c => c.ultima && c.ultima.origem === "pessoa" && c.quando > (anterior.get(c.id) || 0)
                && !(e.aberta && e.aberta.id === c.id));
            if (novas.length) anunciarConversas(novas.length === 1 ? `Mensagem nova de ${tituloConversa(novas[0])}.` : `${novas.length} conversas com mensagem nova.`);
        }
    } catch (erro) {
        if (sessao !== e.sessao || await falhaDeAcessoConversas(erro)) return;
        e.listaFalhou = true;
        // Atualizacao sozinha que falha nao cobre a lista ja carregada com um
        // erro: o aviso fica no "atualizado às".
        if (!silencioso || !e.lista.length) e.erroLista = fraseErroConversas(erro, "ler");
    }
}

function filtrarConversas(campo) {
    conversasEstado.filtro = String(campo.value || "");
    renderListaConversas();
}

// ---- conversa aberta

function mensagemConversaHtml(m) {
    const nossa = m.origem !== "pessoa";
    const midia = m.tipo !== "texto" ? (MIDIA_CONVERSA[m.tipo] || MIDIA_CONVERSA["mídia"]) : null;
    const falhou = nossa && m.situacao === "error";
    const situacao = nossa && !falhou ? SITUACAO_CONVERSA[m.situacao] : null;
    const lida = m.situacao === "read" || m.situacao === "played";
    return `<div class="msg ${nossa ? "msg-nossa" : "msg-pessoa"}${falhou ? " msg-falhou" : ""}">
        <span class="sr-only">${nossa ? "Câmara:" : "Pessoa:"}</span>
        ${midia ? `<span class="msg-midia"><i class="fa-solid ${midia[0]}" aria-hidden="true"></i> <strong>${midia[1]}</strong> <small>Só abre no celular do RG.</small></span>` : ""}
        ${m.texto ? `<span class="msg-texto">${textoWhatsappHtml(m.texto)}</span>` : ""}
        <span class="msg-rodape">${falhou ? '<span class="msg-nao-enviada"><i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> Não enviada</span>' : ""}<time datetime="${new Date(m.quando).toISOString()}">${HORA_CONVERSA.format(new Date(m.quando))}</time>${situacao ? `<i class="fa-solid ${situacao[0]}${lida ? " msg-lida" : ""}" aria-hidden="true"></i><span class="sr-only">${situacao[1]}</span>` : ""}</span>
    </div>`;
}

// modo: "fim" (vai para a ultima), "topo" (entraram antigas: a leitura fica
// onde estava) ou "manter" (chegaram novas: so desce se ja estava no fim).
function renderMensagensConversa(modo = "manter") {
    const caixa = document.getElementById("conversa-mensagens");
    if (!caixa) return;
    const e = conversasEstado;
    const noFim = noFimDasMensagens(caixa);
    const alturaAntes = caixa.scrollHeight;
    const topoAntes = caixa.scrollTop;
    const focoNasAntigas = Boolean(document.activeElement && document.activeElement.classList.contains("conversa-antigas"));
    const partes = [];
    if (e.temMaisAntigas) {
        partes.push(`<button type="button" class="btn btn-sm btn-secundario conversa-antigas" data-acao="mensagensAntigas"${e.carregandoAntigas ? " disabled" : ""}>${e.carregandoAntigas ? "Carregando..." : "Mensagens mais antigas"}</button>`);
    }
    let dia = "";
    e.mensagens.forEach(m => {
        const diaDaMensagem = diaIsoConversa(m.quando);
        if (diaDaMensagem !== dia) {
            dia = diaDaMensagem;
            partes.push(`<p class="msg-dia"><span>${textoSeguro(diaNaConversa(m.quando))}</span></p>`);
        }
        partes.push(mensagemConversaHtml(m));
    });
    if (!e.mensagens.length) {
        const recado = e.geracaoCarregando === e.geracao ? "Carregando as mensagens..." : (e.erroConversa ? "" : "Não há mensagens para mostrar nesta conversa.");
        if (recado) partes.push(`<p class="conversa-recado">${recado}</p>`);
    }
    const vaiAoFim = modo === "fim" || (modo === "manter" && noFim);
    if (vaiAoFim) e.novasForaDaVista = false;
    if (e.novasForaDaVista) {
        partes.push('<button type="button" class="btn btn-sm btn-primario conversa-novas" data-acao="irAoFimDaConversa">Mensagem nova <i class="fa-solid fa-arrow-down" aria-hidden="true"></i></button>');
    }
    caixa.innerHTML = partes.join("");
    if (vaiAoFim) caixa.scrollTop = caixa.scrollHeight;
    else if (modo === "topo") caixa.scrollTop = topoAntes + (caixa.scrollHeight - alturaAntes);
    else caixa.scrollTop = topoAntes;
    if (focoNasAntigas) {
        const alvo = caixa.querySelector(".conversa-antigas:not([disabled])") || caixa;
        alvo.focus({ preventScroll: true });
    }
}

function fraseAgendaConversa(agenda) {
    const nome = agenda.primeiroNome ? `, em nome de ${agenda.primeiroNome}` : "";
    switch (agenda.situacao) {
        case "agendado": return `Horário marcado: ${agenda.quando}${nome}.${agenda.quantos > 1 ? ` Há ${agenda.quantos} horários marcados com este celular.` : ""}`;
        case "passou": return `Tinha horário marcado para ${agenda.quando}${nome}. Ainda sem registro de presença ou falta.`;
        case "atendido": return `Atendimento feito: ${agenda.quando}${nome}.`;
        case "faltou": return `Faltou ao horário: ${agenda.quando}${nome}.`;
        case "cancelado": return `Horário cancelado: ${agenda.quando}${nome}.`;
        case "nenhum": return "Nenhum horário marcado com este celular.";
        default: return "";
    }
}

function ateQuandoPausada() {
    const fim = new Date(conversasEstado.pausadoAte);
    const hora = HORA_CONVERSA.format(fim);
    const dia = diaIsoConversa(fim.getTime());
    if (dia === hojeISO()) return `hoje às ${hora}`;
    if (dia === diaIsoConversa(Date.now() + 86400000)) return `amanhã às ${hora}`;
    return `${DIA_CURTO_CONVERSA.format(fim)} às ${hora}`;
}

function renderAvisosConversa() {
    const caixa = document.getElementById("conversa-avisos");
    if (!caixa) return;
    const e = conversasEstado;
    const partes = [];
    const agenda = e.agenda ? fraseAgendaConversa(e.agenda) : "";
    if (agenda) partes.push(`<p class="conversa-aviso"><i class="fa-solid fa-calendar-day" aria-hidden="true"></i><span>${textoSeguro(agenda)}</span></p>`);
    if (e.saiu) partes.push('<p class="conversa-aviso"><i class="fa-solid fa-bell-slash" aria-hidden="true"></i><span>Esta pessoa mandou SAIR: não recebe mais os avisos automáticos.</span></p>');
    if (conversaPausada()) {
        partes.push(`<p class="conversa-aviso aviso-pausa"><i class="fa-solid fa-pause" aria-hidden="true"></i><span>O robô não responde nesta conversa até ${textoSeguro(ateQuandoPausada())}.</span><button type="button" class="btn btn-sm btn-secundario" data-acao="retomarRobo"${e.retomando ? " disabled" : ""}>Devolver ao robô</button></p>`);
    }
    if (e.pausaFalhou && !conversaPausada()) {
        partes.push('<p class="conversa-aviso aviso-pausa" role="alert"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><span>A mensagem foi enviada, mas não deu para parar o robô nesta conversa: ele pode responder também.</span></p>');
    }
    if (e.ocioso) {
        partes.push('<p class="conversa-aviso aviso-pausa"><i class="fa-solid fa-rotate" aria-hidden="true"></i><span>A atualização parou porque a tela ficou sem uso.</span><button type="button" class="btn btn-sm btn-secundario" data-acao="atualizarConversa">Atualizar</button></p>');
    }
    if (e.erroConversa) {
        partes.push(`<p class="conversa-aviso aviso-erro" role="alert"><i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i><span>${textoSeguro(e.erroConversa)}</span><button type="button" class="btn btn-sm btn-secundario" data-acao="atualizarConversa">Tentar de novo</button></p>`);
    }
    caixa.innerHTML = partes.join("");
    caixa.hidden = !partes.length;
}

// O recado embaixo da caixa: o que acontece ao enviar, ou o resultado do
// ultimo envio (recadoEnvio), que fica ate a pessoa escrever de novo.
function notaDaConversa() {
    const nota = document.getElementById("conversa-nota");
    const campo = document.getElementById("conversa-texto");
    if (!nota) return;
    const recado = conversasEstado.recadoEnvio;
    const erro = Boolean(recado && recado.erro);
    const sobra = CONVERSAS_TEXTO_MAXIMO - (campo ? campo.value.length : 0);
    let texto = recado ? recado.texto : "";
    if (!texto && conversasEstado.enviando) {
        texto = conversasEstado.aberta && conversasEstado.aberta.id === conversasEstado.enviandoPara
            ? "Enviando..."
            : "Terminando de enviar a mensagem da outra conversa...";
    }
    if (!texto && sobra <= 200) texto = sobra > 0 ? `Cabem mais ${sobra} letras nesta mensagem.` : "A mensagem chegou ao limite de 1.500 letras.";
    if (!texto) {
        texto = conversaPausada() ? "O robô não responde a esta pessoa enquanto a conversa estiver com você." : "Ao enviar, o robô para de responder a esta pessoa por 24 horas.";
        if (teclaEnterEnviaConversa()) texto += " Enter envia; Shift+Enter pula linha.";
    }
    nota.textContent = texto;
    nota.classList.toggle("erro", erro);
    if (erro) nota.setAttribute("role", "alert");
    else nota.removeAttribute("role");
}

function ajustarCampoConversa(campo) {
    campo.style.height = "auto";
    campo.style.height = `${Math.min(campo.scrollHeight + 2, 132)}px`;
    const e = conversasEstado;
    if (e.aberta) {
        if (campo.value) conversasRascunhos.set(e.aberta.id, campo.value);
        else conversasRascunhos.delete(e.aberta.id);
    }
    e.recadoEnvio = null;
    notaDaConversa();
}

// Um envio por vez: enquanto ele nao termina, o botao fica desligado em
// qualquer conversa. O texto so fica preso na conversa que esta enviando;
// quem trocou de conversa ja pode ir escrevendo para a outra pessoa.
function travarEnvioConversa() {
    const e = conversasEstado;
    const botao = document.getElementById("conversa-enviar");
    const campo = document.getElementById("conversa-texto");
    if (botao) botao.disabled = e.enviando;
    if (campo) campo.readOnly = e.enviando && Boolean(e.aberta) && e.aberta.id === e.enviandoPara;
}

function renderConversaAberta(modo) {
    const e = conversasEstado;
    const vista = document.getElementById("vista-conversas");
    const aberta = document.getElementById("conversa-aberta");
    const vazia = document.getElementById("conversa-vazia");
    if (!vista || !aberta || !vazia) return;
    vista.classList.toggle("com-conversa", Boolean(e.aberta));
    aberta.hidden = !e.aberta;
    vazia.hidden = Boolean(e.aberta);
    ajustarAlturaConversas();
    if (!e.aberta) {
        document.getElementById("conversa-mensagens").innerHTML = "";
        document.getElementById("conversa-avisos").innerHTML = "";
        document.getElementById("conversa-nome").textContent = "";
        document.getElementById("conversa-numero").textContent = "";
        return;
    }
    const titulo = tituloConversa(e.aberta);
    document.getElementById("conversa-nome").textContent = titulo;
    document.getElementById("conversa-numero").textContent = e.aberta.nome ? telefoneConversa(e.aberta.telefone) : "";
    document.getElementById("conversa-mensagens").setAttribute("aria-label", `Mensagens da conversa com ${titulo}`);
    document.querySelector('label[for="conversa-texto"]').textContent = `Resposta para ${titulo}`;
    renderAvisosConversa();
    renderMensagensConversa(modo);
    travarEnvioConversa();
    notaDaConversa();
}

// Junta por id. Devolve quantas mensagens novas da pessoa chegaram.
function juntarMensagensConversa(recebidas) {
    const e = conversasEstado;
    const deVerdade = e.mensagens.filter(m => !m.local);
    const conhecidas = new Set(deVerdade.map(m => m.id));
    const porId = new Map(deVerdade.map(m => [m.id, m]));
    recebidas.forEach(m => porId.set(m.id, m));
    // A bolha posta na hora do envio sai quando a mensagem de verdade chega
    // (pelo id que o envio devolveu ou pelo mesmo texto), ou depois de 2 min.
    const locais = e.mensagens.filter(m => m.local && Date.now() - m.quando < 120000
        && !recebidas.some(r => r.origem !== "pessoa" && ((m.idReal && r.id === m.idReal) || (r.texto.trim() === m.texto && r.quando >= m.quando - 60000))));
    e.mensagens = [...porId.values(), ...locais].sort((a, b) => (a.quando - b.quando) || String(a.id).localeCompare(String(b.id)));
    return recebidas.filter(m => m.origem === "pessoa" && !conhecidas.has(m.id)).length;
}

// Depois de um envio sem confirmacao: se a mensagem apareceu na conversa, ela
// saiu. O texto sai da caixa para ninguem mandar duas vezes.
function conferirEnvioPendente(recebidas) {
    const e = conversasEstado;
    const pendente = e.conferirEnvio;
    if (!pendente) return;
    const saiu = recebidas.some(r => r.origem !== "pessoa" && r.texto.trim() === pendente.texto && r.quando >= pendente.desde - 60000);
    const largar = () => {
        e.conferirEnvio = null;
        if (e.aberta && conversasEnviosIncertos.get(e.aberta.id) === pendente) conversasEnviosIncertos.delete(e.aberta.id);
    };
    if (!saiu) {
        if (Date.now() - pendente.desde > 120000) largar();
        return;
    }
    largar();
    const campo = document.getElementById("conversa-texto");
    if (campo && campo.value.replace(/\r\n?/g, "\n").trim() === pendente.texto) {
        campo.value = "";
        ajustarCampoConversa(campo);
    }
    pendente.saiu = true;
}

async function carregarConversaAberta({ comAgenda = false, modo = "manter", silencioso = false } = {}) {
    const e = conversasEstado;
    if (!e.aberta || e.semAcesso || e.geracaoCarregando === e.geracao) return;
    const geracao = e.geracao;
    const primeira = e.paginasMensagens === 0;
    const pendente = e.conferirEnvio;
    e.geracaoCarregando = geracao;
    if (!silencioso) renderMensagensConversa(modo);
    try {
        const r = await pedirConversas({ acao: "mensagens", chatId: e.aberta.id, limite: CONVERSAS_PAGINA, pulo: 0, comAgenda });
        if (geracao !== e.geracao) return;
        const recebidas = Array.isArray(r.mensagens) ? r.mensagens : [];
        const novasDaPessoa = juntarMensagensConversa(recebidas);
        conferirEnvioPendente(recebidas);
        if (primeira) {
            e.paginasMensagens = 1;
            e.temMaisAntigas = r.temMais === true;
        }
        e.pausadoAte = r.pausadoAte || "";
        if (conversaPausada()) e.pausaFalhou = false;
        e.saiu = r.saiu === true;
        if (r.telefone && !e.aberta.telefone) e.aberta.telefone = r.telefone;
        if (comAgenda) e.agenda = r.agenda || null;
        e.conversaEm = Date.now();
        e.erroConversa = "";
        espelharConversaAbertaNaLista();
        if (novasDaPessoa && !primeira) {
            const caixa = document.getElementById("conversa-mensagens");
            if (caixa && !noFimDasMensagens(caixa) && modo !== "fim") e.novasForaDaVista = true;
            anunciarConversas(novasDaPessoa === 1 ? `Mensagem nova de ${tituloConversa(e.aberta)}.` : `${novasDaPessoa} mensagens novas de ${tituloConversa(e.aberta)}.`);
        }
    } catch (erro) {
        if (geracao !== e.geracao) return;
        if (await falhaDeAcessoConversas(erro)) return;
        // Na atualizacao sozinha, a conversa que ja esta na tela continua la.
        if (!silencioso || !e.mensagens.length) e.erroConversa = fraseErroConversas(erro, "ler");
        e.conversaEm = Date.now();
    } finally {
        if (e.geracaoCarregando === geracao) e.geracaoCarregando = -1;
        if (geracao === e.geracao && e.aberta) {
            if (pendente && pendente.saiu) {
                e.recadoEnvio = { texto: "A mensagem saiu: ela já aparece na conversa.", erro: false };
                anunciarConversas("Mensagem enviada.");
            }
            renderConversaAberta(modo);
        }
    }
}

function abrirConversa(id) {
    const e = conversasEstado;
    const c = e.lista.find(item => item.id === id);
    if (!c || e.semAcesso) return;
    registrarUsoConversas();
    if (e.aberta && e.aberta.id === id) {
        carregarConversaAberta({ comAgenda: true, modo: "fim" });
        return;
    }
    const rolagem = window.scrollY;
    const umaColuna = conversasEmUmaColuna();
    // No celular a conversa cobre a lista: o "voltar" do aparelho volta para
    // a lista em vez de sair do painel. A entrada no historico entra antes de
    // a tela mudar, para o navegador guardar a rolagem da lista, nao a da
    // conversa.
    if (umaColuna && !e.noHistorico) {
        // "manual": na volta, quem repoe a rolagem e esta tela. Sozinho, o
        // navegador rolaria ate a posicao da lista mesmo com outra aba do
        // painel na frente.
        if ("scrollRestoration" in history) history.scrollRestoration = "manual";
        history.pushState({ conversaAberta: true }, "");
        e.noHistorico = true;
    }
    e.geracao += 1;
    e.aberta = { id: c.id, nome: c.nome, telefone: c.telefone };
    Object.assign(e, estadoInicialDaConversa());
    e.conferirEnvio = conversasEnviosIncertos.get(id) || null;
    const campo = document.getElementById("conversa-texto");
    // O rascunho e de cada conversa: o texto escrito para uma pessoa nunca
    // aparece na caixa de outra.
    campo.value = conversasRascunhos.get(id) || "";
    renderListaConversas();
    renderConversaAberta("fim");
    ajustarCampoConversa(campo);
    // A lista reaparece depois no mesmo ponto (fecharConversaEVoltarALista).
    if (umaColuna) {
        e.rolagemDaLista = rolagem;
        window.scrollTo({ top: 0, behavior: "instant" });
    }
    // Com teclado, o cursor ja fica na resposta. No toque, abrir o teclado do
    // celular cobriria a conversa: o foco vai para o nome.
    if (teclaEnterEnviaConversa()) campo.focus({ preventScroll: true });
    else document.getElementById("conversa-nome").focus({ preventScroll: true });
    carregarConversaAberta({ comAgenda: true, modo: "fim" });
}

function fecharConversaAberta() {
    const e = conversasEstado;
    if (!e.aberta) return "";
    const id = e.aberta.id;
    e.geracao += 1;
    e.aberta = null;
    Object.assign(e, estadoInicialDaConversa());
    renderConversaAberta();
    return id;
}

function fecharConversaEVoltarALista() {
    const id = fecharConversaAberta();
    renderListaConversas();
    const umaColuna = conversasEmUmaColuna();
    const item = [...document.querySelectorAll("#conversas-lista .conversa-item")].find(botao => botao.dataset.id === id);
    if (item) item.focus({ preventScroll: umaColuna });
    if (!umaColuna) return;
    // A lista volta ao ponto em que estava. Uma vez agora e outra no proximo
    // quadro: ao voltar pelo historico, cada navegador restaura a rolagem por
    // conta propria num momento diferente (antes ou depois deste ponto).
    const y = conversasEstado.rolagemDaLista;
    const rolar = () => {
        if (!conversasEstado.aberta && vistaPainelAtual === "conversas") window.scrollTo({ top: y, behavior: "instant" });
    };
    rolar();
    requestAnimationFrame(rolar);
}

// O botao "Conversas" da conversa aberta (so aparece no celular).
function voltarConversas() {
    if (conversasEstado.noHistorico) history.back(); // o popstate fecha a conversa
    else fecharConversaEVoltarALista();
}

async function carregarMensagensAntigas() {
    const e = conversasEstado;
    if (!e.aberta || e.carregandoAntigas || !e.temMaisAntigas) return;
    const geracao = e.geracao;
    e.carregandoAntigas = true;
    renderMensagensConversa("topo");
    try {
        // Pula por paginas, nao pelo numero de mensagens na tela: o servidor
        // descarta reacoes e avisos do sistema depois de cortar a pagina.
        const r = await pedirConversas({ acao: "mensagens", chatId: e.aberta.id, limite: CONVERSAS_PAGINA, pulo: e.paginasMensagens * CONVERSAS_PAGINA });
        if (geracao !== e.geracao) return;
        juntarMensagensConversa(Array.isArray(r.mensagens) ? r.mensagens : []);
        e.paginasMensagens += 1;
        e.temMaisAntigas = r.temMais === true;
        e.erroConversa = "";
    } catch (erro) {
        if (geracao !== e.geracao) return;
        if (await falhaDeAcessoConversas(erro)) return;
        e.erroConversa = fraseErroConversas(erro, "ler");
    } finally {
        if (geracao === e.geracao && e.aberta) {
            e.carregandoAntigas = false;
            renderAvisosConversa();
            renderMensagensConversa("topo");
        }
    }
}

function irAoFimDaConversa() {
    conversasEstado.novasForaDaVista = false;
    renderMensagensConversa("fim");
}

async function enviarConversa() {
    const e = conversasEstado;
    const campo = document.getElementById("conversa-texto");
    if (!e.aberta || e.enviando || !campo) return;
    registrarUsoConversas();
    const texto = campo.value.replace(/\r\n?/g, "\n").trim();
    if (!texto) {
        e.recadoEnvio = { texto: "Escreva a mensagem antes de enviar.", erro: true };
        notaDaConversa();
        campo.focus();
        return;
    }
    const geracao = e.geracao;
    const id = e.aberta.id;
    const para = tituloConversa(e.aberta);
    const inicio = Date.now();
    e.enviando = true;
    e.enviandoPara = id;
    e.conferirEnvio = null;
    conversasEnviosIncertos.delete(id);
    e.recadoEnvio = null;
    travarEnvioConversa();
    notaDaConversa();
    let erroDoEnvio = "";
    let semCerteza = false;
    let enviada = false;
    try {
        const r = await pedirConversas({ acao: "enviar", chatId: id, texto });
        enviada = true;
        conversasRascunhos.delete(id);
        const item = e.lista.find(c => c.id === id);
        if (item) {
            item.ultima = { texto: previaDeMensagemConversa({ tipo: "texto", texto }), origem: "sistema" };
            item.quando = Date.now();
            juntarListaConversas([]);
            renderListaConversas();
        }
        // So mexe na tela se a conversa aberta ainda e a que recebeu a mensagem.
        if (geracao === e.geracao) {
            campo.value = "";
            ajustarCampoConversa(campo);
            e.mensagens.push({ id: `local-${Date.now()}`, idReal: r.mensagemId || "", quando: Date.now(), origem: "sistema", tipo: "texto", texto, situacao: "server", local: true });
            e.pausadoAte = r.pausadoAte || "";
            e.pausaFalhou = !conversaPausada();
            anunciarConversas("Mensagem enviada.");
        }
    } catch (erro) {
        if (await falhaDeAcessoConversas(erro)) return;
        // O texto continua na caixa.
        erroDoEnvio = fraseErroConversas(erro, "enviar");
        semCerteza = !["muitas", "configuracao", "sem_conversa", "texto_vazio", "texto_longo", "pedido"].includes(motivoErroConversas(erro));
    } finally {
        e.enviando = false;
        e.enviandoPara = "";
        const incerto = semCerteza ? { texto, desde: inicio, saiu: false } : null;
        if (incerto) conversasEnviosIncertos.set(id, incerto);
        if (geracao === e.geracao && e.aberta) {
            if (incerto) e.conferirEnvio = incerto;
            if (erroDoEnvio) e.recadoEnvio = { texto: erroDoEnvio, erro: true };
            renderConversaAberta("fim");
            campo.focus({ preventScroll: true });
            // Confere com o WhatsApp: a mensagem enviada (ou a que talvez tenha
            // saido, no caso de erro) aparece com a hora e a situacao de verdade.
            // A tela ja foi ao fim aqui em cima; esta conferencia chega depois
            // e nao puxa de volta quem subiu para reler a conversa.
            carregarConversaAberta({ silencioso: true });
        } else {
            // A pessoa ja esta em outra conversa: o resultado vem como aviso,
            // com o nome de quem era a mensagem. Em caso de erro, o texto
            // continua guardado como rascunho daquela conversa.
            travarEnvioConversa();
            notaDaConversa();
            if (erroDoEnvio) avisoPainel(`${para}: ${erroDoEnvio}`, "erro");
            else if (enviada) avisoPainel(`Mensagem enviada para ${para}.`, "sucesso");
        }
    }
}

async function retomarRobo() {
    const e = conversasEstado;
    if (!e.aberta || e.retomando) return;
    registrarUsoConversas();
    const geracao = e.geracao;
    e.retomando = true;
    renderAvisosConversa();
    try {
        await pedirConversas({ acao: "retomar", chatId: e.aberta.id });
        if (geracao !== e.geracao) return;
        e.pausadoAte = "";
        e.pausaFalhou = false;
        mostrarToast("O robô voltou a responder nesta conversa.");
    } catch (erro) {
        if (geracao !== e.geracao) return;
        if (await falhaDeAcessoConversas(erro)) return;
        avisoPainel(fraseErroConversas(erro, "retomar"), "erro");
    } finally {
        if (geracao === e.geracao && e.aberta) {
            e.retomando = false;
            renderAvisosConversa();
            notaDaConversa();
            const campo = document.getElementById("conversa-texto");
            if (campo && teclaEnterEnviaConversa()) campo.focus({ preventScroll: true });
        }
    }
}

// ---- relogio da tela

function registrarUsoConversas() {
    const e = conversasEstado;
    e.ultimoUso = Date.now();
    if (!e.ocioso) return;
    e.ocioso = false;
    marcarAtualizacaoConversas();
    renderAvisosConversa();
    passoConversas();
}

function passoConversas() {
    const e = conversasEstado;
    if (vistaPainelAtual !== "conversas" || document.visibilityState !== "visible" || e.semAcesso || !auth.currentUser) return;
    const agora = Date.now();
    if (agora - e.ultimoUso > CONVERSAS_OCIOSO_MS) {
        if (!e.ocioso) {
            e.ocioso = true;
            marcarAtualizacaoConversas();
            renderAvisosConversa();
        }
        return;
    }
    if (e.aberta && !e.enviando && agora - e.conversaEm >= CONVERSAS_ABERTA_MS) carregarConversaAberta({ silencioso: true });
    if (agora - e.listaEm >= CONVERSAS_LISTA_MS) carregarConversas({ silencioso: true });
}

function iniciarConversas() {
    if (conversasEstado.semAcesso) return;
    registrarUsoConversas();
    ajustarAlturaConversas();
    if (!timerConversas) timerConversas = setInterval(passoConversas, 5000);
    if (!conversasEstado.listaEm) carregarConversas();
    else passoConversas();
}

function pararConversas() {
    clearInterval(timerConversas);
    timerConversas = null;
}

(function ligarTelaDeConversas() {
    const vista = document.getElementById("vista-conversas");
    const campo = document.getElementById("conversa-texto");
    const caixa = document.getElementById("conversa-mensagens");
    if (!vista || !campo || !caixa) return;
    ["pointerdown", "keydown", "input", "wheel"].forEach(tipo => vista.addEventListener(tipo, registrarUsoConversas, { passive: true }));
    campo.addEventListener("keydown", evento => {
        if (evento.key !== "Enter" || evento.shiftKey || evento.isComposing || !teclaEnterEnviaConversa()) return;
        evento.preventDefault();
        enviarConversa();
    });
    // Como no WhatsApp: quem clicou nas mensagens e comecou a escrever esta
    // escrevendo a resposta. O foco muda aqui, antes de o ouvinte de atalhos
    // do documento rodar: ele ignora tecla em campo de texto, entao a letra
    // vai para a resposta em vez de abrir um atalho do painel.
    caixa.addEventListener("keydown", evento => {
        if (evento.target !== caixa || evento.ctrlKey || evento.altKey || evento.metaKey) return;
        if (evento.key !== "Dead" && (evento.key.length !== 1 || evento.key === " ")) return;
        campo.focus({ preventScroll: true });
    });
    caixa.addEventListener("scroll", () => {
        if (conversasEstado.novasForaDaVista && noFimDasMensagens(caixa)) irAoFimDaConversa();
    }, { passive: true });
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") passoConversas();
    });
    window.addEventListener("resize", ajustarAlturaConversas, { passive: true });
    // A moldura ocupa o que sobra da janela abaixo do cabecalho. O cabecalho e
    // a faixa de estado mudam de altura sem a janela mudar (texto que quebra,
    // aviso que aparece): a moldura se mede de novo quando isso acontece.
    if (typeof ResizeObserver === "function") {
        const observador = new ResizeObserver(ajustarAlturaConversas);
        [vista.querySelector(".vista-cabecalho"), document.getElementById("faixa-estado")].forEach(el => {
            if (el) observador.observe(el);
        });
    }
    window.addEventListener("popstate", () => {
        const e = conversasEstado;
        if (!e.noHistorico) return;
        e.noHistorico = false;
        if ("scrollRestoration" in history) history.scrollRestoration = "auto";
        if (!e.aberta) return;
        // Em outra aba do painel, o "voltar" so desfaz a conversa aberta: nao
        // mexe na rolagem nem no foco da tela que a pessoa esta vendo.
        if (vistaPainelAtual === "conversas") fecharConversaEVoltarALista();
        else {
            fecharConversaAberta();
            renderListaConversas();
        }
    });
})();

// ---- RG pronto para retirar ---------------------------------------------
// A carteira chega na Camara com o nome completo na carta. A recepcao busca
// o nome entre os atendimentos realizados (status compareceu) e marca pela
// callable marcarRgProntoAdmin; o servidor poe o aviso na fila do WhatsApp
// (functions/whatsapp-cin.js, tipo rg_pronto). Leitura sob demanda, como os
// relatorios: so na primeira vez que a aba e aberta.
let rgProntoCandidatos = [];
let rgProntoCarregado = false;
let rgProntoCarregando = false;

function normalizarNomeBusca(valor) {
    return String(valor || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .toLowerCase().replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim();
}

// Busca da aba, a cada tecla, a partir de 3 letras (uma palavra ja basta).
// Cada parte digitada casa com uma palavra diferente do nome, em qualquer
// ordem; "de, da, do, das, dos, e" nao contam. Nivel de cada parte:
//   3 = palavra inteira, sem acento e sem caixa;
//   2 = comeco de palavra (so a ultima parte, que pode estar pela metade);
//   1 = parecida: mesma pronuncia nas grafias comuns (Luis/Luiz,
//       Sousa/Souza, Rafael/Raphael, Thiago/Tiago, letra dobrada, h mudo...)
//       ou erro de digitacao pequeno: 1 letra em palavras de 4+, 2 em
//       palavras de 8+ (duas letras vizinhas trocadas contam 1).
// Com 3+ palavras digitadas, uma pode ficar sem par (a carta pode ter um
// sobrenome a mais que o cadastro), desde que o primeiro nome do cadastro
// case. Ordem: nome identico ao digitado, pior nivel entre as partes (parte
// sem par conta como parecida), soma dos niveis, atendimento mais recente;
// no maximo 20. Devolve { ...c, exato, nivel, parecido }: exato = nome
// identico; parecido = nivel 1, e a linha ganha a etiqueta "Nome parecido".
// Os auxiliares ficam aqui dentro porque os testes rodam esta funcao e
// normalizarNomeBusca sozinhas (functions/rg-pronto-busca.test.js). Cada
// cadastro preparado fica guardado na propria funcao (WeakMap pelo objeto do
// candidato, some junto com a lista ao clicar em Atualizar); sem essa
// memoria a busca da o mesmo resultado, so refaz o trabalho.
function filtrarCandidatosRg(candidatos, busca) {
    const PARTICULAS = ["de", "da", "do", "das", "dos", "e"];
    const alvo = normalizarNomeBusca(busca);
    if (alvo.replace(/ /g, "").length < 3) return [];

    // Pronuncia aproximada de uma palavra ja normalizada (so a-z).
    const fonetica = p => p
        .replace(/ph/g, "f").replace(/th/g, "t")                // Raphael, Thiago
        .replace(/ch(?=[lr])/g, "k").replace(/[cs]h/g, "x")     // Christiane; Michele, Shirley
        .replace(/y/g, "i").replace(/w/g, "v")                  // Thays, Wagner
        .replace(/qu(?=[ei])/g, "k").replace(/q/g, "k")         // Henrique, Raquel
        .replace(/c(?=[ei])/g, "s").replace(/c/g, "k")          // Fransisca, Katia/Catia
        .replace(/g(?=[ei])/g, "j").replace(/gu(?=[ei])/g, "g") // Geovana/Jeovana, Guilherme
        .replace(/(?!^)z/g, "s")                                // Souza, Luiz; Zelia nao vira Celia
        .replace(/(^|[^ln])h/g, "$1")                           // Helena/Elena, Jhonatan; lh e nh ficam
        .replace(/m$/, "n")                                     // William/Willian
        .replace(/(.)\1+/g, "$1");                              // Mattos/Matos, Isabella/Isabela

    // Distancia de edicao com troca de vizinhas (Damerau restrita); para de
    // calcular assim que passa do limite.
    const distancia = (a, b, limite) => {
        if (Math.abs(a.length - b.length) > limite) return limite + 1;
        let anterior = [];
        let linha = Array.from({ length: b.length + 1 }, (_, j) => j);
        for (let i = 1; i <= a.length; i++) {
            const nova = [i];
            let menor = i;
            for (let j = 1; j <= b.length; j++) {
                let v = Math.min(linha[j] + 1, nova[j - 1] + 1, linha[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
                if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, anterior[j - 2] + 1);
                nova[j] = v;
                if (v < menor) menor = v;
            }
            if (menor > limite) return limite + 1;
            anterior = linha;
            linha = nova;
        }
        return linha[b.length];
    };

    // Nivel da parte digitada q contra a palavra w do nome (0 = nao casa).
    // Parecida exige a mesma primeira letra de pronuncia: Maria nao vira Daria.
    const comparar = (q, w) => {
        if (w.n === q.n) return 3;
        if (q.ultima && w.n.startsWith(q.n)) return 2;
        if (q.n.length < 3) return 0;
        if (w.f === q.f || (q.ultima && q.f.length >= 3 && w.f.startsWith(q.f))) return 1;
        if (!q.limite || !w.f || w.f[0] !== q.f[0]) return 0;
        return distancia(q.n, w.n, q.limite) <= q.limite || distancia(q.f, w.f, q.limite) <= q.limite ? 1 : 0;
    };

    // Partes digitadas. A ultima pode estar pela metade: se ainda pode virar
    // particula ("d", "da", "do"...), espera a proxima letra. Inicial solta no
    // meio ("Maria A. Silva") nao conta.
    const pedacos = alvo.split(" ");
    const partes = [];
    pedacos.forEach((n, i) => {
        const ultima = i === pedacos.length - 1;
        if (ultima ? PARTICULAS.some(p => p.startsWith(n)) : n.length < 2 || PARTICULAS.includes(n)) return;
        partes.push({ n, f: fonetica(n), ultima, limite: n.length >= 8 ? 2 : n.length >= 4 ? 1 : 0 });
    });
    if (!partes.length) return [];
    // Quantas partes podem ficar sem par: uma, com 3+ palavras de 3+ letras.
    const folga = partes.filter(q => q.n.length >= 3).length >= 3 ? 1 : 0;

    const memoria = filtrarCandidatosRg.memoria || (filtrarCandidatosRg.memoria = new WeakMap());
    const preparar = c => {
        const nome = String((c && c.dados && c.dados.nome) || "");
        let p = memoria.get(c);
        if (!p || p.nome !== nome) {
            const normal = normalizarNomeBusca(nome);
            const palavras = normal.split(" ")
                .filter(n => n.length > 1 && !PARTICULAS.includes(n))
                .map(n => ({ n, f: fonetica(n) }));
            p = { nome, normal, palavras };
            if (c && typeof c === "object") memoria.set(c, p);
        }
        return p;
    };
    // Nivel por parte e por palavra: muitos nomes repetem Maria, Silva...
    const vistos = partes.map(() => new Map());
    const nivel = (i, w) => {
        let v = vistos[i].get(w.n);
        if (v === undefined) vistos[i].set(w.n, v = comparar(partes[i], w));
        return v;
    };

    const achados = [];
    for (const c of candidatos) {
        const nome = preparar(c);
        const palavras = nome.palavras;
        // Com que palavras do nome cada parte casa, e em que nivel.
        const opcoes = [];
        let semPar = 0;
        for (let i = 0; i < partes.length && semPar <= folga; i++) {
            const lista = [];
            for (let j = 0; j < palavras.length; j++) {
                const v = nivel(i, palavras[j]);
                if (v) lista.push([j, v]);
            }
            if (!lista.length) semPar++;
            opcoes.push(lista);
        }
        if (semPar > folga) continue;
        // Melhor combinacao, cada parte com uma palavra diferente: maior pior
        // nivel, depois maior soma. Parte sem par so se o primeiro nome casou.
        const usada = palavras.map(() => false);
        let melhor = null;
        const combinar = (i, casadas, pior, soma) => {
            if (casadas + partes.length - i < partes.length - folga) return;
            if (i === partes.length) {
                if (casadas < partes.length && !usada[0]) return;
                const nv = casadas < partes.length ? 1 : pior;
                if (!melhor || nv > melhor.nivel || (nv === melhor.nivel && soma > melhor.soma)) melhor = { nivel: nv, soma };
                return;
            }
            for (const [j, v] of opcoes[i]) {
                if (usada[j]) continue;
                usada[j] = true;
                combinar(i + 1, casadas + 1, Math.min(pior, v), soma + v);
                usada[j] = false;
            }
            combinar(i + 1, casadas, pior, soma);
        };
        combinar(0, 0, 3, 0);
        if (!melhor) continue;
        const d = c.dados || {};
        achados.push({ c, exato: nome.normal === alvo, nivel: melhor.nivel, soma: melhor.soma, quando: `${d.dataISO || ""} ${d.hora || ""}` });
    }
    return achados
        .sort((a, b) => (b.exato - a.exato) || (b.nivel - a.nivel) || (b.soma - a.soma)
            || (a.quando < b.quando ? 1 : a.quando > b.quando ? -1 : 0))
        .slice(0, 20)
        .map(x => ({ ...x.c, exato: x.exato, nivel: x.nivel, parecido: x.nivel === 1 }));
}

function iniciarRgPronto() {
    if (!rgProntoCarregado && !rgProntoCarregando) carregarRgPronto();
    const campo = document.getElementById("busca-rg-pronto");
    if (campo) campo.focus();
}

async function carregarRgPronto() {
    if (rgProntoCarregando) return;
    rgProntoCarregando = true;
    const info = document.getElementById("rg-pronto-info");
    if (info) info.textContent = "Carregando atendimentos realizados...";
    try {
        const snap = await db.collection("dados_cidadaos").where("status", "==", "compareceu").get({ source: "server" });
        rgProntoCandidatos = snap.docs
            .map(doc => ({ id: doc.id, dados: doc.data() || {} }))
            .filter(c => c.dados.nome);
        rgProntoCarregado = true;
        if (info) info.textContent = `${rgProntoCandidatos.length} atendimentos realizados nos últimos 6 meses (os mais antigos já não têm nome, pela LGPD).`;
        buscarRgPronto();
    } catch (e) {
        if (info) info.textContent = "Não foi possível carregar os atendimentos. Tente Atualizar.";
        avisoPainel("Erro ao carregar os atendimentos realizados.");
    } finally {
        rgProntoCarregando = false;
    }
}

function celularFinal(telefone) {
    const d = String(telefone || "").replace(/\D/g, "");
    return d.length >= 10 ? `celular final ${d.slice(-4)}` : "sem celular";
}

function linhaRgPronto(c) {
    const d = c.dados;
    const pronto = d.rgPronto === true;
    const quando = pronto && d.rgProntoEm ? new Date(d.rgProntoEm).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
    const situacao = pronto
        ? `<span class="badge-status st-compareceu"><i class="fa-solid fa-check" aria-hidden="true"></i> Pronto · aviso enviado ${textoSeguro(quando)}</span>`
        : `<span class="badge-status st-agendado"><i class="fa-solid fa-hourglass-half" aria-hidden="true"></i> Aguardando</span>`;
    const acao = pronto
        ? `<button type="button" class="btn btn-sm btn-secundario" data-acao="desfazerRgPronto" data-id="${textoSeguro(c.id)}"><i class="fa-solid fa-rotate-left" aria-hidden="true"></i> Desfazer</button>`
        : `<button type="button" class="btn btn-sm btn-primario" data-acao="marcarRgPronto" data-id="${textoSeguro(c.id)}"><i class="fa-brands fa-whatsapp" aria-hidden="true"></i> RG pronto</button>`;
    // Achado so por semelhanca (filtrarCandidatosRg): conferir antes de avisar.
    const parecido = c.parecido
        ? '<span class="etiqueta nota" title="O nome do cadastro não é igual ao digitado. Confira antes de marcar."><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> Nome parecido</span>'
        : "";
    return `<tr>
        <td><div class="ld-nome-rg">${textoSeguro(d.nome)}</div><div class="ld-meta"><span class="protocolo">${textoSeguro(d.protocolo || "")}</span><span>${textoSeguro(celularFinal(d.telefone))}</span>${parecido}</div></td>
        <td>${textoSeguro(dataBrISO(d.dataISO))}${d.hora ? " " + textoSeguro(d.hora) : ""}</td>
        <td>${situacao}</td>
        <td><div class="acoes-linha">${acao}</div></td>
    </tr>`;
}

function buscarRgPronto() {
    const corpo = document.getElementById("rg-pronto-corpo");
    const marcados = document.getElementById("rg-pronto-marcados");
    if (!corpo || !marcados) return;
    const busca = (document.getElementById("busca-rg-pronto") || {}).value || "";
    if (!rgProntoCarregado) {
        corpo.innerHTML = `<tr><td colspan="4" class="td-vazio">Carregando...</td></tr>`;
    } else {
        const achados = filtrarCandidatosRg(rgProntoCandidatos, busca);
        corpo.innerHTML = achados.length
            ? achados.map(linhaRgPronto).join("")
            : `<tr><td colspan="4" class="td-vazio">${normalizarNomeBusca(busca).replace(/ /g, "").length < 3 ? "Digite pelo menos 3 letras do nome." : "Nenhum atendimento realizado com esse nome. Confira a grafia ou se a pessoa foi marcada como Compareceu."}</td></tr>`;
    }
    const prontos = rgProntoCandidatos
        .filter(c => c.dados.rgPronto === true)
        .sort((a, b) => String(b.dados.rgProntoEm || "").localeCompare(String(a.dados.rgProntoEm || "")))
        .slice(0, 30);
    marcados.innerHTML = prontos.length
        ? prontos.map(linhaRgPronto).join("")
        : `<tr><td colspan="4" class="td-vazio">Nenhum ainda.</td></tr>`;
}

async function alterarRgPronto(id, desfazer) {
    const c = rgProntoCandidatos.find(item => item.id === id);
    if (!c) return avisoPainel("Cadastro não encontrado. Clique em Atualizar.");
    const nome = c.dados.nome;
    const pergunta = desfazer
        ? `Desfazer o RG pronto de ${nome}? Se o aviso ainda não saiu, ele é cancelado.`
        : (c.dados.telefone
            ? `Marcar o RG de ${nome} como pronto? A pessoa recebe no WhatsApp (${celularFinal(c.dados.telefone)}) o aviso para retirar.`
            : `Marcar o RG de ${nome} como pronto? Este cadastro não tem celular: o aviso não vai sair, avise por outro meio.`);
    if (!(await confirmarPainel(pergunta, { titulo: desfazer ? "Desfazer RG pronto" : "RG pronto para retirar", textoConfirmar: desfazer ? "Desfazer" : "Marcar e avisar" }))) return;
    try {
        const marcar = functions.httpsCallable("marcarRgProntoAdmin");
        const resposta = await marcar({ agendamentoId: id, desfazer });
        const r = (resposta && resposta.data) || {};
        Object.assign(c.dados, r.atualizacao || {});
        buscarRgPronto();
        mostrarToast(desfazer
            ? `RG pronto de ${nome} desfeito.`
            : (r.jaMarcado ? `${nome} já estava marcado como RG pronto.` : `RG de ${nome} marcado como pronto. O aviso sai pelo WhatsApp nos próximos minutos.`));
    } catch (e) {
        const codigo = String((e && e.code) || "").replace(/^functions\//, "");
        if (codigo === "permission-denied" || codigo === "unauthenticated") avisoPainel("Sessão sem permissão. Entre novamente.");
        else if (codigo === "failed-precondition") avisoPainel(String(e.message || "Não foi possível marcar este cadastro."));
        else if (codigo === "not-found") avisoPainel("Cadastro não encontrado. Clique em Atualizar.");
        else avisoPainel("Erro ao marcar RG pronto.");
    }
}

// Relatorios sob demanda (reformulacao de 16/10/2026). A abertura do painel
// lia todo o historico de compareceu/nao_compareceu (655 documentos em
// 16/10/2026, crescendo toda semana) e o historico de acoes, que so aparecem
// aqui. Agora a leitura acontece na primeira vez que a area e aberta.
let relatoriosIniciados = false;
function iniciarRelatorios() {
    if (!metricasAberturaCarregadas) carregarMetricasAbertura();
    if (relatoriosIniciados) return;
    relatoriosIniciados = true;
    carregarTotalAtendimentosRealizados();
    carregarLogsAdmin();
}

// ---- Relatorios: metricas de cada abertura ----------------------------
// Contadores gravados por criarAgendamentoCidadao em
// metricas_abertura/{segunda}/fragmentos (functions/metricas-abertura.js).
// A soma espelha somarFragmentos de la; ha teste de equivalencia.
const MOTIVOS_METRICA_ABERTURA = ["sucesso", "conflitoHorario", "cpfJaAgendado", "cpfBloqueado", "limiteExcedido", "muitasTentativas", "horarioIndisponivel", "dadosInvalidos", "erro"];
const ABERTURAS_NO_RELATORIO = 4;
let metricasAberturaCarregadas = false;

function somarFragmentosMetricas(fragmentos) {
    const total = { tentativas: 0, tentativasPorMinuto: {}, sucessosPorMinuto: {} };
    MOTIVOS_METRICA_ABERTURA.forEach(motivo => { total[motivo] = 0; });
    for (const dados of fragmentos) {
        if (!dados || typeof dados !== "object") continue;
        total.tentativas += Number(dados.tentativas) || 0;
        MOTIVOS_METRICA_ABERTURA.forEach(motivo => { total[motivo] += Number(dados[motivo]) || 0; });
        for (const mapa of ["tentativasPorMinuto", "sucessosPorMinuto"]) {
            const origem = dados[mapa] && typeof dados[mapa] === "object" ? dados[mapa] : {};
            for (const [minuto, valor] of Object.entries(origem)) {
                total[mapa][minuto] = (total[mapa][minuto] || 0) + (Number(valor) || 0);
            }
        }
    }
    return total;
}

// "2026-10-19T08:03" -> "19/10 08:03"
function minutoMetricaLegivel(minuto) {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})$/.exec(String(minuto || ""));
    return m ? `${m[3]}/${m[2]} ${m[4]}` : "—";
}

function resumoAbertura(segunda, total) {
    const comSucesso = Object.keys(total.sucessosPorMinuto).filter(m => total.sucessosPorMinuto[m] > 0).sort();
    let pico = null;
    for (const [minuto, quantidade] of Object.entries(total.tentativasPorMinuto)) {
        if (!pico || quantidade > pico.quantidade || (quantidade === pico.quantidade && minuto < pico.minuto)) pico = { minuto, quantidade };
    }
    return {
        segunda,
        tentativas: total.tentativas,
        agendados: total.sucesso,
        perderamHorario: total.conflitoHorario,
        recusados: total.cpfJaAgendado + total.cpfBloqueado + total.limiteExcedido + total.muitasTentativas,
        cpfJaAgendado: total.cpfJaAgendado,
        cpfBloqueado: total.cpfBloqueado,
        limiteExcedido: total.limiteExcedido,
        muitasTentativas: total.muitasTentativas,
        outros: total.horarioIndisponivel + total.dadosInvalidos + total.erro,
        primeiroAgendamento: comSucesso[0] || "",
        ultimoAgendamento: comSucesso[comSucesso.length - 1] || "",
        pico
    };
}

// "Recusados" junta motivos que pedem respostas diferentes (abertura de
// 23/11/2026: 77 de 96 pedidos recusados sem saber por que). Mostra cada
// motivo que ocorreu, na ordem em que o backend confere.
function detalheRecusados(r) {
    const partes = [
        [r.cpfJaAgendado, "já agendado"],
        [r.cpfBloqueado, "bloqueado por falta"],
        [r.limiteExcedido, "por limite"],
        [r.muitasTentativas, "muitas tentativas"]
    ].filter(([n]) => n > 0).map(([n, rotulo]) => `${n} ${rotulo}`);
    return partes.length ? `<br><small>${partes.join(" · ")}</small>` : "";
}

async function carregarMetricasAbertura() {
    const corpo = document.getElementById("metricas-abertura-corpo");
    if (!corpo) return;
    corpo.innerHTML = "<tr><td colspan='8'><i class='fa-solid fa-spinner fa-spin'></i> Carregando...</td></tr>";
    try {
        const segundaAtual = segundaDaSemanaPainel(hojeISO());
        const segundas = Array.from({ length: ABERTURAS_NO_RELATORIO }, (_, i) => somarDiasISO(segundaAtual, -7 * i));
        const resumos = await Promise.all(segundas.map(async segunda => {
            const snap = await db.collection("metricas_abertura").doc(segunda).collection("fragmentos").get({ source: "server" });
            return resumoAbertura(segunda, somarFragmentosMetricas(snap.docs.map(doc => doc.data())));
        }));
        metricasAberturaCarregadas = true;
        corpo.innerHTML = resumos.map(r => r.tentativas === 0
            ? `<tr><td data-label="Abertura">${textoSeguro(dataBrISO(r.segunda))}</td><td colspan='7' class='detalhe-pessoal'>Sem registro (as métricas começam a contar a partir desta versão).</td></tr>`
            : `<tr>
                <td data-label="Abertura">${textoSeguro(dataBrISO(r.segunda))}</td>
                <td data-label="Tentativas">${r.tentativas}</td>
                <td data-label="Agendados">${r.agendados}</td>
                <td data-label="Perderam o horário">${r.perderamHorario}</td>
                <td data-label="Recusados">${r.recusados}${detalheRecusados(r)}</td>
                <td data-label="Outros">${r.outros}</td>
                <td data-label="1º → último agendamento">${textoSeguro(minutoMetricaLegivel(r.primeiroAgendamento))} → ${textoSeguro(minutoMetricaLegivel(r.ultimoAgendamento))}</td>
                <td data-label="Pico de tentativas">${r.pico ? `${textoSeguro(minutoMetricaLegivel(r.pico.minuto))} (${r.pico.quantidade})` : "—"}</td>
            </tr>`).join("");
    } catch (e) {
        // Metrica e opcional: uma recusa aqui nao pode encerrar a sessao. Na
        // publicacao de 16/10/2026 o hosting subiu antes das regras que liberam
        // metricas_abertura, o Firestore recusou a leitura e o painel tratou a
        // recusa como acesso revogado, deslogando a recepcao. Acesso revogado
        // de verdade continua detectado pelas leituras principais do painel.
        console.warn("Metricas de abertura indisponiveis.", e);
        corpo.innerHTML = erroDeAutorizacao(e)
            ? "<tr><td colspan='8'>Métricas ainda indisponíveis para esta conta. O restante do painel segue funcionando.</td></tr>"
            : "<tr><td colspan='8'>Não foi possível carregar as métricas. Tente atualizar.</td></tr>";
    }
}

// ---- Configuracao: hub de icones e paineis de detalhe -----------------
const PAINEIS_CONFIG = ["datas", "popup", "automacao", "horarios", "preferencias"];

function abrirConfig(painel) {
    mostrarVistaPainel("config");
    const alvo = PAINEIS_CONFIG.includes(painel) ? painel : "";
    document.getElementById("config-hub").style.display = alvo ? "none" : "block";
    PAINEIS_CONFIG.forEach(nome => {
        const box = document.getElementById("pane-" + nome);
        if (box) box.style.display = nome === alvo ? "block" : "none";
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
}

function voltarConfigHub() {
    abrirConfig("");
    atualizarEstadoConfigHub();
}

function irParaConfiguracaoAgenda() {
    abrirConfig("datas");
}

// Etiquetas de estado nos tiles: leem so o que ja esta carregado na tela,
// sem nenhuma leitura extra no Firestore.
function atualizarEstadoConfigHub() {
    const marcarEstado = (id, texto, classe) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.textContent = texto;
        el.className = "cfg-estado " + (classe || "");
    };
    const totalDatas = Array.isArray(agendaDias) ? agendaDias.length : 0;
    marcarEstado("est-datas", totalDatas ? `${totalDatas} data${totalDatas === 1 ? "" : "s"} cadastrada${totalDatas === 1 ? "" : "s"}` : "Nenhuma data cadastrada", totalDatas ? "" : "e-off");

    const autoAtiva = !!(document.getElementById("cfg-auto-ativa") || {}).checked;
    const hora = (document.getElementById("cfg-auto-hora") || {}).value || "08:00";
    marcarEstado("est-automacao", autoAtiva ? `Ativa · segunda ${hora}` : "Desligada", autoAtiva ? "e-on" : "e-off");

    const popAtivo = !!(document.getElementById("popup-ativo") || {}).checked;
    marcarEstado("est-popup", popAtivo ? "Publicado" : "Sem aviso no ar", popAtivo ? "e-on" : "");

    const hojeGrade = hojeISO();
    const programada = agendaGradesAtendimento.find(grade => grade.inicio > hojeGrade);
    marcarEstado("est-horarios", programada
        ? `Nova grade a partir de ${dataBrISO(programada.inicio)}`
        : `Hoje: ${resumoItensGrade(gradeDetalhadaParaDataPainel(hojeGrade))}`, programada ? "e-on" : "");

    const responsavel = String((document.getElementById("cfg-responsavel-posto") || {}).value || "").trim();
    marcarEstado("est-preferencias", responsavel || "Sem responsável definido", responsavel ? "" : "e-off");
}

// ---- Faixa de estado no topo -----------------------------------------
// Responde a pergunta que antes exigia descer ate a configuracao:
// o que esta publicado no site agora?
function dataHoraCurta(valorInput) {
    const bruto = String(valorInput || "");
    const m = bruto.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
    return m ? `${m[3]}/${m[2]} ${m[4]}:${m[5]}` : "";
}

function atualizarFaixaEstado() {
    const faixa = document.getElementById("faixa-estado");
    if (!faixa) return;
    const sinais = [];
    // Na tela do dia a faixa so aparece para alertas: o espaco vertical ali e
    // da lista de atendimentos.
    const soAlertas = vistaPainelAtual === "hoje";

    const autoAtiva = !!(document.getElementById("cfg-auto-ativa") || {}).checked;
    const hora = (document.getElementById("cfg-auto-hora") || {}).value || "08:00";
    sinais.push(autoAtiva
        ? `<span class="sinal ok"><i class="dot"></i> Automação semanal <b>ativa</b> · abre segunda às ${textoSeguro(hora)}</span>`
        : `<span class="sinal warn"><i class="dot"></i> Automação semanal <b>desligada</b> · confira o aviso de novas vagas <button type="button" class="sinal-link" data-acao="abrir-config" data-painel="automacao">ajustar</button></span>`);

    const popAtivo = !!(document.getElementById("popup-ativo") || {}).checked;
    if (popAtivo) {
        const fim = dataHoraCurta((document.getElementById("popup-fim") || {}).value);
        sinais.push(`<span class="sinal warn"><i class="dot"></i> Pop-up publicado no site${fim ? " até <b>" + textoSeguro(fim) + "</b>" : ""} <button type="button" class="sinal-link" data-acao="abrir-config" data-painel="popup">ver</button></span>`);
    }

    if (soAlertas) {
        faixa.innerHTML = sinais.filter(sinal => sinal.includes('class="sinal warn"')).join("");
        return;
    }
    const vagas = String((document.getElementById("kpi-vagas") || {}).textContent || "0");
    const lotadas = String((document.getElementById("kpi-lotadas") || {}).textContent || "0");
    sinais.push(`<span class="sinal info"><i class="dot"></i> Vagas abertas: <b>${textoSeguro(vagas)}</b>${Number(lotadas) > 0 ? " · " + textoSeguro(lotadas) + " data(s) lotada(s)" : ""}</span>`);

    faixa.innerHTML = sinais.join("");
}

// ---- Controles da tela de agendamentos --------------------------------
function alternarMaisFiltros() {
    const box = document.getElementById("filtros-avancados");
    const btn = document.getElementById("btn-mais-filtros");
    if (!box || !btn) return;
    const abrindo = box.hasAttribute("hidden");
    if (abrindo) box.removeAttribute("hidden"); else box.setAttribute("hidden", "");
    btn.setAttribute("aria-expanded", abrindo ? "true" : "false");
    btn.innerHTML = abrindo
        ? 'Período e filtros <i class="fa-solid fa-chevron-up" aria-hidden="true"></i>'
        : 'Período e filtros <i class="fa-solid fa-chevron-down" aria-hidden="true"></i>';
}

function alternarAcoesDaLista() {
    const lista = document.getElementById("acoes-lista-menu");
    const btn = document.getElementById("btn-acoes-lista");
    if (!lista || !btn) return;
    const abrindo = lista.hasAttribute("hidden");
    if (abrindo) lista.removeAttribute("hidden"); else lista.setAttribute("hidden", "");
    btn.setAttribute("aria-expanded", abrindo ? "true" : "false");
}

function fecharAcoesDaLista() {
    const lista = document.getElementById("acoes-lista-menu");
    const btn = document.getElementById("btn-acoes-lista");
    if (lista && !lista.hasAttribute("hidden")) {
        lista.setAttribute("hidden", "");
        if (btn) btn.setAttribute("aria-expanded", "false");
    }
}

// ---- Menu do perfil (topo) ----------------------------------------------
function preencherPerfil(user) {
    const email = String(user && user.email || "");
    const apelido = email.split("@")[0];
    const quem = document.getElementById("quem-nome");
    if (quem && apelido) quem.textContent = apelido;
    const iniciais = document.getElementById("perfil-iniciais");
    if (iniciais && apelido) iniciais.textContent = apelido.slice(0, 1);
    const caixaEmail = document.getElementById("perfil-email");
    if (caixaEmail) caixaEmail.textContent = email;
    atualizarDataTopo();
}

function atualizarDataTopo() {
    const el = document.getElementById("topbar-data");
    if (!el) return;
    // Forma curta ("Terça, 29/12"): com seis abas no topo, a data por extenso
    // nao cabe em nenhuma largura. Por extenso fica na dica do mouse.
    const agora = new Date();
    const fuso = { timeZone: "America/Sao_Paulo" };
    const semana = agora.toLocaleDateString("pt-BR", { weekday: "long", ...fuso }).replace("-feira", "");
    const dia = agora.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", ...fuso });
    const extenso = agora.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", year: "numeric", ...fuso });
    el.textContent = `${semana.charAt(0).toUpperCase()}${semana.slice(1)}, ${dia}`;
    el.title = extenso.charAt(0).toUpperCase() + extenso.slice(1);
}

function menuPerfilAberto() {
    const lista = document.getElementById("menu-perfil-lista");
    return !!lista && !lista.hasAttribute("hidden");
}

function alternarMenuPerfil() {
    const lista = document.getElementById("menu-perfil-lista");
    const btn = document.getElementById("btn-perfil");
    if (!lista || !btn) return;
    const abrindo = lista.hasAttribute("hidden");
    if (abrindo) lista.removeAttribute("hidden"); else lista.setAttribute("hidden", "");
    btn.setAttribute("aria-expanded", abrindo ? "true" : "false");
    if (abrindo) {
        const primeiro = lista.querySelector("button");
        if (primeiro) primeiro.focus();
    }
}

function fecharMenuPerfil(devolverFoco) {
    if (!menuPerfilAberto()) return;
    document.getElementById("menu-perfil-lista").setAttribute("hidden", "");
    const btn = document.getElementById("btn-perfil");
    if (btn) {
        btn.setAttribute("aria-expanded", "false");
        if (devolverFoco) btn.focus();
    }
}

// ---- Atalhos de teclado ---------------------------------------------------
// Atalhos de uma tecla podem ser desligados (WCAG 2.1.4). Esc fica sempre.
let atalhosTecladoAtivos = true;
try {
    atalhosTecladoAtivos = localStorage.getItem("painel-atalhos") !== "off";
} catch (e) {}

function abrirAtalhos() {
    const campo = document.getElementById("atalhos-ativos");
    if (campo) campo.checked = atalhosTecladoAtivos;
    abrirModalComFoco("modal-atalhos", "atalhos-ativos");
}

function fecharAtalhos() {
    fecharModalComFoco("modal-atalhos");
}

function alternarAtalhosTeclado(campo) {
    atalhosTecladoAtivos = !!campo.checked;
    try { localStorage.setItem("painel-atalhos", atalhosTecladoAtivos ? "on" : "off"); } catch (e) {}
}

function camadaSobrepostaAberta() {
    if (detalheAbertoId) return true;
    return Object.keys(FECHADORES_MODAIS).some(id => {
        const el = document.getElementById(id);
        return el && el.style.display === "flex";
    });
}

document.addEventListener("keydown", evento => {
    if (evento.key === "Escape") fecharAcoesDaLista();
    if (!atalhosTecladoAtivos || evento.ctrlKey || evento.altKey || evento.metaKey) return;
    const foco = document.activeElement;
    if (foco && (/^(INPUT|TEXTAREA|SELECT)$/.test(foco.tagName) || foco.isContentEditable)) return;
    const painel = document.getElementById("painel-screen");
    if (!painel || painel.style.display !== "block" || camadaSobrepostaAberta()) return;
    const tecla = evento.key;
    if (tecla === "/") {
        const alvo = vistaPainelAtual === "hoje"
            ? document.getElementById("busca-fila-hoje")
            : document.getElementById(vistaPainelAtual === "conversas" ? "conversas-busca" : "filtro-busca");
        if (alvo && alvo.offsetParent !== null) {
            evento.preventDefault();
            alvo.focus();
        }
        return;
    }
    if (tecla === "?") {
        evento.preventDefault();
        abrirAtalhos();
        return;
    }
    if (tecla === "n" || tecla === "N") {
        evento.preventDefault();
        abrirModal();
        return;
    }
    if (vistaPainelAtual !== "hoje") return;
    if (tecla === "ArrowLeft" || tecla === "ArrowRight") {
        evento.preventDefault();
        mudarDiaFila(tecla === "ArrowLeft" ? -1 : 1);
    } else if (tecla === "t" || tecla === "T") {
        evento.preventDefault();
        mudarDiaFila(0);
    }
});

// ---- Cabecalho da lista do dia ------------------------------------------
function atualizarCabecalhoFila(total, atendidos, faltas, retornos = 0) {
    const titulo = document.getElementById("fila-data-titulo");
    const detalhe = document.getElementById("fila-data-detalhe");
    const barra = document.getElementById("fila-barra");
    const barraOk = document.getElementById("fila-barra-ok");
    const barraFalta = document.getElementById("fila-barra-falta");
    const contagem = document.getElementById("fila-contagem");
    const hoje = hojeISO();
    const dia = diaFilaAtual();
    if (titulo) {
        const texto = new Date(`${dia}T12:00:00`).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
        const prefixo = dia === hoje ? "Hoje, " : (dia === amanhaISO() ? "Amanhã, " : (dia === ontemISO() ? "Ontem, " : ""));
        titulo.textContent = prefixo ? prefixo + texto : texto.charAt(0).toUpperCase() + texto.slice(1);
    }
    if (detalhe) {
        const aguardando = Math.max(0, total - atendidos - faltas - retornos);
        detalhe.textContent = total
            ? `${total} agendamento${total === 1 ? "" : "s"} · ${aguardando} aguardando`
            : (dia === hoje ? "Nenhum agendamento para hoje" : "Nenhum agendamento neste dia");
    }
    const { inicio, fim } = limitesPeriodoCarregado();
    const anterior = document.getElementById("btn-dia-anterior");
    const seguinte = document.getElementById("btn-dia-seguinte");
    const voltar = document.getElementById("btn-dia-hoje");
    if (anterior) anterior.disabled = somarDiasISO(dia, -1) < inicio;
    if (seguinte) seguinte.disabled = somarDiasISO(dia, 1) > fim;
    if (voltar) voltar.hidden = dia === hoje;
    const concluidos = atendidos + faltas;
    if (contagem) contagem.textContent = `${concluidos} de ${total} concluídos`;
    if (barra) barra.setAttribute("aria-label", `Progresso do dia: ${atendidos} compareceram e ${faltas} faltaram, de ${total}`);
    const base = total || 1;
    if (barraOk) barraOk.style.width = `${Math.round((atendidos / base) * 100)}%`;
    if (barraFalta) barraFalta.style.width = `${Math.round((faltas / base) * 100)}%`;
}

function marcarAtualizacaoLista() {
    atualizarFaixaEstado();
    ultimaAtualizacaoLista = new Date();
    const hora = ultimaAtualizacaoLista.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    ["fila-atualizado", "lista-atualizado"].forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.classList.remove("falha");
            el.innerHTML = `<i class="fa-solid fa-check" aria-hidden="true"></i> Atualizado às ${textoSeguro(hora)}`;
        }
    });
}

// Refresh automatico leve: re-le apenas hoje/amanha (poucos documentos) e mescla no cache,
// preservando o restante do periodo ja carregado. Antes relia a janela inteira (ate 900 docs)
// a cada ciclo; agora le ~dezenas, reduzindo drasticamente as leituras do Firestore.
async function atualizarDiasVisiveisSilencioso() {
    if (atualizacaoDiasEmAndamento || carregamentoListaEmAndamento) return;
    const inicio = hojeISO();
    const fim = amanhaISO();
    const origemNoInicio = origemAgendamentosCache;
    const geracaoNoInicio = geracaoConsultaAgendamentos;
    atualizacaoDiasEmAndamento = true;
    try {
        const consulta = db.collection("dados_cidadaos")
            .where("dataISO", ">=", inicio)
            .where("dataISO", "<=", fim)
            .orderBy("dataISO")
            .limit(400);
        const snap = await consultarFirestoreServidorComRetentativa(consulta, 2);
        if (origemAgendamentosCache !== origemNoInicio || geracaoConsultaAgendamentos !== geracaoNoInicio) return;
        const novos = snap.docs.map(doc => ({ id: doc.id, dados: doc.data() }));
        const idsNovos = new Set(novos.map(ag => ag.id));
        // Mantem o que esta fora do intervalo recarregado; remove ids reaparecidos (ex.: remarcados
        // para hoje/amanha) e as entradas antigas do proprio intervalo, depois aplica as versoes novas.
        agendamentosCache = agendamentosCache.filter(ag => {
            if (idsNovos.has(ag.id)) return false;
            const data = String(ag.dados.dataISO || "");
            return data < inicio || data > fim;
        }).concat(novos);
        ordenarAgendamentosCache();
        atualizarResumo();
        renderTabelaAgendamentos();
        marcarAtualizacaoLista();
    } catch (e) {
        console.warn("Falha no refresh automatico leve", e);
        marcarFalhaAtualizacaoLista();
    } finally {
        atualizacaoDiasEmAndamento = false;
    }
}

function agendarAtualizacaoAutomatica() {
    clearInterval(timerAtualizacaoAutomatica);
    timerAtualizacaoAutomatica = setInterval(() => {
        const filtroCurto = filtroRapidoAtual === "hoje" || filtroRapidoAtual === "amanha";
        // Nao sobrescreve cache quando o admin esta vendo busca historica ou bloqueados.
        if (origemAgendamentosCache !== "lista") return;
        if (auth.currentUser && (vistaPainelAtual === "hoje" || filtroCurto)) {
            atualizarDiasVisiveisSilencioso();
        }
    }, ATUALIZACAO_AUTOMATICA_MS);
}

function atualizarPainelAoReconectar() {
    if (!auth.currentUser || origemAgendamentosCache !== "lista") return;
    const filtroCurto = filtroRapidoAtual === "hoje" || filtroRapidoAtual === "amanha";
    if (vistaPainelAtual === "hoje" || filtroCurto) {
        atualizarDiasVisiveisSilencioso();
    } else {
        listarAgendamentos({ silencioso: true, preservarFiltros: true });
    }
}

window.addEventListener("online", atualizarPainelAoReconectar);
document.addEventListener("visibilitychange", () => {
    const listaDesatualizada = !ultimaAtualizacaoLista
        || Date.now() - ultimaAtualizacaoLista.getTime() > ATUALIZACAO_AUTOMATICA_MS;
    if (document.visibilityState === "visible" && listaDesatualizada) atualizarPainelAoReconectar();
});

// Botao de atualizar da tela do dia: hoje e amanha usam a releitura leve
// (so esses dois dias); outro dia ou outra origem recarregam o periodo.
function atualizarAgora() {
    const dia = diaFilaAtual();
    if (origemAgendamentosCache === "lista" && (dia === hojeISO() || dia === amanhaISO())) {
        atualizarDiasVisiveisSilencioso();
    } else {
        listarAgendamentos({ preservarFiltros: true });
    }
}

function agendamentosFiltrados() {
    const busca = document.getElementById("filtro-busca").value.trim().toLowerCase();
    const data = document.getElementById("filtro-data").value;
    const status = document.getElementById("filtro-status").value;
    const soFuturos = document.getElementById("filtro-futuros").checked;
    const hoje = hojeISO();
    const fimSemana = semanaFimISO();
    return agendamentosCache.filter(ag => {
        const d = ag.dados;
        const statusAtual = statusValor(d);
        const exibindoCancelados = status === "cancelado" || filtroRapidoAtual === "cancelados";
        if (busca && !textoBusca(ag).includes(busca)) return false;
        // Nos filtros rapidos "hoje" e "amanha", exibindoCancelados permanece false, entao cancelados seguem ocultos.
        if (statusAtual === "cancelado" && !exibindoCancelados) return false;
        if (filtroRapidoAtual === "bloqueados" && !bloqueioAtivo(d)) return false;
        if (filtroRapidoAtual === "retornos" && statusAtual !== "vai_voltar") return false;
        if (filtroRapidoAtual === "manuais" && !d.insercaoManual) return false;
        if (filtroRapidoAtual === "semana" && (d.dataISO < hoje || d.dataISO > fimSemana)) return false;
        if (data && d.dataISO !== data) return false;
        if (status && statusAtual !== status) return false;
        if (soFuturos && d.dataISO < hoje && !["bloqueados", "retornos"].includes(filtroRapidoAtual)) return false;
        return true;
    });
}

// As janelas de comprovante, declaracao e lista do dia sao documentos de
// mesma origem escritos por document.write. Elas herdam o CSP do painel, entao
// nao podem mais trazer <script> nem onclick embutidos: os ouvintes vao daqui.
function prepararJanelaImpressao(janela, opcoes = {}) {
    if (!janela || !janela.document) return;
    const autoImprimir = opcoes.autoImprimir === true;
    let timerAutoImpressao = null;
    const imprimir = janela.document.getElementById("acao-imprimir");
    if (imprimir) imprimir.addEventListener("click", () => {
        if (timerAutoImpressao !== null) {
            janela.clearTimeout(timerAutoImpressao);
            timerAutoImpressao = null;
        }
        janela.print();
    });
    const fechar = janela.document.getElementById("acao-fechar");
    if (fechar) fechar.addEventListener("click", () => janela.close());
    if (autoImprimir) {
        timerAutoImpressao = janela.setTimeout(() => {
            timerAutoImpressao = null;
            janela.print();
        }, 600);
    }
}






function definirCabecalhoTabela(modo) {
    // O cabecalho muda com o modo da lista: bloqueados mostram a data da falta.
    const cabecalho = document.getElementById("cabecalho-tabela");
    if (!cabecalho || cabecalho.dataset.modo === modo) return;
    cabecalho.dataset.modo = modo;
    const colunas = modo === "bloqueados"
        ? ["Falta", "Cidadão", "Motivo", "Ações"]
        : ["Data", "Cidadão", "Situação", "Ações"];
    cabecalho.innerHTML = `<tr>${colunas.map((nome, i) => `<th scope="col"${i === 3 ? ' class="th-acoes"' : ""}>${nome}</th>`).join("")}</tr>`;
}

// Lista de agendamentos: 4 colunas. O menu de 10 itens por linha e o seletor
// de status sairam (reformulacao de 16/10/2026); as mesmas acoes ficam na
// gaveta de detalhes, aberta pelo nome ou pela seta.
// toLocaleDateString custa caro: com 900 linhas era a maior parte do tempo
// de cada redesenho da lista. Ha poucas datas distintas, entao memoriza.
const cacheDiaSemanaCurto = new Map();
function diaSemanaCurto(dataISO) {
    if (!dataISO) return "";
    if (!cacheDiaSemanaCurto.has(dataISO)) {
        cacheDiaSemanaCurto.set(dataISO, new Date(`${dataISO}T12:00:00`).toLocaleDateString("pt-BR", { weekday: "short" }).replace(".", ""));
    }
    return cacheDiaSemanaCurto.get(dataISO);
}

function renderTabelaAgendamentos() {
    const corpo = document.getElementById("corpo-tabela");
    if (filtroRapidoAtual === "bloqueados") {
        renderTabelaBloqueados(corpo);
        renderDetalhesAbertos();
        return;
    }
    definirCabecalhoTabela("lista");
    const lista = agendamentosFiltrados();
    if (!lista.length) {
        corpo.innerHTML = filtroRapidoAtual === "retornos"
            ? linhaVaziaTabela("Ninguém marcado para voltar depois.", "vazio")
            : linhaVaziaTabela("Nenhum agendamento encontrado para os filtros atuais.", "vazio", 4,
                '<button type="button" class="btn btn-secundario btn-sm" data-acao="limparFiltros">Limpar filtros</button>');
        renderDetalhesAbertos();
        return;
    }

    const hoje = hojeISO();
    corpo.innerHTML = lista.map(ag => {
        const d = ag.dados;
        const status = statusValor(d);
        const alteradoPor = d.alteradoPor || d.statusAtualizadoPor || "";
        const statusTitle = alteradoPor ? `Última alteração por ${alteradoPor}${d.statusAtualizadoEm ? ` em ${d.statusAtualizadoEm}` : ""}` : "Sem informação de última alteração";
        const rotuloDia = d.dataISO === hoje ? "hoje" : diaSemanaCurto(d.dataISO);
        return `
            <tr id="row-ag-${textoSeguro(ag.id)}" data-status="${status}">
                <td class="td-data"><strong>${textoSeguro(dataBrISO(d.dataISO))}</strong><span>${textoSeguro(d.hora || "--:--")} · ${textoSeguro(rotuloDia)}</span></td>
                <td class="td-pessoa">${celulaCidadao(ag)}</td>
                <td class="td-situacao">${seloStatus(status, statusTitle)}</td>
                <td class="td-acoes"><div class="acoes-linha">${acoesStatusDiretas(ag, { curto: true })}${botaoDetalhes(ag)}</div></td>
            </tr>`;
    }).join("");
    renderDetalhesAbertos();
}

function renderTabelaBloqueados(corpo) {
    definirCabecalhoTabela("bloqueados");
    const lista = agendamentosFiltrados().sort((a, b) => String(a.dados.bloqueadoAte || "").localeCompare(String(b.dados.bloqueadoAte || "")));
    if (!lista.length) {
        corpo.innerHTML = linhaVaziaTabela("Nenhum CPF bloqueado ativo encontrado.", "vazio");
        return;
    }
    corpo.innerHTML = lista.map(ag => {
        const d = ag.dados;
        const id = textoSeguro(ag.id);
        return `
            <tr id="row-ag-${id}">
                <td class="td-data"><strong>${textoSeguro(d.bloqueioDataFalta || dataHoraAtendimento(d))}</strong></td>
                <td class="td-pessoa">${celulaCidadao(ag)}</td>
                <td class="td-situacao"><span class="badge-status st-nao_compareceu"><i class="fa-solid fa-lock" aria-hidden="true"></i> ${textoSeguro(d.bloqueioMotivo || "Não comparecimento")}</span></td>
                <td class="td-acoes">
                    <div class="acoes-linha">
                        <button type="button" class="btn-pequeno btn-lembrete" data-acao="abrirZapBloqueio" data-id="${id}">${iconeWhatsApp()} WhatsApp</button>
                        <button type="button" class="btn-pequeno btn-atualizar" data-acao="liberarBloqueio" data-id="${id}"><i class="fa-solid fa-unlock" aria-hidden="true"></i> Liberar</button>
                        ${botaoDetalhes(ag)}
                    </div>
                </td>
            </tr>`;
    }).join("");
}

function filtroRapidoPainel(tipo) {
    mostrarVistaPainel("lista");
    if (tipo === "bloqueados") {
        carregarBloqueadosAtivos();
        return;
    }
    if (tipo === "retornos") {
        carregarRetornosPendentes();
        return;
    }
    filtroRapidoAtual = tipo;
    document.getElementById("filtro-data").value = "";
    document.getElementById("filtro-status").value = "";
    document.getElementById("filtro-futuros").checked = false;
    if (tipo === "hoje") document.getElementById("filtro-data").value = hojeISO();
    if (tipo === "amanha") document.getElementById("filtro-data").value = amanhaISO();
    if (tipo === "agendados") document.getElementById("filtro-status").value = "agendado";
    if (tipo === "compareceram") document.getElementById("filtro-status").value = "compareceu";
    if (tipo === "faltaram") document.getElementById("filtro-status").value = "nao_compareceu";
    if (tipo === "cancelados") document.getElementById("filtro-status").value = "cancelado";
    marcarFiltroRapidoVisual(tipo);
    renderTabelaAgendamentos();
}

function marcarFiltroRapidoVisual(tipo) {
    // Lia o texto do onclick para descobrir o filtro de cada botao. Sem onclick,
    // getAttribute devolvia null e a excecao derrubava listarAgendamentos antes
    // de renderizar a tabela. O tipo agora vem do mesmo data-tipo que a
    // delegacao usa para chamar filtroRapidoPainel.
    document.querySelectorAll(".filtros-rapidos button").forEach(btn => {
        btn.classList.toggle("ativo", !!tipo && btn.dataset.tipo === tipo);
    });
}

function limparFiltros() {
    filtroRapidoAtual = "";
    document.getElementById("filtro-busca").value = "";
    document.getElementById("filtro-data").value = "";
    document.getElementById("filtro-status").value = "";
    document.getElementById("filtro-futuros").checked = true;
    marcarFiltroRapidoVisual("");
    renderTabelaAgendamentos();
}

function buscarAgendamentoCache(id) {
    return agendamentosCache.find(ag => ag.id === id);
}

function abrirRemarcacao(id) {
    const ag = buscarAgendamentoCache(id);
    if (!ag) return avisoPainel("Agendamento não encontrado.");
    document.getElementById("remarcar-id").value = id;
    document.getElementById("remarcar-nome").value = ag.dados.nome || "";
    document.getElementById("remarcar-data").value = ag.dados.dataISO || "";
    document.getElementById("remarcar-hora").value = ag.dados.hora || "";
    document.getElementById("remarcar-contabiliza").checked = !ag.dados.insercaoManual;
    abrirModalComFoco("modal-remarcar", "remarcar-data");
}

async function salvarRemarcacao() {
    const btn = document.getElementById("btnSalvarRemarcacao");
    const id = document.getElementById("remarcar-id").value;
    const data = document.getElementById("remarcar-data").value;
    const hora = document.getElementById("remarcar-hora").value;
    const contabilizaVaga = document.getElementById("remarcar-contabiliza").checked;
    const ag = buscarAgendamentoCache(id);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !/^\d{2}:\d{2}$/.test(hora)) {
        return avisoPainel("Informe data e horário para remarcar.");
    }
    if (!ag) return avisoPainel("Agendamento não encontrado.");
    btn.disabled = true;
    btn.innerText = "Remarcando...";
    try {
        // Passa pela callable transacional. A versao anterior escrevia direto no
        // Firestore: lia as vagas fora de transacao e gravava com merge (um
        // cidadao que reservasse a vaga no intervalo era sobrescrito) e apagava
        // a vaga antiga sem conferir o dono (com a lista desatualizada, sumia a
        // vaga de quem tinha reservado depois). O backend escolhe a vaga, confere
        // a grade e grava o log com o e-mail do token.
        const remarcar = functions.httpsCallable("remarcarAgendamentoAdmin");
        const resposta = await remarcar({ agendamentoId: id, data, hora, contabilizaVaga });
        const novo = (resposta && resposta.data && resposta.data.agendamento) || {};
        Object.assign(ag.dados, {
            dataISO: novo.dataISO || data,
            hora: novo.hora || hora,
            slotId: novo.slotId || null,
            insercaoManual: novo.insercaoManual === true,
            status: novo.status || "remarcado",
            ativo: true,
            remarcadoEm: novo.remarcadoEm || new Date().toISOString(),
            remarcadoPor: novo.remarcadoPor || "",
            statusAtualizadoEm: novo.remarcadoEm || new Date().toISOString(),
            statusAtualizadoPor: novo.remarcadoPor || "",
            alteradoPor: novo.remarcadoPor || ""
        });
        fecharRemarcacao();
        atualizarResumo();
        renderTabelaAgendamentos();
        renderFilaHoje();
        mostrarToast(novo.reativado ? "Agendamento reativado e remarcado." : "Agendamento remarcado.");
    } catch (e) {
        const codigo = String((e && e.code) || "").replace(/^functions\//, "");
        if (["already-exists", "failed-precondition", "invalid-argument"].includes(codigo)) {
            avisoPainel(e.message || "Não foi possível remarcar.");
        } else if (codigo === "not-found") {
            avisoPainel("Agendamento não encontrado. A lista foi atualizada.");
            listarAgendamentos();
        } else if (codigo === "permission-denied" || codigo === "unauthenticated") {
            avisoPainel("Sessão sem permissão para remarcar. Entre novamente.");
        } else {
            avisoPainel("Erro ao remarcar. A lista foi atualizada; confira antes de tentar de novo.");
            listarAgendamentos();
        }
    }
    btn.disabled = false;
    btn.innerText = "Salvar Remarcação";
}

// Trava contra clique duplo: enquanto a chamada de um atendimento nao volta,
// os botoes dele (na lista, no bloco do proximo e nos detalhes) ficam
// desabilitados e um segundo clique e ignorado.
const operacoesEmAndamento = new Set();
function marcarOperacao(id, ativa) {
    if (ativa) operacoesEmAndamento.add(id); else operacoesEmAndamento.delete(id);
    document.querySelectorAll(`button[data-id="${CSS.escape(id)}"]`).forEach(botao => {
        if (["abrir-detalhes", "copiar-contato"].includes(botao.dataset.acao)) return;
        botao.disabled = ativa;
        if (ativa) botao.setAttribute("aria-busy", "true"); else botao.removeAttribute("aria-busy");
    });
}
async function comTravaDeAtendimento(id, executar) {
    if (!id || operacoesEmAndamento.has(id)) return;
    marcarOperacao(id, true);
    try {
        await executar();
    } finally {
        marcarOperacao(id, false);
        restaurarFocoAposAcao(id);
    }
}

// O botao clicado some ao redesenhar (ou fica desabilitado durante a
// chamada) e o foco caia no body. Devolve para a gaveta, se aberta, ou para
// o nome do cidadao na lista visivel.
function restaurarFocoAposAcao(id) {
    if (elementoFocavelVisivel(document.activeElement)) return;
    if (detalheAbertoId) return focarDrawer();
    const vista = document.getElementById(`vista-${vistaPainelAtual}`);
    const alvo = vista && vista.querySelector(`.ld-nome[data-id="${CSS.escape(id)}"]`);
    if (alvo) alvo.focus();
}

async function alterarStatus(id, status) {
    if (!STATUS_LABELS[status]) return avisoPainel("Status inválido.");
    if (status === "cancelado") {
        await cancelarAgendamentoPainel(id);
        return;
    }
    const ag = buscarAgendamentoCache(id);
    if (!ag) return avisoPainel("Agendamento não encontrado.");
    if (status === "nao_compareceu" && statusValor(ag.dados) !== "nao_compareceu") {
        const confirmar = await confirmarPainel("Confirmar não comparecimento? Este CPF será bloqueado por 2 meses para novos agendamentos.", { titulo: "Registrar falta", perigo: true, textoConfirmar: "Confirmar falta" });
        if (!confirmar) {
            renderTabelaAgendamentos();
            renderFilaHoje();
            return;
        }
    }
    try {
        // Passa pela callable transacional: agendamento, bloqueio por falta e
        // log saem juntos do servidor, com o e-mail do token. Trocar uma falta
        // por outro status desfaz o bloqueio que ela criou.
        const alterar = functions.httpsCallable("alterarStatusAdmin");
        const resposta = await alterar({ agendamentoId: id, status });
        const r = (resposta && resposta.data) || {};
        Object.assign(ag.dados, r.atualizacao || { status });
        atualizarEstatisticasLocalmente(id, status, ag.dados);
        renderTabelaAgendamentos();
        renderFilaHoje();
        destacarAtendimento(id);
        let mensagem = `${ag.dados.nome} marcado como ${statusLabel(status)}.`;
        if (r.bloqueadoAte) mensagem = `${ag.dados.nome} marcado como não compareceu. CPF bloqueado até ${dataBrISO(r.bloqueadoAte)}.`;
        else if (r.bloqueioDesfeito) mensagem = `${ag.dados.nome} marcado como ${statusLabel(status)}. O bloqueio da falta foi desfeito.`;
        mostrarToast(mensagem);
    } catch (e) {
        const codigo = String((e && e.code) || "").replace(/^functions\//, "");
        if (codigo === "permission-denied" || codigo === "unauthenticated") {
            avisoPainel("Sessão sem permissão para alterar o status. Entre novamente.");
        } else if (codigo === "not-found") {
            avisoPainel("Agendamento não encontrado. A lista foi atualizada.");
        } else {
            avisoPainel("Erro ao atualizar status.");
        }
        listarAgendamentos();
    }
}

async function cancelarAgendamentoPainel(id) {
    const ag = buscarAgendamentoCache(id);
    if (!ag) return avisoPainel("Agendamento não encontrado.");
    if (!(await confirmarPainel("Cancelar este agendamento? A vaga será liberada quando houver data e horário vinculados.", { titulo: "Cancelar agendamento", perigo: true, textoConfirmar: "Cancelar agendamento" }))) {
        renderTabelaAgendamentos();
        return;
    }
    const d = ag.dados;
    try {
        // Passa pela callable transacional. A versao anterior escrevia direto no
        // Firestore e chamava vagas_ocupadas.doc(slotId).delete() de forma
        // INCONDICIONAL, engolindo o erro: cancelar uma linha desatualizada
        // apagava a vaga de quem tivesse reservado aquele horario no intervalo.
        // O backend agora so remove o que ainda aponta para este agendamento, e
        // devolve se a vaga foi de fato liberada.
        const cancelar = functions.httpsCallable("cancelarAgendamentoAdmin");
        const resposta = await cancelar({ agendamentoId: id });
        const r = (resposta && resposta.data) || {};

        if (r.jaEstavaCancelado) {
            // A lista estava velha. Recarregar e obrigatorio: seguir mostrando o
            // estado antigo e o que leva a recepcao a cancelar de novo.
            avisoPainel("Este agendamento já estava cancelado. A lista foi atualizada.");
            listarAgendamentos();
            return;
        }

        ag.dados.status = "cancelado";
        ag.dados.ativo = false;
        atualizarEstatisticasLocalmente(id, "cancelado", ag.dados);
        renderTabelaAgendamentos();
        renderFilaHoje();

        if (r.vagaLiberada === false && d.dataISO && d.hora && !d.insercaoManual) {
            // A vaga ja pertencia a outro agendamento. Antes isso apagava a vaga
            // alheia em silencio; agora a recepcao fica sabendo.
            mostrarToast(`${d.nome} teve o agendamento cancelado. A vaga de ${d.dataISO} ${d.hora} já pertence a outra pessoa e foi preservada.`);
        } else {
            mostrarToast(`${d.nome} teve o agendamento cancelado.`);
        }
    } catch (e) {
        const codigo = String((e && e.code) || "").replace(/^functions\//, "");
        if (codigo === "not-found") {
            avisoPainel("Agendamento não encontrado. A lista foi atualizada.");
        } else if (codigo === "permission-denied" || codigo === "unauthenticated") {
            avisoPainel("Sessão sem permissão para cancelar. Entre novamente.");
        } else {
            avisoPainel("Erro ao cancelar agendamento.");
        }
        listarAgendamentos();
    }
}

async function abrirZapLembrete(id) {
    const ag = buscarAgendamentoCache(id);
    if (!ag) return;
    const d = ag.dados;
    const telLimpo = cpfNumeros(d.telefone);
    if (telLimpo.length < 10) return avisoPainel("Telefone inválido para WhatsApp.");
    await registrarLog("whatsapp_lembrete", { agendamentoId: id, protocolo: d.protocolo || "", dataISO: d.dataISO, hora: d.hora });
    window.open(`https://wa.me/55${telLimpo}?text=${encodeURIComponent(mensagemLembrete(d))}`, "_blank", "noopener,noreferrer");
}

async function enviarLembretesAmanha() {
    if (!agendamentosCache.length) {
        avisoPainel("Carregue a lista de agendamentos primeiro.");
        return;
    }
    const amanha = amanhaISO();
    const deAmanha = agendamentosCache.filter(ag =>
        ag.dados.dataISO === amanha &&
        statusValor(ag.dados) === "agendado" &&
        ag.dados.telefone &&
        String(ag.dados.telefone).replace(/\D/g,"").length >= 10
    );
    if (!deAmanha.length) {
        avisoPainel("Nenhum agendamento com telefone encontrado para amanhã.");
        return;
    }
    if (!(await confirmarPainel(`Abrir ${deAmanha.length} janela(s) do WhatsApp Web para enviar lembretes de amanhã?`, { titulo: "Lembretes de amanhã", textoConfirmar: "Abrir WhatsApp" }))) return;
    for (let i = 0; i < deAmanha.length; i++) {
        const ag = deAmanha[i];
        const tel = String(ag.dados.telefone).replace(/\D/g,"");
        const msg = mensagemLembrete(ag.dados);
        if (i > 0) await new Promise(resolve => setTimeout(resolve, 1500));
        window.open(`https://wa.me/55${tel}?text=${encodeURIComponent(msg)}`, "_blank", "noopener,noreferrer");
        await registrarLog("lembrete_lote", { agendamentoId: ag.id, protocolo: ag.dados.protocolo || "" });
    }
    avisoPainel(`${deAmanha.length} lembrete(s) aberto(s). Confirme o envio em cada aba do WhatsApp Web.`);
}

async function abrirZapBloqueio(id) {
    const ag = buscarAgendamentoCache(id);
    if (!ag) return;
    const d = ag.dados;
    const telLimpo = cpfNumeros(d.bloqueioTelefone || d.telefone);
    if (telLimpo.length < 10) return avisoPainel("Telefone inválido para WhatsApp.");
    const msg = `Olá, ${d.bloqueioNome || d.nome}! Precisamos falar sobre seu agendamento de RG/CIN na Câmara Municipal de Itanhandu. Por favor, entre em contato com a recepção.`;
    // O log identifica pelo agendamento; CPF em log nunca era anonimizado.
    await registrarLog("whatsapp_bloqueio", { agendamentoId: id });
    window.open(`https://wa.me/55${telLimpo}?text=${encodeURIComponent(msg)}`, "_blank", "noopener,noreferrer");
}

async function liberarBloqueio(id) {
    const ag = buscarAgendamentoCache(id);
    if (!ag) return avisoPainel("Registro não encontrado.");
    if (!(await confirmarPainel("Tem certeza que deseja liberar este CPF para novo agendamento?", { titulo: "Liberar bloqueio", textoConfirmar: "Liberar CPF" }))) return;
    try {
        // O servidor libera todos os bloqueios ativos do CPF (registro dedicado
        // e agendamentos com falta) e grava o log na mesma transacao.
        const liberar = functions.httpsCallable("liberarBloqueioAdmin");
        const resposta = await liberar({ agendamentoId: id });
        const r = (resposta && resposta.data) || {};
        Object.assign(ag.dados, r.liberacao || { bloqueioAtivo: false, bloqueioLiberado: true });
        renderTabelaAgendamentos();
        renderFilaHoje();
        mostrarToast(r.registrosLiberados > 1 ? `Bloqueio liberado (${r.registrosLiberados} faltas deste CPF).` : "Bloqueio liberado.");
    } catch (e) {
        const codigo = String((e && e.code) || "").replace(/^functions\//, "");
        avisoPainel(codigo === "permission-denied" || codigo === "unauthenticated"
            ? "Sessão sem permissão para liberar o bloqueio. Entre novamente."
            : "Erro ao liberar bloqueio.");
        listarAgendamentos();
    }
}

async function salvarManual() {
    const btn = document.getElementById("btnSalvar");
    if (!validarManual()) return;
    const nome = document.getElementById("m-nome").value.trim(), cpf = document.getElementById("m-cpf").value.trim(), tel = document.getElementById("m-tel").value.trim(), data = document.getElementById("m-data").value, hora = document.getElementById("m-hora").value, nasc = document.getElementById("m-nasc").value.trim();
    btn.disabled = true; btn.innerText = "Salvando...";

    try {
        const criarEncaixe = functions.httpsCallable("criarEncaixeManual");
        const resposta = await criarEncaixe({
            nome,
            cpf,
            telefone: tel,
            nascimento: nasc,
            data,
            hora
        });
        const agendamento = resposta.data.agendamento || {};
        const dadosComprovante = {
            nome,
            cpf,
            telefone: tel,
            dataNasc: nasc ? nasc.split("/").reverse().join("-") : "",
            dataISO: agendamento.dataISO || data,
            dataBR: agendamento.dataBR || dataBrISO(data),
            hora: agendamento.hora || hora,
            protocolo: agendamento.protocolo || ""
        };
        avisoPainel(`Encaixe realizado! Protocolo: ${dadosComprovante.protocolo}`);
        await registrarLog("encaixe_manual_painel", { protocolo: dadosComprovante.protocolo, dataISO: data, hora });
        if (await confirmarPainel("Deseja emitir o comprovante em PDF agora?", { titulo: "Comprovante do encaixe", textoConfirmar: "Emitir PDF" })) {
            emitirComprovantePDF(dadosComprovante);
        }
        fecharModal(); listarAgendamentos();
    } catch (e) { avisoPainel(e.message || "Erro ao salvar."); }
    btn.disabled = false; btn.innerText = "Salvar Encaixe";
}

function mascaraCPF(i){ let v=i.value.replace(/\D/g,""); v=v.replace(/(\d{3})(\d)/,"$1.$2"); v=v.replace(/(\d{3})(\d)/,"$1.$2"); i.value=v.replace(/(\d{3})(\d{1,2})$/,"$1-$2"); }
function mascaraData(i){ let v=i.value.replace(/\D/g,""); v=v.replace(/(\d{2})(\d)/,"$1/$2"); i.value=v.replace(/(\d{2})(\d)/,"$1/$2"); }
function mascaraTel(i){ let v=i.value.replace(/\D/g,""); v=v.replace(/^(\d{2})(\d)/g,"($1) $2"); i.value=v.replace(/(\d)(\d{4})$/,"$1-$2"); }
function cpfValido(cpf) {
    const cpfNum = String(cpf || "").replace(/\D/g, "");
    if (cpfNum.length !== 11) return false;
    if (/^(\d)\1{10}$/.test(cpfNum)) return false;
    let soma = 0;
    for (let i = 0; i < 9; i++) soma += parseInt(cpfNum[i]) * (10 - i);
    let digito1 = 11 - (soma % 11);
    if (digito1 >= 10) digito1 = 0;
    if (parseInt(cpfNum[9]) !== digito1) return false;
    soma = 0;
    for (let i = 0; i < 10; i++) soma += parseInt(cpfNum[i]) * (11 - i);
    let digito2 = 11 - (soma % 11);
    if (digito2 >= 10) digito2 = 0;
    return parseInt(cpfNum[10]) === digito2;
}

function marcarErroManual(ids) {
    ["m-data", "m-hora", "m-nome", "m-cpf", "m-nasc", "m-tel"].forEach(id => {
        document.getElementById(id).classList.toggle("erro", ids.includes(id));
    });
}

function validarManual() {
    const campos = [
        { id: "m-data", nome: "data" },
        { id: "m-hora", nome: "hora" },
        { id: "m-nome", nome: "nome" }
    ];
    const faltando = campos.filter(c => !document.getElementById(c.id).value.trim());
    if (faltando.length) {
        marcarErroManual(faltando.map(c => c.id));
        document.getElementById(faltando[0].id).focus();
        avisoPainel("Preencha os campos obrigatórios: " + faltando.map(c => c.nome).join(", ") + ".");
        return false;
    }

    const erros = [];
    const cpfManual = document.getElementById("m-cpf").value.replace(/\D/g, "");
    const nascManual = document.getElementById("m-nasc").value.trim();
    const telManual = document.getElementById("m-tel").value.replace(/\D/g, "");
    if (cpfManual && !cpfValido(cpfManual)) erros.push({ id: "m-cpf", msg: "CPF válido" });
    if (nascManual && !/^\d{2}\/\d{2}\/\d{4}$/.test(nascManual)) erros.push({ id: "m-nasc", msg: "nascimento no formato DD/MM/AAAA" });
    if (telManual && telManual.length < 10) erros.push({ id: "m-tel", msg: "celular/WhatsApp válido" });
    if (erros.length) {
        marcarErroManual(erros.map(e => e.id));
        document.getElementById(erros[0].id).focus();
        avisoPainel("Corrija: " + erros.map(e => e.msg).join(", ") + ".");
        return false;
    }

    marcarErroManual([]);
    return true;
}

function semanaAno(dataISO) {
    const [ano, mes, dia] = String(dataISO || "").split("-").map(Number);
    const data = new Date(Date.UTC(ano, mes - 1, dia));
    if (Number.isNaN(data.getTime())) return "";
    const diaSemana = data.getUTCDay() || 7;
    data.setUTCDate(data.getUTCDate() + 4 - diaSemana);
    const inicioAno = new Date(Date.UTC(data.getUTCFullYear(), 0, 1));
    const semana = Math.ceil((((data - inicioAno) / 86400000) + 1) / 7);
    return `${data.getUTCFullYear()}-S${String(semana).padStart(2, "0")}`;
}

function imprimirListaHoje() {
    const lista = agendamentosCache
        .filter(ag => ag.dados.dataISO === hojeISO() && statusValor(ag.dados) !== "cancelado")
        .sort((a, b) => String(a.dados.hora || "").localeCompare(String(b.dados.hora || "")));
    if (!lista.length) return avisoPainel("Nenhum agendamento encontrado para hoje.");
    const janela = window.open("", "_blank");
    if (!janela) return avisoPainel("O navegador bloqueou a janela de impressão. Permita pop-ups para continuar.");
    const linhas = lista.map(ag => {
        const d = ag.dados;
        return `<tr><td>${textoSeguro(d.hora)}</td><td>${textoSeguro(d.nome)}</td><td>${textoSeguro(cpfFormatado(d.cpf))}</td><td>${textoSeguro(statusLabel(statusValor(d)))}</td><td></td></tr>`;
    }).join("");
    janela.document.write(`<!DOCTYPE html><html lang="pt-br"><head><meta charset="UTF-8"><title>Lista do dia ${textoSeguro(dataBrISO(hojeISO()))}</title><style>
        body{font-family:Arial,sans-serif;color:#111827;margin:28px}h1{font-size:20px;margin:0 0 4px;color:#003d82}p{margin:0 0 18px;color:#475569}table{width:100%;border-collapse:collapse}th,td{border:1px solid #cbd5e1;padding:9px;text-align:left;font-size:12px}th{background:#eff6ff}td:last-child{width:180px;height:34px}.acoes{margin-top:18px}button{padding:10px 16px;border:0;border-radius:6px;background:#0056b3;color:white;font-weight:700;cursor:pointer}@media print{.acoes{display:none}}
    </style></head><body><h1>Lista de atendimentos CIN</h1><p>${textoSeguro(dataBrISO(hojeISO()))} · ${lista.length} agendamento(s)</p><table><thead><tr><th>Horário</th><th>Cidadão</th><th>CPF</th><th>Status</th><th>Assinatura</th></tr></thead><tbody>${linhas}</tbody></table><div class="acoes"><button id="acao-imprimir">Imprimir / Salvar em PDF</button></div></body></html>`);
    janela.document.close();
    prepararJanelaImpressao(janela, { autoImprimir: false });
    registrarLog("imprimir_lista_dia", { dataISO: hojeISO(), quantidade: lista.length });
}

// Exportacao da lista (auditoria de 16/10/2026, LGPD-05). O CSV levava nome,
// CPF, nascimento, telefone e e-mail de todo mundo filtrado, e o arquivo sai
// do controle do sistema (Downloads, pen drive, e-mail). O padrao agora vai
// sem CPF, nascimento e e-mail, que a rotina da recepcao nao usa; a versao
// completa pede confirmacao e fica registrada no log.
const COLUNAS_EXPORTACAO = [
    ["Semana", d => semanaAno(d.dataISO)],
    ["Mes", d => String(d.dataISO || "").slice(0, 7)],
    ["Data", d => dataBrISO(d.dataISO)],
    ["Hora", d => d.hora],
    ["Status", d => statusLabel(statusValor(d))],
    ["Protocolo", d => d.protocolo || ""],
    ["Nome", d => d.nome],
    ["CPF", d => d.cpf, "completo"],
    ["Nascimento", d => dataNascBR(d.dataNasc), "completo"],
    ["Telefone", d => d.telefone],
    ["Email", d => d.email || "", "completo"],
    ["Manual", d => (d.insercaoManual ? "Sim" : "Não")],
    ["Bloqueado Ate", d => (d.bloqueadoAte ? dataBrISO(d.bloqueadoAte) : "")],
    ["Alterado Por", d => d.alteradoPor || d.statusAtualizadoPor || ""],
    ["Observacao Interna", d => d.observacaoInterna || ""]
];

function gerarCsvAgendamentos(lista, completo) {
    const colunas = COLUNAS_EXPORTACAO.filter(([, , so]) => completo || so !== "completo");
    const linhas = [colunas.map(([nome]) => nome).join(";")];
    lista.forEach(ag => {
        linhas.push(colunas.map(([, valor]) => csvCampo(valor(ag.dados))).join(";"));
    });
    const contar = status => lista.filter(ag => statusValor(ag.dados) === status).length;
    linhas.push("");
    linhas.push(csvCampo("TOTALIZADORES"));
    linhas.push(`${csvCampo("Total visível")};${lista.length}`);
    linhas.push(`${csvCampo("Agendados")};${contar("agendado")}`);
    linhas.push(`${csvCampo("Compareceram")};${contar("compareceu")}`);
    linhas.push(`${csvCampo("Vão voltar depois")};${contar("vai_voltar")}`);
    linhas.push(`${csvCampo("Não compareceram")};${contar("nao_compareceu")}`);
    // BOM para o Excel reconhecer UTF-8.
    return String.fromCharCode(0xFEFF) + linhas.join(String.fromCharCode(10)) + String.fromCharCode(10);
}

function baixarCsvAgendamentos(csv, nomeArquivo) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    link.download = nomeArquivo;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1500);
}

function exportarExcel() {
    const lista = agendamentosFiltrados();
    baixarCsvAgendamentos(gerarCsvAgendamentos(lista, false), "Agendamentos_Filtrados_Recepcao_CIN.csv");
    registrarLog("exportar_excel", { quantidade: lista.length, completo: false });
}

async function exportarExcelCompleto() {
    const lista = agendamentosFiltrados();
    const confirmar = await confirmarPainel(
        `O arquivo terá CPF, data de nascimento e e-mail de ${lista.length} pessoa(s). Use só quando for indispensável (por exemplo, conferência com o Instituto de Identificação), guarde em local protegido e apague depois do uso. A exportação fica registrada no histórico.`,
        { titulo: "Exportar com dados pessoais", perigo: true, textoConfirmar: "Exportar completo" }
    );
    if (!confirmar) return;
    baixarCsvAgendamentos(gerarCsvAgendamentos(lista, true), "Agendamentos_COMPLETO_dados_pessoais_CIN.csv");
    registrarLog("exportar_excel", { quantidade: lista.length, completo: true });
}


// ---------------------------------------------------------------------------
// Delegacao de cliques
//
// Nenhum elemento do painel carrega onclick embutido: cada botao declara
// data-acao (e os argumentos em data-*), e este ouvinte unico resolve a chave
// contra o registro abaixo. E o que permite tirar 'unsafe-inline' do
// script-src no CSP -- com onclick no atributo, o navegador precisa avaliar
// codigo vindo do HTML.
//
// As funcoes continuam com a assinatura que sempre tiveram; quem converte o
// dataset em argumento e o registro, nao elas.
// ---------------------------------------------------------------------------

const ACOES_CLIQUE = {
    // Sessao e navegacao
    fazerLogin, fazerLogout, alternarTema,
    enviarVerificacaoEmail, conferirEmailVerificado,
    carregarMetricasAbertura,
    vista: el => mostrarVistaPainel(el.dataset.vista),
    carregarRgPronto,
    marcarRgPronto: el => alterarRgPronto(el.dataset.id, false),
    desfazerRgPronto: el => alterarRgPronto(el.dataset.id, true),

    // Conversas do WhatsApp
    carregarConversas: () => carregarConversas(),
    conversasMais: () => carregarConversas({ mais: true }),
    "abrir-conversa": el => abrirConversa(el.dataset.id),
    voltarConversas: () => voltarConversas(),
    atualizarConversa: () => { registrarUsoConversas(); carregarConversaAberta({ comAgenda: true }); },
    mensagensAntigas: () => carregarMensagensAntigas(),
    irAoFimDaConversa: () => irAoFimDaConversa(),
    enviarConversa: () => enviarConversa(),
    retomarRobo: () => retomarRobo(),

    "menu-perfil": () => alternarMenuPerfil(),
    abrirAtalhos, fecharAtalhos,

    // Atendimentos do dia
    "dia-fila": el => mudarDiaFila(Number(el.dataset.passo)),
    "filtro-situacao": el => { filtroSituacaoFila = el.dataset.situacao || "todos"; renderFilaHoje(); },
    atualizarAgora,

    // Lista de agendamentos
    listarAgendamentos, exportarExcel, exportarExcelCompleto, imprimirListaHoje, enviarLembretesAmanha,
    buscarHistoricoAgendamento, limparFiltros, alternarMaisFiltros,
    "filtro-rapido": el => filtroRapidoPainel(el.dataset.tipo),
    "acoes-lista": () => alternarAcoesDaLista(),

    // Acoes sobre um agendamento
    "alterar-status": el => comTravaDeAtendimento(el.dataset.id, () => alterarStatus(el.dataset.id, el.dataset.status)),
    "abrir-detalhes": el => abrirDetalhes(el.dataset.id, el),
    fecharDetalhes,
    "aplicar-status": el => comTravaDeAtendimento(el.dataset.id, () => aplicarStatusDetalhes(el.dataset.id)),
    "copiar-contato": el => copiarContatoFila(el),
    abrirObservacao: el => abrirObservacao(el.dataset.id),
    abrirRemarcacao: el => abrirRemarcacao(el.dataset.id),
    abrirZapLembrete: el => abrirZapLembrete(el.dataset.id),
    abrirZapBloqueio: el => abrirZapBloqueio(el.dataset.id),
    liberarBloqueio: el => comTravaDeAtendimento(el.dataset.id, () => liberarBloqueio(el.dataset.id)),
    cancelarAgendamentoPainel: el => comTravaDeAtendimento(el.dataset.id, () => cancelarAgendamentoPainel(el.dataset.id)),
    emitirComprovanteDaLista: el => emitirComprovanteDaLista(el.dataset.id),
    emitirDeclaracaoComparecimentoDaLista: el => emitirDeclaracaoComparecimentoDaLista(el.dataset.id),

    // Encaixe manual, remarcacao e observacao
    abrirModal, fecharModal, salvarManual,
    fecharRemarcacao, salvarRemarcacao,
    fecharObservacao, salvarObservacao,
    confirmacao: el => resolverConfirmacao(el.dataset.valor === "true"),
    resetarTimerInatividade,

    // Configuracao
    irParaConfiguracaoAgenda, voltarConfigHub,
    "abrir-config": el => abrirConfig(el.dataset.painel),
    carregarAgendaGestao, adicionarDataAgenda, abrirModalLoteFlex,
    fecharModalLoteFlex, gerarPreviaLote, salvarLoteFlexivel,
    salvarAvisoNovasVagas, salvarAvisoPopup, desativarAvisoPopup,
    salvarAutomacaoSemanal, salvarPreferenciasOperacionais,
    adicionarSemanaPausada, adicionarDataBloqueada, adicionarPeriodoBloqueado,
    removerSemanaPausada: el => removerSemanaPausada(Number(el.dataset.indice)),
    removerDataBloqueada: el => removerDataBloqueada(Number(el.dataset.indice)),
    removerPeriodoBloqueado: el => removerPeriodoBloqueado(Number(el.dataset.indice)),

    // Grade de atendimento
    salvarGradeAtendimento, descartarEdicaoGrade, personalizarDiaGrade,
    voltarDiaGradePadrao, gerarHorariosGrade, adicionarHorarioGrade,
    selecionarDiaGrade: el => selecionarDiaGrade(el.dataset.dia),
    removerHorarioGrade: el => removerHorarioGrade(Number(el.dataset.indice)),
    editarGradeSalva: el => editarGradeSalva(el.dataset.inicio),
    excluirGradeAtendimento: el => excluirGradeAtendimento(el.dataset.inicio),

    // Relatorios
    carregarLogsAdmin
};

// Campos de formulario seguem a mesma regra: data-input e data-change em vez
// de oninput/onchange embutidos. As duas chaves saem do mesmo registro porque
// a mesma acao aparece nos dois eventos, conforme o tipo do campo.
// Busca de Agendamentos: com o periodo cheio (ate 900 linhas) cada redesenho
// leva ~45 ms; esperar 150 ms sem digitar evita redesenhar a cada tecla. A
// lista do dia tem poucas dezenas de linhas e continua instantanea.
let timerBuscaLista = null;
function buscarNaLista() {
    clearTimeout(timerBuscaLista);
    timerBuscaLista = setTimeout(renderTabelaAgendamentos, agendamentosCache.length > 150 ? 150 : 0);
}

const ACOES_CAMPO = {
    renderFilaHoje, renderTabelaAgendamentos, buscarNaLista, buscarRgPronto, atualizarPreviaAvisoPopup,
    filtrarConversas: el => filtrarConversas(el),
    ajustarCampoConversa: el => ajustarCampoConversa(el),
    alternarProgramacaoData, alternarProgramacaoAviso, alternarProgLoteFlex,
    alterarVigenciaGrade: el => alterarVigenciaGrade(el),
    alterarDataInicioGrade: el => alterarDataInicioGrade(el),
    editarHoraGrade: el => editarHoraGrade(el),
    editarVagasGrade: el => editarVagasGrade(el),
    mascaraCPF: el => mascaraCPF(el),
    mascaraTel: el => mascaraTel(el),
    mascaraData: el => mascaraData(el),
    alternarAtalhosTeclado: el => alternarAtalhosTeclado(el)
};

function despacharCampo(evento, atributo) {
    const alvo = evento.target instanceof Element ? evento.target : null;
    const campo = alvo ? alvo.closest(`[data-${atributo}]`) : null;
    if (!campo) return;
    const executar = ACOES_CAMPO[campo.dataset[atributo]];
    if (typeof executar !== "function") {
        console.warn("Acao de campo desconhecida:", campo.dataset[atributo]);
        return;
    }
    executar(campo, evento);
}

document.addEventListener("input", evento => despacharCampo(evento, "input"));
document.addEventListener("change", evento => despacharCampo(evento, "change"));

document.addEventListener("click", evento => {
    const alvo = evento.target instanceof Element ? evento.target : null;
    const gatilho = alvo ? alvo.closest("[data-acao]") : null;
    const acao = gatilho ? gatilho.dataset.acao : "";

    // Fecha os menus abertos, menos quando o clique foi no proprio gatilho do
    // menu. Antes isso vinha de event.stopPropagation() no onclick; agora a
    // ordem e explicita, o que tambem evita depender da ordem de registro dos
    // ouvintes.
    if (acao !== "menu-perfil") fecharMenuPerfil();
    if (acao !== "acoes-lista") fecharAcoesDaLista();

    if (!gatilho) return;
    if (ACOES_MUTACAO_AGENDA.has(acao) && !exigirAgendaGestaoCarregada()) return;
    const executar = ACOES_CLIQUE[acao];
    if (typeof executar !== "function") {
        console.warn("Acao de clique desconhecida:", acao);
        return;
    }
    executar(gatilho, evento);
});
