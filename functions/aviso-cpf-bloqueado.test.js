"use strict";

// Aviso de quem tenta agendar com o CPF bloqueado por falta. Ele deixou de abrir
// em novembro de 2026: o botao chamava uma funcao que tinha saido do arquivo.
// Desde 23/12/2026 diz o motivo, a data em que a pessoa volta a agendar e para
// onde ir se precisar do RG antes.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const raiz = path.resolve(__dirname, "..");
const site = fs.readFileSync(path.join(raiz, "public", "index.html"), "utf8");
const servidor = fs.readFileSync(path.join(raiz, "functions", "index.js"), "utf8");

function extrairFuncao(codigo, nome) {
  const inicio = codigo.indexOf(`function ${nome}(`);
  assert.notEqual(inicio, -1, `Funcao ${nome} nao encontrada.`);
  let nivel = 0;
  for (let i = codigo.indexOf("{", codigo.indexOf(")", inicio)); i < codigo.length; i++) {
    if (codigo[i] === "{") nivel++;
    if (codigo[i] === "}" && --nivel === 0) return codigo.slice(inicio, i + 1);
  }
  throw new Error(`Fim de ${nome} nao encontrado.`);
}

// A mensagem vem da funcao real do servidor: se o texto de la mudar e a data
// deixar de ser encontrada, este teste acusa.
class HttpsError extends Error {
  constructor(code, message, details) { super(message); Object.assign(this, { code, details }); }
}
const erroCpfBloqueado = new Function("HttpsError", "TIPO_CPF_BLOQUEADO", [
  extrairFuncao(servidor, "mensagemCpfBloqueado"),
  extrairFuncao(servidor, "erroCpfBloqueado"),
  "return erroCpfBloqueado;"
].join("\n"))(HttpsError, "cpf-bloqueado");

// Desde janeiro de 2027 o aviso e uma pagina (mostrarRecusa), nao uma janela:
// o "Entendi" devolvia a pessoa a um botao que so podia falhar de novo.
function abrirAviso(bloqueio) {
  let mostrado = null;
  const caminhos = [];
  const contato = /const SECRETARIA_AGENDA_RG = \{[\s\S]*?\};/.exec(site);
  assert.ok(contato, "contato da Secretaria nao encontrado.");
  const exibir = new Function("mostrarRecusa", "voltarAoInicioRecarregando", "corrigirDadosDepoisDaRecusa", [
    contato[0],
    extrairFuncao(site, "dataPorExtenso"),
    extrairFuncao(site, "exibirBloqueioCPF"),
    "return exibirBloqueioCPF;"
  ].join("\n"))((opcoes) => { mostrado = opcoes; }, () => caminhos.push("inicio"), (campo) => caminhos.push(`corrigir:${campo}`));
  exibir({ mensagem: erroCpfBloqueado(bloqueio).message });
  assert.ok(mostrado, "o aviso nao abriu.");
  return { ...mostrado, caminhos, texto: [mostrado.titulo, mostrado.destaque, mostrado.mensagem].join("\n") };
}

test("com o nascimento certo, o aviso diz o motivo e a data em que libera", () => {
  const aviso = abrirAviso({ nascimentoConfere: true, dataLiberacao: "15/05/2027" });
  assert.equal(aviso.titulo, "Agendamento bloqueado");
  assert.equal(aviso.destaque, "Você pode agendar de novo a partir de 15 de maio de 2027.");
  assert.match(aviso.mensagem, /falta sem cancelamento/);
  assert.match(aviso.mensagem, /A espera é de 2 meses/);
});

test("sem o nascimento certo, o aviso nao confirma falta nem data daquele CPF", () => {
  const aviso = abrirAviso({ nascimentoConfere: false, dataLiberacao: "15/05/2027" });
  assert.equal(aviso.titulo, "Não foi possível agendar com este CPF");
  assert.ok(!aviso.destaque);
  assert.doesNotMatch(aviso.texto, /2027|maio|O motivo é/);
  assert.match(aviso.mensagem, /Confira se o CPF e a data de nascimento estão certos/);
});

