"use strict";

// Cartao "Tem vaga?", a primeira resposta da pagina de agendamento (23/12/2026).
// Quase toda visita chega sem vaga aberta: o cartao diz se tem e quando abre a
// proxima. Sem vaga o formulario some da tela, entao esconder no momento errado e
// o maior risco: quem acabou de marcar a ultima vaga precisa continuar vendo o
// codigo.
//
// O bloco real do site e executado aqui com uma pagina de mentira.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const site = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");

function extrairFuncao(nome) {
  const marcador = `function ${nome}(`;
  const inicio = site.indexOf(marcador);
  assert.notEqual(inicio, -1, `Funcao ${nome} nao encontrada.`);
  const comeco = site.slice(inicio - 6, inicio) === "async " ? inicio - 6 : inicio;
  let nivel = 0;
  for (let i = site.indexOf("{", site.indexOf(") {", inicio)); i < site.length; i++) {
    if (site[i] === "{") nivel++;
    if (site[i] === "}" && --nivel === 0) return site.slice(comeco, i + 1);
  }
  throw new Error(`Fim da funcao ${nome} nao encontrado.`);
}

const bloco = site.slice(site.indexOf("// ---- Tem vaga? ---"), site.indexOf("async function atualizarBannerVagas("));

function elemento() {
  const classes = new Set();
  const atributos = {};
  return {
    style: { display: "" }, value: "", textContent: "", innerHTML: "", atributos, classes,
    set className(v) { classes.clear(); v.split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
    get className() { return [...classes].join(" "); },
    classList: {
      contains: (c) => classes.has(c),
      remove: (...cs) => cs.forEach((c) => classes.delete(c)),
      toggle: (c, liga) => { if (liga) classes.add(c); else classes.delete(c); }
    },
    setAttribute(nome, valor) { atributos[nome] = valor; },
    querySelector(seletor) { return this.innerHTML.includes(`class="${seletor.slice(1)}`) ? {} : null; }
  };
}

// dias: { "2027-01-07": { "15:45": 1, "16:00": 0 } }
function montar({ agora, abre = "data a definir", dias = {}, estado = "valido", largura = 390 }) {
  const elementos = new Map();
  const pegar = (id) => { if (!elementos.has(id)) elementos.set(id, elemento()); return elementos.get(id); };
  const registro = { rolagens: 0, eventos: [], arquivos: [], janelas: [], contador: [], liberando: 0, erros: 0 };
  const relogio = { iso: agora };
  const api = new Function("relogio", "registro", "pegar", "estadoInicial", `
    let ESTADO_AGENDA_PUBLICA = estadoInicial.estado;
    let DATA_NOVAS_VAGAS = estadoInicial.abre;
    let DISPONIBILIDADE_PUBLICA = { porData: {}, totalVagasRestantes: 0 };
    let DIAS_DISPONIVEIS = [];
    let atualizacaoAberturaEmCurso = null;
    const CAMPOS_DADOS_AGENDAMENTO = ["inp-nome", "inp-cpf"];
    const document = { getElementById: pegar, visibilityState: "visible" };
    const window = {
      scrollTo() { registro.rolagens++; },
      matchMedia: (consulta) => ({ matches: estadoInicial.largura >= Number(/^\\(min-width: (\\d+)px\\)$/.exec(consulta)[1]) })
    };
    const console = { warn(...partes) { throw new Error(partes.join(" ")); } };
    const firebase = { analytics: () => ({ logEvent: (...partes) => registro.eventos.push(partes) }) };
    const hojeISO = () => relogio.iso.slice(0, 10);
    const agoraServidorMs = () => Date.parse(relogio.iso + ":00-03:00");
    const disponibilidadeDia = (dataISO) => DISPONIBILIDADE_PUBLICA.porData[dataISO];
    const baixarArquivo = (nome, texto, tipo) => registro.arquivos.push({ nome, texto, tipo });
    const modal = (opcoes) => registro.janelas.push(opcoes);
    const iniciarContadorRegressivo = (data) => registro.contador.push(data);
    const mostrarEstadoLiberandoVagas = () => { registro.liberando++; };
    const mostrarErroAtualizacaoAbertura = () => { registro.erros++; };
    ${extrairFuncao("dataHoraICS")}
    ${extrairFuncao("telaDoAgendamento")}
    ${bloco}
    ${extrairFuncao("atualizarBannerVagas")}
    return {
      situacaoDaAgenda, fimDaSemanaISO, diaEMes, desenharVaga, escreverQuantoFalta, lembrarAbertura, medir, mostrarFormulario, atualizarBannerVagas,
      agenda(dias) {
        const porData = {};
        for (const [dataISO, horas] of Object.entries(dias)) {
          const horarios = Object.entries(horas).map(([hora, vagas]) => ({ hora, vagas, disponivel: vagas > 0 }));
          porData[dataISO] = { dataISO, horarios, vagas: horarios.reduce((t, h) => t + h.vagas, 0) };
        }
        DISPONIBILIDADE_PUBLICA = { porData, totalVagasRestantes: Object.values(porData).reduce((t, d) => t + d.vagas, 0) };
        DIAS_DISPONIVEIS = Object.keys(porData).sort();
      },
      estado(valor) { ESTADO_AGENDA_PUBLICA = valor; }
    };
  `)(relogio, registro, pegar, { estado, abre, largura });
  api.agenda(dias);
  pegar("dados-pessoais").style.display = "block";
  // Como a pagina nasce: sem o formulario, ate saber.
  pegar("sistema-agendamento").className = "sem-formulario sem-vaga";
  const sistema = pegar("sistema-agendamento");
  return {
    ...api, registro, relogio, pegar,
    texto: () => pegar("banner-vagas").innerHTML.replace(/<br>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
    formulario: () => !sistema.classes.has("sem-formulario"),
    tela(nome) {
      pegar("sucesso-docs").style.display = nome === "sucesso" ? "block" : "none";
      pegar("dados-pessoais").style.display = nome === "dados" || nome === "confirmar" ? "block" : "none";
      pegar("dados-pessoais").className = nome === "confirmar" ? "modo-confirmar" : "";
    }
  };
}

const LOTADO = { "2027-01-06": { "14:30": 0 }, "2027-01-07": { "15:45": 0 } };

test("sem vaga: diz a data da proxima e esconde o formulario", () => {
  const p = montar({ agora: "2026-12-23T20:00", abre: "04/01/2027" });
  p.desenharVaga();
  const texto = p.texto();
  assert.match(texto, /^Agora não tem vaga Próximas vagas em 4 de janeiro:/);
  assert.match(texto, /segunda-feira, às 8h da manhã Faltam 12 dias\./);
  assert.match(texto, /Até lá, a Câmara não faz RG\./);
  assert.match(texto, /Pôr lembrete no celular/);
  // Pedido do responsavel em 23/12/2026: o cartao fica so com a data e o lembrete.
  assert.doesNotMatch(texto, /Secretaria|Não pode esperar|\(35\)/);
  assert.equal(p.formulario(), false);
});

test("semana lotada: diz que acabou e que a vaga cancelada volta para a tela", () => {
  const p = montar({ agora: "2027-01-05T11:00", abre: "11/01/2027", dias: LOTADO });
  p.desenharVaga();
  assert.match(p.texto(), /^As vagas desta semana acabaram Próximas vagas em 11 de janeiro:/);
  assert.match(p.texto(), /Faltam 6 dias\./);
  assert.match(p.texto(), /Se alguém cancelar, a vaga volta a aparecer nesta tela\./);
  assert.equal(p.formulario(), false);
  // Dias da semana que vem, ja lotados: "desta semana" seria mentira.
  const depois = montar({ agora: "2026-12-30T11:00", dias: LOTADO });
  depois.desenharVaga();
  assert.match(depois.texto(), /^As vagas acabaram A data da próxima abertura ainda não foi marcada\./);
});

test("com vaga: lista os dias e mostra o formulario", () => {
  const dias = { "2027-01-05": { "15:45": 0 }, "2027-01-06": { "14:30": 1, "14:45": 2 }, "2027-01-08": { "15:00": 1 } };
  const p = montar({ agora: "2027-01-05T11:00", abre: "11/01/2027", dias });
  p.desenharVaga();
  assert.match(p.texto(), /^Tem vaga nesta semana quarta-feira, dia 6 3 vagas sexta-feira, dia 8 1 vaga Preencha os dados abaixo\./);
  assert.doesNotMatch(p.texto(), /terça-feira/, "dia lotado nao entra na lista");
  assert.equal(p.formulario(), true);
  assert.ok(p.pegar("sistema-agendamento").classes.has("tem-vaga"));

  p.tela("escolher");
  p.desenharVaga();
  assert.equal(p.texto(), "Tem vaga nesta semana Escolha o dia e a hora abaixo.");
});

test("uma vaga so: ja diz a hora", () => {
  const p = montar({ agora: "2027-01-05T11:00", dias: { "2027-01-07": { "15:45": 1 } } });
  p.desenharVaga();
  assert.match(p.texto(), /^Tem 1 vaga nesta semana quinta-feira, dia 7 às 15h45/);
  const cheia = montar({ agora: "2027-01-05T11:00", dias: { "2027-01-07": { "15:00": 1 } } });
  cheia.desenharVaga();
  assert.match(cheia.texto(), /às 15h Preencha/);
});

test("vaga fora desta semana leva a data completa", () => {
  const p = montar({ agora: "2027-01-28T11:00", dias: { "2027-01-29": { "14:30": 1 }, "2027-02-01": { "14:30": 1 } } });
  p.desenharVaga();
  assert.match(p.texto(), /^Tem vaga sexta-feira, 29 de janeiro 1 vaga segunda-feira, 1º de fevereiro 1 vaga/);
  // A semana vai ate domingo, e o proprio domingo ainda e dela.
  assert.equal(montar({ agora: "2027-01-04T10:00" }).fimDaSemanaISO(), "2027-01-10");
  assert.equal(montar({ agora: "2027-01-10T10:00" }).fimDaSemanaISO(), "2027-01-10");
});

test("dia da abertura: antes das 8h diz a hora, e o formulario fica aberto", () => {
  const p = montar({ agora: "2027-01-04T07:35", abre: "04/01/2027" });
  p.desenharVaga();
  assert.equal(p.texto(), "As vagas abrem hoje, às 8h da manhã Deixe os dados preenchidos abaixo e espere nesta tela: as vagas aparecem sozinhas.");
  assert.equal(p.pegar("quanto-falta").textContent, "Faltam 25 minutos. ");
  assert.equal(p.formulario(), true);
  p.tela("escolher");
  p.desenharVaga();
  assert.match(p.texto(), /Espere nesta tela: as vagas aparecem sozinhas\./);

  // Passou das 8h e nada chegou: continua "hoje", sem prometer uma hora que passou.
  p.relogio.iso = "2027-01-04T08:06";
  p.tela("dados");
  p.desenharVaga();
  assert.match(p.texto(), /^As vagas abrem hoje Deixe os dados/);
  assert.equal(p.pegar("quanto-falta").textContent, "");
});

test("data que ja passou nao e proxima abertura", () => {
  for (const abre of ["01/06/2026", "data a definir", "", undefined]) {
    const p = montar({ agora: "2026-12-23T20:00", abre: abre === undefined ? null : abre });
    p.desenharVaga();
    assert.match(p.texto(), /^Agora não tem vaga A data da próxima abertura ainda não foi marcada\. Quando for marcada, a data aparece nesta tela\./, String(abre));
    assert.doesNotMatch(p.texto(), /lembrete/);
    p.lembrarAbertura();
    assert.equal(p.registro.arquivos.length, 0);
  }
  // Vespera: "Faltam 1 dias" nao existe.
  const vespera = montar({ agora: "2027-01-31T20:00", abre: "01/02/2027" });
  vespera.desenharVaga();
  assert.match(vespera.texto(), /Próximas vagas em 1º de fevereiro:.*É amanhã\./);
});

test("quem marcou a ultima vaga continua vendo o codigo", () => {
  const p = montar({ agora: "2027-01-05T11:00", abre: "11/01/2027", dias: { "2027-01-07": { "15:45": 1 } } });
  p.desenharVaga();
  assert.equal(p.formulario(), true);
  p.tela("sucesso");
  p.agenda(LOTADO);
  p.desenharVaga();
  assert.equal(p.formulario(), true, "a tela do codigo fica dentro do bloco que o cartao esconde");
  assert.equal(p.pegar("banner-vagas").style.display, "none");
  assert.equal(p.registro.rolagens, 0);
  // O mesmo vale para quem esta escolhendo ou confirmando quando a vaga acaba.
  for (const tela of ["escolher", "confirmar"]) {
    p.tela(tela);
    p.desenharVaga();
    assert.equal(p.formulario(), true, tela);
  }
});

test("as vagas acabam enquanto a pessoa digita: avisa, leva ao topo e guarda os dados", () => {
  const p = montar({ agora: "2027-01-05T11:00", abre: "11/01/2027", dias: { "2027-01-07": { "15:45": 1 } } });
  p.desenharVaga();
  p.pegar("inp-nome").value = "Maria de Teste";
  p.agenda(LOTADO);
  p.desenharVaga();
  assert.match(p.texto(), /O que você digitou fica guardado enquanto esta página estiver aberta\./);
  assert.equal(p.formulario(), false);
  assert.equal(p.registro.rolagens, 1);
  p.desenharVaga();
  assert.equal(p.registro.rolagens, 1, "so rola quando a situacao muda");
});

test("o leitor de tela e avisado da situacao, nao de cada vaga que sai", () => {
  const p = montar({ agora: "2027-01-04T08:01", dias: { "2027-01-05": { "14:30": 3 } } });
  const banner = p.pegar("banner-vagas");
  p.desenharVaga();
  assert.equal(banner.atributos["aria-live"], "polite");
  p.agenda({ "2027-01-05": { "14:30": 2 } });
  p.desenharVaga();
  assert.match(p.texto(), /2 vagas/);
  assert.equal(banner.atributos["aria-live"], "off");
  p.agenda({ "2027-01-05": { "14:30": 0 } });
  p.desenharVaga();
  assert.equal(banner.atributos["aria-live"], "polite");
});

test("na duvida o formulario aparece", async () => {
  // Rede lenta ou servidor fora: quem espera a resposta ja pode preencher.
  for (const nome of ["mostrarEstadoLiberandoVagas", "mostrarErroAtualizacaoAbertura"]) {
    assert.match(extrairFuncao(nome), /mostrarFormulario\(\);/, nome);
  }
  assert.match(site, /setTimeout\(\(\) => \{ if \(ESTADO_AGENDA_PUBLICA === "desconhecido"\) mostrarFormulario\(\); \}, 2500\);\s*\n\s*await carregarConfig\(\);/);
  // Sem resposta do servidor nao da para prometer que as vagas estao abrindo.
  assert.match(extrairFuncao("mostrarEstadoLiberandoVagas"), /abrindo \? "Liberando vagas" : "Vendo se tem vaga"/);
  const p = montar({ agora: "2026-12-23T20:00", abre: "04/01/2027", estado: "erro" });
  await p.atualizarBannerVagas();
  assert.equal(p.registro.erros, 1);
  assert.deepEqual(p.registro.eventos, []);
});

test("a pagina nasce com o cartao e sem o formulario, e nao espera para sempre", () => {
  const corpo = site.slice(site.indexOf("<body"));
  assert.match(corpo, /<div id="sistema-agendamento" role="main" class="sem-formulario sem-vaga">/);
  assert.match(corpo, /<div id="banner-vagas" class="banner-vagas" aria-live="polite" data-nosnippet>\s*<div class="agora esperando"><h2 class="resposta">Vendo se tem vaga…<\/h2><\/div>/);
  assert.match(corpo, /Não deu para ver as vagas[\s\S]{0,200}Tentar de novo[\s\S]{0,60}\}, 20000\);/);
  // :has() nao existe em celular de alguns anos atras: quem esconde o formulario
  // ou o cartao nao pode depender dele.
  const regras = site.slice(0, site.indexOf("</style>")).split("\n").filter((linha) => /\.(sem-formulario|sem-vaga|tem-vaga|consultando|agora|ja-marcou)\b/.test(linha));
  assert.ok(regras.length > 20);
  for (const regra of regras) assert.doesNotMatch(regra, /:has\(/);
});

test("conta cada situacao uma vez por pagina aberta, sem dado da pessoa", async () => {
  const p = montar({ agora: "2026-12-23T20:00", abre: "04/01/2027" });
  // A copia local pode ter ate 3 minutos: so a resposta ao vivo conta.
  await p.atualizarBannerVagas({ iniciarAbertura: false });
  assert.deepEqual(p.registro.eventos, []);
  assert.deepEqual(p.registro.contador, []);
  await p.atualizarBannerVagas();
  await p.atualizarBannerVagas();
  assert.deepEqual(p.registro.eventos, [["vaga_fechada"]]);
  assert.deepEqual(p.registro.contador, ["04/01/2027", "04/01/2027"]);
  p.agenda({ "2027-01-05": { "14:30": 1 } });
  await p.atualizarBannerVagas();
  p.agenda(LOTADO);
  await p.atualizarBannerVagas();
  assert.deepEqual(p.registro.eventos, [["vaga_fechada"], ["vaga_disponivel"], ["vaga_acabou"]]);
});

test("o lembrete marca 10 minutos antes da abertura na agenda do celular", () => {
  const p = montar({ agora: "2026-12-23T20:00", abre: "04/01/2027" });
  p.lembrarAbertura();
  const [{ nome, texto, tipo }] = p.registro.arquivos;
  assert.equal(nome, "Vagas_RG_2027-01-04.ics");
  assert.match(tipo, /^text\/calendar/);
  const linhas = texto.split("\r\n");
  assert.deepEqual([linhas[0], linhas.at(-1)], ["BEGIN:VCALENDAR", "END:VCALENDAR"]);
  assert.ok(linhas.includes("DTSTART:20270104T075000") && linhas.includes("DTEND:20270104T082000"));
  assert.ok(linhas.every((linha) => linha.length <= 75), "linha longa quebra em calendario antigo");
  const [janela] = p.registro.janelas;
  assert.equal(janela.destaque, "Segunda-feira, 4 de janeiro, às 8h da manhã");
  assert.equal(janela.titulo, "Lembrete no celular");
  assert.match(janela.mensagem, /Se nada baixou, anote essa data\./);
  assert.deepEqual(p.registro.eventos, [["lembrete_vaga"]]);
});

test("no computador o lembrete fala em agenda, na mesma largura do layout", () => {
  const abertura = { agora: "2026-12-23T20:00", abre: "04/01/2027" };
  const computador = montar({ ...abertura, largura: 960 });
  computador.desenharVaga();
  assert.match(computador.texto(), /Pôr lembrete na agenda/);
  assert.doesNotMatch(computador.texto(), /celular/);
  computador.lembrarAbertura();
  const [janela] = computador.registro.janelas;
  assert.equal(janela.titulo, "Lembrete na agenda");
  assert.doesNotMatch(janela.mensagem, /celular/);

  const tablet = montar({ ...abertura, largura: 959 });
  tablet.desenharVaga();
  assert.match(tablet.texto(), /Pôr lembrete no celular/);
  assert.match(site, /@media \(min-width: 960px\) \{\s*body \{/, "o layout de computador mudou de medida");
});

test("o contador busca as vagas as 8h sem depender de nada na tela", () => {
  const relogio = { agora: Date.parse("2027-01-04T07:58:30-03:00") };
  class Data extends Date { constructor(...p) { super(...(p.length ? p : [relogio.agora])); } }
  const registro = { buscas: 0, escritos: [], parados: 0, tique: null };
  const iniciar = new Function("window", "Date", "setInterval", "clearInterval", "DIAS_DISPONIVEIS", "alvoContadorNovasVagas", "tentarAtualizarAbertura", "escreverQuantoFalta",
    `${extrairFuncao("iniciarContadorRegressivo")}; return iniciarContadorRegressivo;`)(
    {}, Data, (f) => { registro.tique = f; return 7; }, () => { registro.parados++; }, [],
    () => new Data("2027-01-04T08:00:00-03:00"), () => { registro.buscas++; }, (ms) => registro.escritos.push(ms));
  iniciar("04/01/2027");
  assert.deepEqual([registro.buscas, registro.escritos], [0, [90000]]);
  relogio.agora += 89000;
  registro.tique();
  assert.deepEqual([registro.buscas, registro.escritos.at(-1)], [0, 1000]);
  relogio.agora += 1000;
  registro.tique();
  assert.deepEqual([registro.buscas, registro.parados], [1, 1]);
});

test("os minutos so aparecem na ultima hora e so mudam quando o minuto muda", () => {
  const p = montar({ agora: "2027-01-04T06:00", abre: "04/01/2027" });
  let escritas = 0;
  let valor = "";
  Object.defineProperty(p.pegar("quanto-falta"), "textContent", { get: () => valor, set: (v) => { escritas++; valor = v; } });
  p.escreverQuantoFalta(61 * 60000);
  assert.deepEqual([valor, escritas], ["", 0]);
  p.escreverQuantoFalta(60 * 60000);
  assert.deepEqual([valor, escritas], ["Faltam 60 minutos. ", 1]);
  for (let s = 1; s < 60; s++) p.escreverQuantoFalta(60 * 60000 - s * 1000);
  assert.equal(escritas, 1, "o relogio anda de segundo em segundo, o texto nao");
  p.escreverQuantoFalta(59 * 60000);
  assert.deepEqual([valor, escritas], ["Faltam 59 minutos. ", 2]);
  p.escreverQuantoFalta(30000);
  assert.equal(valor, "Falta 1 minuto. ");
  p.escreverQuantoFalta(0);
  assert.equal(valor, "");
});

test("a pagina inicial fica sem os quadrados e sem as noticias, com o essencial em links", () => {
  assert.doesNotMatch(site, /servico-card|posts-guiadorg|guiadorg\.com\.br/);
  const links = /<nav class="links-rodape" aria-label="Mais informações">([\s\S]*?)<\/nav>/.exec(site)[1];
  for (const destino of ["/cin/documentos/", "/cin/como-agendar/", "/duvidas.html", "/cin/"]) {
    assert.ok(links.includes(`href="${destino}"`), destino);
  }
});
