"use strict";

// Cartao "Tem vaga?", a primeira resposta da pagina de agendamento (23/12/2026).
// Quase toda visita chega sem vaga aberta: o cartao diz se tem e quando abre a
// proxima. Sem vaga o formulario some da tela, entao esconder no momento errado e
// o maior risco: quem acabou de marcar a ultima vaga precisa continuar vendo o
// codigo.
//
// Desde a reformulacao de janeiro de 2027 a resposta e um texto com a data em
// letra grande, no lugar do cartao com folhinha, e a tela sem vaga diz quantas
// vagas a proxima abertura traz e para quais dias. A resposta e a primeira tela
// ("inicio"): o formulario saiu dela e virou o passo 1, que comeca pelo botao
// "Marcar meu horario" (com vaga) ou "Adiantar meus dados" (dia da abertura e
// agenda demorando). Sem vaga o botao some, pela mesma classe sem-formulario
// que antes escondia o formulario.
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
// esperaDeVerdade: usa as telas reais de "Liberando vagas" e de erro da agenda, no lugar dos contadores.
function montar({ agora, abre = "data a definir", dias = {}, estado = "valido", largura = 390, esperaDeVerdade = false }) {
  const elementos = new Map();
  const pegar = (id) => { if (!elementos.has(id)) elementos.set(id, elemento()); return elementos.get(id); };
  const registro = { rolagens: 0, eventos: [], arquivos: [], janelas: [], contador: [], liberando: 0, erros: 0 };
  const relogio = { iso: agora };
  const api = new Function("relogio", "registro", "pegar", "estadoInicial", `
    let ESTADO_AGENDA_PUBLICA = estadoInicial.estado;
    let DATA_NOVAS_VAGAS = estadoInicial.abre;
    let DISPONIBILIDADE_PUBLICA = { porData: {}, totalVagasRestantes: 0 };
    let DIAS_DISPONIVEIS = [];
    let PROXIMA_ABERTURA = null;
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
    ${esperaDeVerdade
      ? `const HTML_LOADING = ""; const renderDatas = () => {};
         ${extrairFuncao("mostrarEstadoLiberandoVagas")}
         ${extrairFuncao("mostrarErroAtualizacaoAbertura")}`
      : `const mostrarEstadoLiberandoVagas = () => { registro.liberando++; };
         const mostrarErroAtualizacaoAbertura = () => { registro.erros++; };`}
    ${extrairFuncao("dataHoraICS")}
    ${extrairFuncao("telaDoAgendamento")}
    ${bloco}
    ${extrairFuncao("atualizarBannerVagas")}
    return {
      situacaoDaAgenda, fimDaSemanaISO, diaEMes, desenharVaga, escreverQuantoFalta, lembrarAbertura, medir, mostrarFormulario, atualizarBannerVagas,
      mostrarEstadoLiberandoVagas, mostrarErroAtualizacaoAbertura,
      normalizarProximaAbertura, intervaloDeDias,
      // O que o servidor manda em proximaAbertura, como chega ao site.
      proxima(valor) { PROXIMA_ABERTURA = normalizarProximaAbertura(valor); },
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
  // Como a pagina nasce: na primeira tela e sem o botao de comecar, ate saber.
  pegar("sistema-agendamento").className = "sem-formulario sem-vaga";
  const sistema = pegar("sistema-agendamento");
  return {
    ...api, registro, relogio, pegar,
    texto: () => pegar("banner-vagas").innerHTML.replace(/<br>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
    // "Da para comecar": o botao da primeira tela nao esta escondido.
    formulario: () => !sistema.classes.has("sem-formulario"),
    botao: () => pegar("btn-comecar").textContent,
    tela(nome) {
      pegar("sucesso-docs").style.display = nome === "sucesso" ? "block" : "none";
      pegar("dados-pessoais").style.display = nome === "dados" || nome === "confirmar" ? "block" : "none";
      pegar("dados-pessoais").className = nome === "confirmar" ? "modo-confirmar" : "";
      pegar("etapa-selecao").style.display = nome === "escolher" ? "block" : "none";
    }
  };
}

const LOTADO = { "2027-01-06": { "14:30": 0 }, "2027-01-07": { "15:45": 0 } };

test("sem vaga: diz a data da proxima e nao oferece comecar", () => {
  const p = montar({ agora: "2026-12-23T20:00", abre: "04/01/2027" });
  p.desenharVaga();
  const texto = p.texto();
  assert.match(texto, /^Agora não tem vaga\. As próximas abrem segunda, 4 de janeiro, às 8h Faltam 12 dias\./);
  assert.match(texto, /Até lá, a Câmara não faz RG\./);
  // A data e a parte grande da resposta: e ela que a pessoa procura.
  assert.match(p.pegar("banner-vagas").innerHTML, /<span class="data">segunda, 4 de janeiro, às\u00a08h<\/span>/);
  assert.match(texto, /Pôr lembrete no celular/);
  // Pedido do responsavel em 23/12/2026: o cartao fica so com a data e o lembrete.
  assert.doesNotMatch(texto, /Secretaria|Não pode esperar|\(35\)/);
  assert.equal(p.formulario(), false);
});

test("semana lotada: diz que acabou e que a vaga cancelada volta para a tela", () => {
  const p = montar({ agora: "2027-01-05T11:00", abre: "11/01/2027", dias: LOTADO });
  p.desenharVaga();
  assert.match(p.texto(), /^As vagas desta semana acabaram\. As próximas abrem segunda, 11 de janeiro, às 8h Faltam 6 dias\. Se alguém cancelar, a vaga volta a aparecer nesta tela\./);
  assert.equal(p.formulario(), false);
  // Dias da semana que vem, ja lotados: "desta semana" seria mentira.
  const depois = montar({ agora: "2026-12-30T11:00", dias: LOTADO });
  depois.desenharVaga();
  assert.match(depois.texto(), /^As vagas acabaram A data da próxima abertura ainda não foi marcada\. Se alguém cancelar, a vaga volta a aparecer nesta tela\./);
});

test("com vaga: lista os dias e oferece marcar", () => {
  const dias = { "2027-01-05": { "15:45": 0 }, "2027-01-06": { "14:30": 1, "14:45": 2 }, "2027-01-08": { "15:00": 1 } };
  const p = montar({ agora: "2027-01-05T11:00", abre: "11/01/2027", dias });
  p.desenharVaga();
  assert.equal(p.texto(), "Tem vaga nesta semana quarta, 6 de janeiro 3 vagas sexta, 8 de janeiro 1 vaga");
  assert.doesNotMatch(p.texto(), /terça/, "dia lotado nao entra na lista");
  assert.equal(p.formulario(), true);
  assert.equal(p.botao(), "Marcar meu horário");
  assert.ok(p.pegar("sistema-agendamento").classes.has("tem-vaga"));

  // Nos passos a pergunta nao e mais se tem vaga: a resposta sai da tela.
  for (const tela of ["dados", "escolher", "confirmar"]) {
    p.tela(tela);
    p.desenharVaga();
    assert.equal(p.pegar("banner-vagas").style.display, "none", tela);
    assert.equal(p.texto(), "", tela);
  }
  // De volta a primeira tela ela e desenhada de novo.
  p.tela("inicio");
  p.desenharVaga();
  assert.match(p.texto(), /^Tem vaga nesta semana/);
  assert.equal(p.pegar("banner-vagas").style.display, "flex");
});

test("uma vaga so: ja diz a hora", () => {
  const p = montar({ agora: "2027-01-05T11:00", dias: { "2027-01-07": { "15:45": 1 } } });
  p.desenharVaga();
  assert.match(p.texto(), /^Tem 1 vaga nesta semana quinta, 7 de janeiro às 15h45/);
  const cheia = montar({ agora: "2027-01-05T11:00", dias: { "2027-01-07": { "15:00": 1 } } });
  cheia.desenharVaga();
  assert.match(cheia.texto(), /às 15h$/);
});

test("vaga fora desta semana leva a data completa", () => {
  const p = montar({ agora: "2027-01-28T11:00", dias: { "2027-01-29": { "14:30": 1 }, "2027-02-01": { "14:30": 1 } } });
  p.desenharVaga();
  assert.match(p.texto(), /^Tem vaga sexta, 29 de janeiro 1 vaga segunda, 1º de fevereiro 1 vaga/);
  // A semana vai ate domingo, e o proprio domingo ainda e dela.
  assert.equal(montar({ agora: "2027-01-04T10:00" }).fimDaSemanaISO(), "2027-01-10");
  assert.equal(montar({ agora: "2027-01-10T10:00" }).fimDaSemanaISO(), "2027-01-10");
});

test("dia da abertura: antes das 8h diz a hora, e a pessoa ja pode adiantar os dados", () => {
  const p = montar({ agora: "2027-01-04T07:35", abre: "04/01/2027" });
  p.desenharVaga();
  assert.equal(p.texto(), "As vagas abrem hoje, às 8h da manhã Adiante seus dados agora: quando as vagas abrirem, os dias aparecem sozinhos, sem atualizar a página.");
  assert.equal(p.pegar("quanto-falta").textContent, "Faltam 25 minutos. ");
  assert.equal(p.formulario(), true);
  assert.equal(p.botao(), "Adiantar meus dados");

  // Passou das 8h e nada chegou: continua "hoje", sem prometer uma hora que passou.
  p.relogio.iso = "2027-01-04T08:06";
  p.desenharVaga();
  assert.match(p.texto(), /^As vagas abrem hoje Adiante seus dados/);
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
  assert.match(vespera.texto(), /As próximas abrem segunda, 1º de fevereiro, às 8h É amanhã\./);
});

test("quem marcou a ultima vaga continua vendo o codigo", () => {
  const p = montar({ agora: "2027-01-05T11:00", abre: "11/01/2027", dias: { "2027-01-07": { "15:45": 1 } } });
  p.desenharVaga();
  assert.equal(p.formulario(), true);
  p.tela("sucesso");
  p.agenda(LOTADO);
  p.desenharVaga();
  assert.equal(p.formulario(), true, "a tela do codigo fica dentro do bloco que a classe sem-formulario esconde");
  assert.equal(p.pegar("banner-vagas").style.display, "none");
  assert.equal(p.pegar("sucesso-docs").style.display, "block");
  assert.equal(p.registro.rolagens, 0);
  // O mesmo vale para quem esta escolhendo ou confirmando quando a vaga acaba:
  // ninguem e tirado da tela em que esta.
  for (const tela of ["escolher", "confirmar"]) {
    p.tela(tela);
    p.desenharVaga();
    assert.equal(p.formulario(), true, tela);
    assert.equal(p.registro.rolagens, 0, tela);
  }
  assert.equal(p.pegar("dados-pessoais").style.display, "block", "a conferencia continua na tela");
});

test("as vagas acabam enquanto a pessoa digita: volta para a resposta, leva ao topo e guarda os dados", () => {
  const p = montar({ agora: "2027-01-05T11:00", abre: "11/01/2027", dias: { "2027-01-07": { "15:45": 1 } } });
  p.desenharVaga();
  // A pessoa tocou em "Marcar meu horario" e esta no passo 1.
  p.tela("dados");
  p.pegar("sistema-agendamento").classList.toggle("em-passo", true);
  p.desenharVaga();
  p.pegar("inp-nome").value = "Maria de Teste";
  p.agenda(LOTADO);
  p.desenharVaga();
  assert.equal(p.pegar("dados-pessoais").style.display, "none", "o passo 1 sai da tela");
  assert.equal(p.pegar("sistema-agendamento").classes.has("em-passo"), false, "volta a primeira tela");
  assert.equal(p.pegar("banner-vagas").style.display, "flex");
  assert.match(p.texto(), /^As vagas desta semana acabaram\./);
  assert.match(p.texto(), /O que você digitou fica guardado enquanto esta página estiver aberta\./);
  assert.equal(p.formulario(), false);
  assert.equal(p.registro.rolagens, 1);
  p.desenharVaga();
  assert.equal(p.registro.rolagens, 1, "so rola quando a situacao muda");
  assert.equal(p.pegar("inp-nome").value, "Maria de Teste");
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

test("depois de Liberando vagas ou do erro da agenda, a resposta volta mesmo quando a situacao e a mesma", () => {
  // As duas telas de espera sao escritas no lugar da resposta, com a mesma
  // classe dela. desenharVaga so redesenha quando o texto muda: sem esquecer o
  // que tinha desenhado, a pagina ficava presa em "Liberando vagas" sempre que
  // a agenda voltava igual (reformulacao de janeiro de 2027).
  for (const espera of ["mostrarEstadoLiberandoVagas", "mostrarErroAtualizacaoAbertura"]) {
    const p = montar({ agora: "2027-01-04T07:40", abre: "04/01/2027", esperaDeVerdade: true });
    p.desenharVaga();
    const antes = p.texto();
    assert.match(antes, /^As vagas abrem hoje, às 8h da manhã/);
    p[espera]();
    assert.match(p.texto(), espera === "mostrarEstadoLiberandoVagas" ? /^Liberando vagas/ : /^Não foi possível atualizar a agenda/);
    // A agenda volta igual: mesma situacao, mesmo texto de antes.
    p.desenharVaga();
    assert.equal(p.texto(), antes, espera);
  }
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
  // "Antes de vir": o que levar, como chegar e o WhatsApp das duvidas, em linhas de lista.
  const links = /<nav class="links-rodape" aria-label="Mais informações">([\s\S]*?)<\/nav>/.exec(site)[1];
  assert.match(links, /<h2>Antes de vir<\/h2>/);
  for (const destino of ["/cin/documentos/", "https://www.google.com/maps/", "https://wa.me/5535984215361"]) {
    assert.ok(links.includes(`href="${destino}`), destino);
  }
  // Os outros destinos de sempre continuam na pagina: no topo e no rodape.
  const marcacao = site.replace(/<script[\s\S]*?<\/script>/g, "");
  for (const destino of ["/cin/documentos/", "/cin/como-agendar/", "/duvidas.html", "/cin/"]) {
    assert.ok(marcacao.includes(`href="${destino}"`), destino);
  }
  // O WhatsApp deixou de flutuar por cima do conteudo.
  assert.doesNotMatch(site, /zap-duvidas|position: fixed; right:/);
});