test("nos dois casos o aviso manda ir ate a Secretaria, com endereco e telefone, sem mandar ligar", () => {
  for (const nascimentoConfere of [true, false]) {
    const aviso = abrirAviso({ nascimentoConfere, dataLiberacao: "15/05/2027" });
    assert.match(aviso.mensagem, /Secretaria de Desenvolvimento Econômico de Itanhandu também faz RG\. Vá até lá para se informar/);
    assert.match(aviso.mensagem, /Rua Nicolau Scarpa, 332, Centro\nDas 8h às 17h\nTelefone: \(35\) 3361-4523/);
    assert.doesNotMatch(aviso.texto, /\bUAI\b|\blig(ue|ar)\b/i);
    // Nenhum botao leva a um telefone. Com a data, o caminho e voltar ao inicio;
    // sem ela, o primeiro caminho e conferir o CPF e o nascimento.
    assert.deepEqual(aviso.botoes.map((b) => [b.texto, b.href]), nascimentoConfere
      ? [["Voltar ao início", undefined]]
      : [["Conferir meus dados", undefined], ["Voltar ao início", undefined]]);
    aviso.botoes.forEach((b) => b.acao());
    assert.deepEqual(aviso.caminhos, nascimentoConfere ? ["inicio"] : ["corrigir:inp-cpf", "inicio"]);
  }
});

test("a data sai por extenso e recusa o que nao e data", () => {
  const dataPorExtenso = new Function(`${extrairFuncao(site, "dataPorExtenso")}; return dataPorExtenso;`)();
  assert.equal(dataPorExtenso("01/03/2027"), "1º de março de 2027");
  assert.equal(dataPorExtenso("09/12/2027"), "9 de dezembro de 2027");
  for (const invalida of ["", undefined, "15/13/2027", "2027-05-15"]) assert.equal(dataPorExtenso(invalida), "");
});

test("o aviso abre com o foco no botao, fecha por ele e comeca do titulo", () => {
  const criar = (tag) => ({
    tag, filhos: [], textContent: "",
    appendChild(filho) { this.filhos.push(filho); },
    prepend(filho) { this.filhos.unshift(filho); },
    querySelector() { return this.filhos[0]; },
    focus() { this.focado = true; },
    classList: { remove() {} }
  });
  const elementos = new Map();
  const caixa = { scrollTop: 300 };
  const documento = {
    getElementById(id) { if (!elementos.has(id)) elementos.set(id, criar(id)); return elementos.get(id); },
    createElement: criar,
    querySelector: (seletor) => (seletor === ".modal-caixa" ? caixa : null)
  };
  let fechou = 0;
  const modal = new Function("document", "modalEstaAberto", "esconderModalGlobal",
    `let modalOnDismiss = null, focoAntesDoModal = null; ${extrairFuncao(site, "modal")}; return modal;`
  )(documento, () => false, () => { fechou++; });

  modal({ titulo: "T", destaque: "D", mensagem: "M", botoes: [{ texto: "Entendi" }] });

  const [entendi] = elementos.get("modal-botoes").filhos;
  assert.deepEqual([entendi.tag, entendi.type, entendi.focado], ["button", "button", true]);
  entendi.onclick();
  assert.equal(fechou, 1);
  // O destaque entra dentro da mensagem, que e o que o leitor de tela anuncia.
  const [destaque] = elementos.get("modal-mensagem").filhos;
  assert.deepEqual([destaque.tag, destaque.className, destaque.textContent], ["strong", "modal-destaque", "D"]);
  assert.equal(caixa.scrollTop, 0, "Em celular pequeno a leitura comeca no titulo, nao nos botoes.");
});

// Medido em 28/12/2026: em tela de 360px o "(35)" fechava uma linha e o numero abria a outra,
// na recusa por limite de celular. Todo telefone que o programa escreve vai dentro de .nq.
test("telefone escrito pelo programa fica inteiro na linha", () => {
  const comTelefoneInteiro = new Function(`${extrairFuncao(site, "comTelefoneInteiro")}; return comTelefoneInteiro;`)();
  assert.equal(comTelefoneInteiro("use outro número de celular ou fale com a Câmara pelo WhatsApp (35) 3504-0397."),
    'use outro número de celular ou fale com a Câmara pelo WhatsApp <span class="nq">(35) 3504-0397</span>.');
  assert.equal(comTelefoneInteiro("Por exemplo: (35) 99999-0000"), 'Por exemplo: <span class="nq">(35) 99999-0000</span>');
  assert.equal(comTelefoneInteiro("Telefone: (35) 3361-4523<br>e (35) 3504-0397"),
    'Telefone: <span class="nq">(35) 3361-4523</span><br>e <span class="nq">(35) 3504-0397</span>');
  assert.equal(comTelefoneInteiro("Sem telefone aqui: 14h30, 04/01/2027."), "Sem telefone aqui: 14h30, 04/01/2027.");
  assert.match(site, /\.nq \{ white-space: nowrap; \}/, "A classe que segura o numero na linha saiu do CSS.");
  // Os dois lugares que escrevem texto com telefone: sempre depois de textoSeguro, nunca antes.
  assert.match(extrairFuncao(site, "mostrarRecusa"), /comTelefoneInteiro\(textoSeguro\(bloco\)\)/);
  assert.match(extrairFuncao(site, "definirErroDoCampo"), /\.innerHTML = comTelefoneInteiro\(textoSeguro\(texto\)\);/);
  // E os telefones que o programa escreve sao os que a regra reconhece.
  for (const telefone of ["(35) 3504-0397", "(35) 3361-4523", "(35) 99999-0000"]) {
    assert.ok(site.includes(telefone), `O telefone ${telefone} nao esta mais na pagina: rever este teste.`);
    assert.equal(comTelefoneInteiro(telefone), `<span class="nq">${telefone}</span>`);
  }
});

