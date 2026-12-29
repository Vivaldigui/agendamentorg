// Painel da recepcao rodando 100% local, com dados ficticios.
//
// Sobe os emuladores (Auth, Firestore, Functions) num projeto demo-, semeia
// um dia de atendimento inventado e serve public/ em http://localhost:5050.
// Abra http://localhost:5050/painel?emulador e entre com a conta de teste
// abaixo. Nada aqui toca a nuvem: o projeto demo- nao existe no Google, e o
// painel so usa os emuladores com ?emulador em localhost (ver recepcao.js).
//
// A aba Conversas fala com um WhatsApp de mentira (porta 5051, so nesta
// maquina): conversas inventadas, guardadas na memoria. Nenhuma mensagem sai
// daqui para o n8n, para o WAHA ou para um telefone de verdade.
//
// Uso (na raiz do projeto, com Java 11+ no PATH e functions/node_modules):
//   node scripts/painel-local.js
//
// O servidor estatico nao aplica a CSP do firebase.json de proposito: ela
// bloquearia as conexoes com os emuladores em 127.0.0.1. A CSP de producao e
// verificada pelos testes (functions/csp-painel.test.js).

"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const { spawn } = require("node:child_process");

const RAIZ = path.resolve(__dirname, "..");
const PUBLICO = path.join(RAIZ, "public");
const PORTA = Number(process.env.PORTA_PAINEL || 5050);
const PORTA_ZAP = PORTA + 1;
const TOKEN_ZAP = "token-ficticio-do-painel-local-com-mais-de-32-caracteres";
const PROJETO = "demo-agendamento-cin";

// Conta de teste do emulador (so existe no Auth emulado).
const CONTA_TESTE = { email: "recepcao@teste.local", senha: "painel-local-2026", nome: "Recepção Teste" };

const TIPOS = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon",
  ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml"
};

function servir() {
  const servidor = http.createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    let caminho = decodeURIComponent(url.pathname);
    if (caminho === "/painel") caminho = "/recepcao.html";
    if (caminho.endsWith("/")) caminho += "index.html";
    const arquivo = path.normalize(path.join(PUBLICO, caminho));
    if (!arquivo.startsWith(PUBLICO)) { res.writeHead(403).end(); return; }
    fs.readFile(arquivo, (erro, conteudo) => {
      if (erro) { res.writeHead(404, { "Content-Type": "text/plain" }).end("404"); return; }
      res.writeHead(200, { "Content-Type": TIPOS[path.extname(arquivo)] || "application/octet-stream", "Cache-Control": "no-store" });
      res.end(conteudo);
    });
  });
  servidor.listen(PORTA, () => console.log(`\nPainel local: http://localhost:${PORTA}/painel?emulador`));
}

function esperarPorta(porta, limiteMs = 120000) {
  const inicio = Date.now();
  return new Promise((resolve, reject) => {
    const tentar = () => {
      const s = net.connect(porta, "127.0.0.1");
      s.once("connect", () => { s.end(); resolve(); });
      s.once("error", () => {
        s.destroy();
        if (Date.now() - inicio > limiteMs) reject(new Error(`Porta ${porta} nao respondeu.`));
        else setTimeout(tentar, 1000);
      });
    };
    tentar();
  });
}