test("sem vaga, a tela diz quantas vagas a proxima abertura traz e para quais dias", () => {
  const p = montar({ agora: "2026-12-27T16:00", abre: "04/01/2027" });
  p.proxima({ dataISO: "2027-01-04", de: "2027-01-04", ate: "2027-01-08", dias: 5, vagas: 50 });
  p.desenharVaga();
  assert.match(p.texto(), /Faltam 8 dias\. Serão 50 vagas, para os dias 4 a 8 de janeiro\. Até lá, a Câmara não faz RG\./);

  // Servidor antigo, sem o campo: a frase some e o resto fica igual.
  const antigo = montar({ agora: "2026-12-27T16:00", abre: "04/01/2027" });
  antigo.desenharVaga();
  assert.match(antigo.texto(), /Faltam 8 dias\. Até lá, a Câmara não faz RG\./);

  // O numero e de outra abertura (copia velha no caminho): nao entra na tela.
  const outra = montar({ agora: "2026-12-27T16:00", abre: "11/01/2027" });
  outra.proxima({ dataISO: "2027-01-04", de: "2027-01-04", ate: "2027-01-08", vagas: 50 });
  outra.desenharVaga();
  assert.doesNotMatch(outra.texto(), /Serão|Será/);

  // Semana lotada: a frase que importa e a da vaga cancelada.
  const lotada = montar({ agora: "2027-01-05T11:00", abre: "11/01/2027", dias: LOTADO });
  lotada.proxima({ dataISO: "2027-01-11", de: "2027-01-11", ate: "2027-01-15", vagas: 50 });
  lotada.desenharVaga();
  assert.doesNotMatch(lotada.texto(), /Serão/);
});