test("a recusa e uma pagina: titulo, destaque, paragrafos e os caminhos em botoes", () => {
  const criar = (tag) => ({ tag, filhos: [], innerHTML: "", appendChild(filho) { this.filhos.push(filho); } });
  const elementos = new Map();
  const documento = {
    getElementById(id) { if (!elementos.has(id)) elementos.set(id, criar(id)); return elementos.get(id); },
    createElement: criar
  };
  const chamadas = [];
  const mostrarRecusa = new Function("document", "textoSeguro", "mudarAba", "nomearAba", "window", "focarConteudo",
    `${extrairFuncao(site, "comTelefoneInteiro")}; ${extrairFuncao(site, "mostrarRecusa")}; return mostrarRecusa;`
  )(documento, (texto) => String(texto || "").replace(/</g, "&lt;"), (aba) => chamadas.push(`aba:${aba}`),
    (nome) => chamadas.push(`nome:${nome}`), { scrollTo: () => chamadas.push("topo") }, (id) => chamadas.push(`foco:${id}`));

  const tocados = [];
  mostrarRecusa({
    titulo: "Agendamento <bloqueado>",
    destaque: "Você pode agendar de novo a partir de 15 de maio de 2027.",
    mensagem: "Primeiro parágrafo.\n\nSegundo:\nlinha de baixo\n\nOu fale com a Câmara pelo WhatsApp (35) 3504-0397.",
    botoes: [
      { texto: "Conferir meus dados", acao: () => tocados.push("conferir") },
      { texto: "Outro caminho", acao: () => tocados.push("outro") },
      { texto: "Voltar ao início", acao: () => tocados.push("inicio"), discreto: true }
    ]
  });
  const html = elementos.get("recusa-conteudo").innerHTML;
  // O que vem de fora entra como texto, nunca como marcacao.
  assert.match(html, /<h2 class="titulo foco-etapa" id="titulo-recusa" tabindex="-1">Agendamento &lt;bloqueado><\/h2>/);
  assert.match(html, /<p class="recusa-destaque">Você pode agendar de novo a partir de 15 de maio de 2027\.<\/p>/);
  assert.match(html, /<p class="paragrafo">Primeiro parágrafo\.<\/p><p class="paragrafo">Segundo:<br>linha de baixo<\/p>/);
  // O telefone nao parte no meio: "(35)" numa linha e o numero na outra.
  assert.match(html, /<p class="paragrafo">Ou fale com a Câmara pelo WhatsApp <span class="nq">\(35\) 3504-0397<\/span>\.<\/p>/);
  // O primeiro botao e o caminho principal; o discreto vira link, fora da fila de botoes.
  const botoes = elementos.get("recusa-botoes").filhos;
  assert.deepEqual(botoes.map((b) => [b.tag, b.type, b.className, b.textContent]), [
    ["button", "button", "btn-principal azul", "Conferir meus dados"],
    ["button", "button", "btn-principal cinza", "Outro caminho"]
  ]);
  const links = elementos.get("recusa-links").filhos;
  assert.deepEqual(links.map((b) => [b.className, b.textContent]), [["link", "Voltar ao início"]]);
  [...botoes, ...links].forEach((b) => b.onclick());
  assert.deepEqual(tocados, ["conferir", "outro", "inicio"]);
  // A pagina troca, ganha nome na aba do navegador e o foco vai para o titulo.
  assert.deepEqual(chamadas, ["aba:recusa", "nome:Agendamento <bloqueado>", "topo", "foco:titulo-recusa"]);
  // Nao ha Voltar numa recusa: os caminhos sao os botoes dela.
  assert.match(site, /\.sem-volta \.abas \{ display: none; \}/);
  assert.match(extrairFuncao(site, "mudarAba"), /sistema\.classList\.toggle\("sem-volta", aba === "recusa"\);/);
});