function hojeSaoPaulo(deslocamentoDias = 0) {
  const d = new Date(Date.now() + deslocamentoDias * 86400000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(d);
}

function minutosAgoraSaoPaulo() {
  const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .format(new Date()).split(":").map(Number);
  return h * 60 + m;
}

const hhmm = (min) => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

function cpfValido(semente) {
  const base = String(100000000 + semente * 7919).slice(-9).split("").map(Number);
  const dig = (nums, peso) => { const r = 11 - (nums.reduce((t, n, i) => t + n * (peso - i), 0) % 11); return r >= 10 ? 0 : r; };
  const d1 = dig(base, 10);
  const d2 = dig([...base, d1], 11);
  const c = [...base, d1, d2].join("");
  return `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}`;
}

// Celular do agendamento ficticio numero n, so os digitos (DDD + numero).
const celularSemeado = (n) => `359${String(8000 + n).padStart(4, "0")}${String(1000 + n * 37).slice(-4)}`;

// Nomes inventados: nenhum dado real.
const NOMES = [
  "Ana Paula Ficticia", "Bruno Exemplo Souza", "Carla Demonstracao Lima", "Diego Teste Ferreira",
  "Eduarda Modelo Rocha", "Fabio Simulado Alves", "Gabriela Prova Nunes", "Heitor Amostra Dias",
  "Isabela Ensaio Moreira", "Joao Fantasia Castro", "Karen Rascunho Pires", "Lucas Esboco Ramos",
  "Marina Teste Campos", "Nicolas Exemplo Melo", "Olivia Ficticia Barros", "Paulo Demonstracao Cruz"
];

async function semear() {
  process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080";
  process.env.FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099";
  const modulos = path.join(RAIZ, "functions", "node_modules");
  const { initializeApp } = require(path.join(modulos, "firebase-admin", "lib", "app"));
  const { getAuth } = require(path.join(modulos, "firebase-admin", "lib", "auth"));
  const { getFirestore } = require(path.join(modulos, "firebase-admin", "lib", "firestore"));
  const { telefoneDocId } = require(path.join(RAIZ, "functions", "limites-agendamento.js"));
  initializeApp({ projectId: PROJETO });
  const auth = getAuth();
  const db = getFirestore();

  try { await auth.deleteUser((await auth.getUserByEmail(CONTA_TESTE.email)).uid); } catch (_) {}
  await auth.createUser({ email: CONTA_TESTE.email, password: CONTA_TESTE.senha, emailVerified: true, displayName: CONTA_TESTE.nome });
  await db.collection("admins").doc(CONTA_TESTE.email).set({ ativo: true });

  const hoje = hojeSaoPaulo();
  const dias = [0, 1, 2, 3].map(hojeSaoPaulo);
  const agora = minutosAgoraSaoPaulo();
  // Grade de hoje em volta da hora atual, para existir "proximo atendimento".
  const inicio = Math.max(8 * 60, Math.floor((agora - 120) / 15) * 15);
  const horasHoje = Array.from({ length: 10 }, (_, i) => hhmm(Math.min(inicio + i * 25, 23 * 60 + 30)));
  const horasOutros = ["14:30", "14:55", "15:20", "15:45", "16:10", "16:35"];
  await db.collection("configuracoes").doc("agenda").set({
    dias,
    gradesAtendimento: [
      { inicio: hojeSaoPaulo(-30), horarios: horasOutros.map((hora) => ({ hora, vagas: 1 })), porDiaSemana: {} },
      { inicio: hoje, horarios: horasHoje.map((hora) => ({ hora, vagas: 1 })), porDiaSemana: {} },
      { inicio: dias[1], horarios: horasOutros.map((hora) => ({ hora, vagas: 1 })), porDiaSemana: {} }
    ],
    automacaoSemanal: { ativa: true, horaAbertura: "08:00", diasSemana: [2, 3, 4, 5], semanasPausadas: [], datasBloqueadas: [], periodosBloqueados: [] },
    dataNovasVagas: "02/11/2026",
    responsavelPosto: "Responsável Teste",
    atualizado: new Date().toISOString()
  });

  const status = ["compareceu", "compareceu", "nao_compareceu", "vai_voltar", "agendado", "agendado", "agendado", "agendado", "cancelado", "agendado"];
  let n = 0;
  const lote = db.batch();
  const criar = (dataISO, hora, st, extra = {}) => {
    const id = `demo${String(++n).padStart(3, "0")}`;
    const dados = {
      nome: NOMES[(n - 1) % NOMES.length], cpf: cpfValido(n), telefone: celularSemeado(n).replace(/^(\d\d)(\d{5})(\d{4})$/, "($1) $2-$3"),
      email: n % 3 === 0 ? `pessoa${n}@exemplo.test` : "", dataNasc: `19${60 + (n % 40)}-0${1 + (n % 9)}-1${n % 9}`,
      dataISO, hora, slotId: `${dataISO}_${hora}`, protocolo: `CIN-DEMO${String(n).padStart(4, "0")}`, status: st,
      criado: new Date(Date.now() - n * 3600000).toISOString(), statusAtualizadoEm: new Date().toISOString(), ...extra
    };
    if (st === "cancelado") dados.ativo = false;
    if (st === "nao_compareceu") Object.assign(dados, { bloqueioAtivo: true, bloqueioCpf: dados.cpf.replace(/\D/g, ""), bloqueadoAte: hojeSaoPaulo(182), bloqueioMotivo: "Não comparecimento", bloqueioDataFalta: `${dataISO.split("-").reverse().join("/")} ${hora}` });
    lote.set(db.collection("dados_cidadaos").doc(id), dados);
    // O indice por celular que o site grava ao marcar: a aba Conversas acha o
    // horario da pessoa por ele.
    lote.set(db.collection("telefones_agendados").doc(telefoneDocId(celularSemeado(n))), { agendamentoIds: [id] });
    if (st !== "cancelado") lote.set(db.collection("vagas_ocupadas").doc(dados.slotId), { dataISO, hora, agendamentoId: id, contabilizaVaga: true, origem: "publico" });
  };
  horasHoje.forEach((hora, i) => criar(hoje, hora, status[i], i === 5 ? { observacaoInterna: "Trazer certidão de casamento atualizada." } : {}));
  criar(hoje, hhmm(Math.min(inicio + 60, 23 * 60)), "agendado", { insercaoManual: true, slotId: "manual_x" });
  horasOutros.slice(0, 4).forEach((hora) => criar(dias[1], hora, "agendado"));
  horasOutros.slice(0, 2).forEach((hora) => criar(dias[2], hora, "agendado"));
  await lote.commit();
  console.log(`Semeado: ${n} agendamentos ficticios (${hoje} e proximos dias) e a conta de teste.`);
}

// No Windows, o JDK instalado pelo winget pode ainda nao estar no PATH do
// processo atual.
function javaNoPath() {
  if (process.platform !== "win32") return process.env.PATH;
  const base = "C:\\Program Files\\Microsoft";
  try {
    const jdk = fs.readdirSync(base).filter((d) => /^jdk-/.test(d)).sort().pop();
    if (jdk) return `${path.join(base, jdk, "bin")};${process.env.PATH}`;
  } catch (_) {}
  return process.env.PATH;
}

// O emulador de Functions pergunta os parametros (defineBoolean etc.) que
// nao achar em .env; sem terminal, ele trava. functions/.env.local so e lido
// pelo emulador (e esta no .gitignore): convite de avaliacao desligado.
function garantirEnvLocalDoEmulador() {
  const cabecalho = "# Criado por scripts/painel-local.js; so o emulador le este arquivo.\n";
  const env = path.join(RAIZ, "functions", ".env.local");
  const atual = fs.existsSync(env) ? fs.readFileSync(env, "utf8") : cabecalho;
  // Avisos do WhatsApp desligados; as conversas apontam para o WhatsApp de
  // mentira deste script (endereco http local, aceito so no emulador).
  const completar = (arquivo, conteudo, linhas) => {
    const nomeDe = (linha) => linha.split("=")[0] + "=";
    const novas = linhas.filter((linha) => !conteudo.split(/\r?\n/).some((existente) => existente.startsWith(nomeDe(linha))));
    if (novas.length || !fs.existsSync(arquivo)) fs.writeFileSync(arquivo, conteudo.replace(/\n?$/, "\n") + novas.join("\n") + (novas.length ? "\n" : ""));
  };
  completar(env, atual, [
    "AVALIACAO_GOOGLE_ATIVA=false", "AVALIACAO_GOOGLE_URL=https://example.test/avaliacao",
    "WHATSAPP_CIN_MODO=desligado", "WHATSAPP_CIN_TELEFONES_TESTE=", "WHATSAPP_CIN_WEBHOOK_URL=https://example.test/webhook",
    "WHATSAPP_CIN_ROBO_TOKEN_SHA256=", `WHATSAPP_CIN_CONVERSAS_URL=http://127.0.0.1:${PORTA_ZAP}/webhook/cin-whatsapp-conversas`
  ]);
  // Segredos ficticios: o emulador nao vai ao Secret Manager com eles.
  const segredos = path.join(RAIZ, "functions", ".secret.local");
  const ficticio = "valor-ficticio-do-emulador-com-mais-de-32-caracteres";
  completar(segredos, fs.existsSync(segredos) ? fs.readFileSync(segredos, "utf8") : cabecalho, [
    "AVALIACAO_N8N_WEBHOOK_URL=https://example.test/webhook", `AVALIACAO_N8N_TOKEN=${ficticio}`,
    `AVALIACAO_DESTINATARIO_CHAVE=${ficticio}`, `WHATSAPP_CIN_N8N_TOKEN=${TOKEN_ZAP}`
  ]);
}

// ---- WhatsApp de mentira ---------------------------------------------------
// Imita o fluxo CinWhatsConversa (whatsapp/n8n/cin-whatsapp-conversas.json):
// mesmas acoes e mesmas respostas, com conversas inventadas. Os nomes entre
// parenteses dizem o que cada conversa simula.
function conversasDeMentira() {
  const agora = Date.now();
  const min = 60000;
  const hora = 60 * min;
  const dia = 24 * hora;
  let seq = 0;
  const m = (quando, origem, texto, extra = {}) => ({ id: `falsa_${++seq}`, quando, origem, tipo: "texto", texto, situacao: origem === "pessoa" ? "" : "read", ...extra });
  const conversas = [];
  const nova = (digitos, nome, mensagens, extra = {}) => conversas.push({ id: `55${digitos}@c.us`, nome, mensagens, pausadoAte: 0, saiu: false, ...extra });
  // Como o WhatsApp guarda numero antigo: sem o nono digito.
  const semNono = (n) => celularSemeado(n).slice(0, 2) + celularSemeado(n).slice(3);
  const menu = "Olá! Sou o assistente virtual do RG da Câmara de Itanhandu.\n\n*1* Marcar horário\n*2* Documentos\n*3* Ver ou cancelar meu horário\n*4* Endereço e horário de atendimento";

  nova(semNono(12), "Bruno Exemplo Souza", [
    m(agora - 50 * min, "pessoa", "boa tarde, que documento eu levo?"),
    m(agora - 50 * min + 4000, "sistema", "Leve a *certidão de nascimento ou de casamento* original, em bom estado.\n\nA 1ª via da nova identidade é _gratuita_."),
    m(agora - 6 * min, "pessoa", "e criança precisa ir junto?")
  ]);
  nova(semNono(1), "Ana Paula Ficticia", [
    m(agora - 3 * hora, "pessoa", "oi"),
    m(agora - 3 * hora + 3000, "sistema", menu),
    m(agora - 3 * hora + 40000, "pessoa", "3"),
    m(agora - 3 * hora + 44000, "sistema", "Seu horário: hoje. Para cancelar, responda *cancelar*.")
  ]);
  nova("35900000004", "Diego Teste (fotos e áudio)", [
    m(agora - 26 * hora, "pessoa", "minha certidão está assim, serve?", { tipo: "foto" }),
    m(agora - 26 * hora + 5000, "sistema", "Eu só leio texto. Se a certidão estiver *rasgada, apagada ou plastificada*, peça a 2ª via no cartório antes de vir."),
    m(agora - 25 * hora, "pessoa", "", { tipo: "áudio" }),
    m(agora - 25 * hora + 30000, "pessoa", "", { tipo: "figurinha" }),
    m(agora - 24 * hora, "pessoa", "Comprovante.pdf", { tipo: "documento" }),
    m(agora - 24 * hora + 20000, "pessoa", "", { tipo: "localização" })
  ]);
  nova("35900000005", "Eduarda Modelo (robô parado)", [
    m(agora - 2 * dia, "pessoa", "preciso falar com uma pessoa"),
    m(agora - 2 * dia + 3 * min, "celular", "Olá! Aqui é da recepção. Pode falar.", { situacao: "read" }),
    m(agora - 2 * dia + 9 * min, "pessoa", "meu pai é acamado, como faz o RG dele?")
  ], { pausadoAte: agora + 20 * hora });
  nova("35900000006", "Fábio Simulado (mandou SAIR)", [
    m(agora - 4 * dia, "sistema", "Lembrete: seu horário para o RG é amanhã, às 14h30."),
    m(agora - 4 * dia + hora, "pessoa", "SAIR"),
    m(agora - 4 * dia + hora + 3000, "sistema", "Pronto: você não recebe mais os avisos automáticos.")
  ], { saiu: true });
  conversas.push({ id: "100200300400500@lid", nome: "", pausadoAte: 0, saiu: false, mensagens: [m(agora - 5 * dia, "pessoa", "oi, é do RG?"), m(agora - 5 * dia + 3000, "sistema", menu)] });
  nova("35900000008", "Gabriela Prova (o envio falha)", [m(agora - 6 * dia, "pessoa", "bom dia"), m(agora - 6 * dia + 3000, "sistema", menu)]);
  nova("35900000009", "Heitor Amostra (o envio sai, a resposta se perde)", [m(agora - 7 * dia, "pessoa", "boa noite"), m(agora - 7 * dia + 3000, "sistema", menu)]);
  nova("35900000010", "Isabela Ensaio (o envio demora)", [m(agora - 8 * dia, "pessoa", "tem vaga?"), m(agora - 8 * dia + 3000, "sistema", "As vagas abrem toda segunda-feira, às 8h, pelo site.")]);
  nova("35900000011", "João Fantasia (texto esquisito)", [
    m(agora - 9 * dia, "pessoa", "<img src=x onerror=alert(1)> <b>negrito de mentira</b> <script>alert(2)</script>"),
    m(agora - 9 * dia + min, "pessoa", "*negrito* _itálico_ ~riscado~ e 2*3*4 não é negrito"),
    m(agora - 9 * dia + 2 * min, "pessoa", "https://exemplo.test/um-endereco-muito-comprido-sem-espaco-nenhum-para-ver-se-quebra-a-linha-direito-no-celular-e-no-computador"),
    m(agora - 9 * dia + 3 * min, "pessoa", "linha 1\nlinha 2\n\nlinha 4 depois de uma em branco 😀"),
    m(agora - 9 * dia + 4 * min, "sistema", "Mensagem que não chegou.", { situacao: "error" }),
    m(agora - 9 * dia + 5 * min, "sistema", "Enviada, ainda não entregue.", { situacao: "server" }),
    m(agora - 9 * dia + 6 * min, "sistema", "Entregue, ainda não lida.", { situacao: "device" })
  ]);
  nova("35900000012", "Karen Rascunho (sem mensagem)", []);
  // Conversa comprida: tres paginas de 50, para o botao das mensagens antigas.
  const longa = [];
  for (let i = 0; i < 130; i += 1) longa.push(m(agora - 12 * dia + i * 17 * min, i % 3 === 2 ? "sistema" : "pessoa", `Mensagem ${i + 1} de 130 da conversa comprida.`));
  nova(semNono(3), "Carla Demonstracao (conversa comprida)", longa);
  nova(semNono(9), "Diego Teste Ferreira", [m(agora - 400 * dia, "pessoa", "obrigado pelo atendimento!"), m(agora - 400 * dia + 3000, "sistema", "A Câmara agradece. Até a próxima!")]);
  // Mais de 50 conversas, para o botao "Mais conversas".
  for (let i = 0; i < 64; i += 1) {
    nova(`359000001${String(i).padStart(2, "0")}`, i % 7 === 0 ? "" : `${NOMES[i % NOMES.length].split(" ")[0]} Conversa ${i + 1}`, [
      m(agora - (13 + i) * dia, "pessoa", `Pergunta inventada número ${i + 1}.`),
      m(agora - (13 + i) * dia + 3000, "sistema", `Resposta inventada número ${i + 1}.`)
    ]);
  }
  return conversas;
}

function servirWhatsappDeMentira() {
  const conversas = conversasDeMentira();
  let seq = 0;
  // Mesmas regras do fluxo (whatsapp/n8n/codigo-conversas/comum.js).
  const telefoneDoChat = (id) => {
    if (!/@c\.us$/.test(id)) return "";
    let d = String(id).split("@")[0].replace(/\D/g, "");
    if (d.length > 11 && d.startsWith("55")) d = d.slice(2);
    if (d.length === 10 && /^[6-9]/.test(d.slice(2))) d = d.slice(0, 2) + "9" + d.slice(2);
    return /^[1-9]{2}9\d{8}$/.test(d) ? "55" + d : "";
  };
  const umaLinha = (texto, limite) => String(texto || "").replace(/\s+/g, " ").replace(/[*_~`]/g, "").trim().slice(0, limite);
  // O que o painel enviou vai de "enviada" a "lida" em alguns segundos.
  const situacaoAgora = (msg) => (!msg.doPainel ? msg.situacao : (Date.now() - msg.quando > 12000 ? "read" : (Date.now() - msg.quando > 4000 ? "device" : "server")));
  const responder = (res, status, corpo) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(corpo)); };

  const atender = (pedido, res) => {
    const limite = Math.max(1, Math.min(100, Math.trunc(Number(pedido.limite)) || 50));
    const pulo = Math.max(0, Math.trunc(Number(pedido.pulo)) || 0);
    if (pedido.acao === "conversas") {
      const ordenadas = conversas.map((c) => ({ c, u: c.mensagens[c.mensagens.length - 1] }))
        .sort((a, b) => (b.u ? b.u.quando : 0) - (a.u ? a.u.quando : 0));
      const pagina = ordenadas.slice(pulo, pulo + limite);
      return responder(res, 200, {
        conversas: pagina.map(({ c, u }) => ({
          id: c.id, nome: umaLinha(c.nome, 80), telefone: telefoneDoChat(c.id), quando: u ? u.quando : 0,
          ultima: u ? { texto: u.tipo === "texto" ? umaLinha(u.texto, 140) : `[${u.tipo}]${u.texto ? " " + umaLinha(u.texto, 140) : ""}`, origem: u.origem } : null
        })),
        temMais: pagina.length >= limite
      });
    }
    const c = conversas.find((conversa) => conversa.id === pedido.chatId);
    if (pedido.acao === "mensagens") {
      const todas = c ? c.mensagens : [];
      const pagina = todas.slice(Math.max(0, todas.length - pulo - limite), Math.max(0, todas.length - pulo));
      return responder(res, 200, {
        mensagens: pagina.map((msg) => ({ id: msg.id, quando: msg.quando, origem: msg.origem, tipo: msg.tipo, texto: msg.texto, situacao: situacaoAgora(msg) })),
        temMais: pagina.length >= limite,
        telefone: telefoneDoChat(pedido.chatId || ""),
        pausadoAte: c && c.pausadoAte > Date.now() ? new Date(c.pausadoAte).toISOString() : "",
        saiu: Boolean(c && c.saiu)
      });
    }
    if (pedido.acao === "retomar") {
      if (c) c.pausadoAte = 0;
      return responder(res, 200, { ok: true });
    }
    if (pedido.acao !== "enviar") return responder(res, 400, { erro: "acao_invalida" });
    const texto = typeof pedido.texto === "string" ? pedido.texto.trim() : "";
    if (!texto || texto.length > 1500) return responder(res, 400, { erro: "texto_invalido" });
    if (!c) return responder(res, 409, { erro: "sem_conversa" });
    if (/o envio falha/.test(c.nome)) return responder(res, 502, { erro: "waha", detalhe: "falha simulada" });
    c.pausadoAte = Date.now() + 24 * 3600000;
    const enviada = { id: `painel_${++seq}`, quando: Date.now(), origem: "sistema", tipo: "texto", texto, situacao: "server", doPainel: true };
    c.mensagens.push(enviada);
    // A pessoa "responde" 8 segundos depois: da para ver a mensagem nova chegar.
    setTimeout(() => c.mensagens.push({ id: `resposta_${++seq}`, quando: Date.now(), origem: "pessoa", tipo: "texto", texto: "Entendi, obrigada!", situacao: "" }), 8000);
    if (/a resposta se perde/.test(c.nome)) return responder(res, 502, { erro: "waha", detalhe: "resposta perdida (simulada)" });
    const pronto = () => responder(res, 200, { enviado: true, mensagemId: enviada.id, pausadoAte: new Date(c.pausadoAte).toISOString() });
    return /o envio demora/.test(c.nome) ? setTimeout(pronto, 6000) : pronto();
  };

  http.createServer((req, res) => {
    let bruto = "";
    req.on("data", (parte) => { bruto += parte; if (bruto.length > 20000) req.destroy(); });
    req.on("end", () => {
      if (req.method !== "POST" || req.headers["x-cin-token"] !== TOKEN_ZAP) return responder(res, 401, { erro: "nao_autorizado" });
      let pedido;
      try { pedido = JSON.parse(bruto || "{}"); } catch (_) { return responder(res, 400, { erro: "acao_invalida" }); }
      return atender(pedido && typeof pedido === "object" ? pedido : {}, res);
    });
  }).listen(PORTA_ZAP, "127.0.0.1", () => console.log(`WhatsApp de mentira (conversas inventadas): http://127.0.0.1:${PORTA_ZAP}`));
}

async function principal() {
  process.env.PATH = javaNoPath();
  garantirEnvLocalDoEmulador();
  const emuladores = spawn(`firebase emulators:start --only auth,firestore,functions --project ${PROJETO}`, {
    cwd: RAIZ, shell: true, stdio: ["ignore", "inherit", "inherit"]
  });
  const encerrar = () => { emuladores.kill(); process.exit(0); };
  process.on("SIGINT", encerrar);
  process.on("SIGTERM", encerrar);
  await Promise.all([esperarPorta(9099), esperarPorta(8080), esperarPorta(5001)]);
  await semear();
  servirWhatsappDeMentira();
  servir();
  console.log(`Conta de teste: ver CONTA_TESTE em scripts/painel-local.js`);
}

principal().catch((erro) => { console.error(erro); process.exit(1); });