test("a frase das vagas que abrem concorda em numero e atravessa o mes", () => {
  const p = montar({ agora: "2027-01-20T10:00", abre: "25/01/2027" });
  p.proxima({ dataISO: "2027-01-25", de: "2027-01-29", ate: "2027-02-02", vagas: 20 });
  p.desenharVaga();
  assert.match(p.texto(), /Serão 20 vagas, para os dias 29 de janeiro a 2 de fevereiro\./);
  p.proxima({ dataISO: "2027-01-25", de: "2027-01-27", ate: "2027-01-27", vagas: 1 });
  p.desenharVaga();
  assert.match(p.texto(), /Será 1 vaga, para o dia 27 de janeiro\./);
  assert.equal(p.intervaloDeDias("2027-02-01", "2027-02-05"), "1º a 5 de fevereiro");
});

test("proximaAbertura com formato estranho e ignorada", () => {
  const p = montar({ agora: "2026-12-27T16:00", abre: "04/01/2027" });
  const boa = { dataISO: "2027-01-04", de: "2027-01-04", ate: "2027-01-08", vagas: 50 };
  assert.deepEqual(p.normalizarProximaAbertura({ ...boa, dias: 5, sobra: "x" }), boa);
  const ruins = [null, undefined, "50", [], {}, { ...boa, vagas: 0 }, { ...boa, vagas: "50" }, { ...boa, vagas: 2.5 }, { ...boa, vagas: 99999 },
    { ...boa, dataISO: "04/01/2027" }, { ...boa, de: "2027-01-09" }, { ...boa, ate: "<b>" }];
  for (const ruim of ruins) assert.equal(p.normalizarProximaAbertura(ruim), null, JSON.stringify(ruim));
});