test("CPF que ja tem horario e teto por celular tambem viram pagina, com o caminho para corrigir", () => {
  const confirmar = extrairFuncao(site, "confirmarAgendamento");
  // As janelas "Voce ja tem um agendamento" e "Erro" sairam desses tres casos.
  assert.equal(confirmar.split("mostrarRecusaDeCpfJaAgendado();").length - 1, 2);
  assert.match(confirmar, /if \(erroLimiteAgendamento\(e\)\) \{[^}]*mostrarRecusaDeLimite\(e\);/);
  assert.doesNotMatch(confirmar, /Você já tem um agendamento|Ir para cancelar/);
  const jaTem = extrairFuncao(site, "mostrarRecusaDeCpfJaAgendado");
  assert.match(jaTem, /titulo: "Este CPF já tem um horário marcado"/);
  assert.match(jaTem, /\{ texto: "Ver meu horário", acao: verHorarioComDadosDoPasso1 \}/);
  // CPF digitado errado tambem cai aqui: a pessoa precisa de um caminho para corrigir.
  assert.match(jaTem, /\{ texto: "Conferir meus dados", acao: \(\) => corrigirDadosDepoisDaRecusa\("inp-cpf"\) \}/);
  const limite = extrairFuncao(site, "mostrarRecusaDeLimite");
  assert.match(limite, /\{ texto: "Trocar o celular", acao: \(\) => corrigirDadosDepoisDaRecusa\("inp-tel"\) \}/);
  assert.match(limite, /fale com a Câmara pelo WhatsApp \(35\) 3504-0397\./);
});

// Quem le o aviso costuma perguntar ao robo em seguida: os tres tem de mandar
// para o mesmo lugar, com o mesmo telefone.
test("site, Guia e robo mandam ir ao mesmo lugar, com o mesmo telefone", () => {
  const ler = (...partes) => fs.readFileSync(path.join(raiz, ...partes), "utf8").replace(/\r\n/g, "\n");
  const contato = /const SECRETARIA_AGENDA_RG = \{([\s\S]*?)\};/.exec(site)[1];
  const telefone = /telefone: "([^"]+)"/.exec(contato)[1];
  const endereco = /endereco: "([^"]+)"/.exec(contato)[1];

  const trechos = {
    guia: ler("editorial", "conteudo", "guia", "consultar-ou-cancelar.md").split("## Faltei sem cancelar\n")[1].split("\n## ")[0],
    base: ler("whatsapp", "robo", "conhecimento.md").split("**Faltou e está bloqueado**\n")[1].split("\n\n")[0],
    respostaPronta: ler("whatsapp", "n8n", "codigo-entrada", "resposta-do-agendamento.js").split("case 'faltou':")[1].split("break;")[0],
    menu: ler("whatsapp", "n8n", "montar-entrada.mjs").split("'O que apareceu na tela?',")[1].split("].join")[0]
  };
  for (const [onde, trecho] of Object.entries(trechos)) {
    assert.match(trecho, /Secretaria de Desenvolvimento Econômico/, onde);
    assert.ok(trecho.includes(telefone), onde + ": telefone diferente do site.");
    assert.ok(trecho.includes(endereco), onde + ": endereco diferente do site.");
    // Pedido do responsavel em 23/12/2026: a pessoa vai ate la para se informar.
    assert.match(trecho, /[Vv](á|ai) até/, onde);
    assert.doesNotMatch(trecho, /\blig(ue|ar)\b/i, onde);
  }
  assert.doesNotMatch(contato + trechos.guia + trechos.respostaPronta, /UAI/);
  // Desde 23/12/2026 a base inteira indica a Secretaria, nunca um posto de outra cidade.
  assert.doesNotMatch(ler("whatsapp", "robo", "conhecimento.md"), /\bUAIs?\b|Itajub|Varginha|Três Corações/);

  // A base cita a Secretaria em mais de um lugar: o numero e sempre o mesmo.
  const citacoes = ler("whatsapp", "robo", "conhecimento.md").split("\n").filter((linha) => linha.includes("Secretaria de Desenvolvimento Econômico"));
  assert.ok(citacoes.length >= 2);
  for (const linha of citacoes) {
    for (const numero of linha.match(/\(\d{2}\) \d{4,5}-\d{4}/g) || []) assert.equal(numero, telefone, linha.slice(0, 60));
  }

  // O que vai para o n8n e o arquivo gerado, nao a fonte.
  for (const gerado of ["robo/cidinho.json", "n8n/cin-whatsapp-entrada.json"]) {
    assert.ok(ler("whatsapp", ...gerado.split("/")).includes(telefone), gerado + " ficou para tras: gere de novo.");
  }
});
