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

function abrirAviso(bloqueio) {
  let mostrado = null;
  const contato = /const SECRETARIA_AGENDA_RG = \{[\s\S]*?\};/.exec(site);
  assert.ok(contato, "contato da Secretaria nao encontrado.");
  const exibir = new Function("modal", [
    contato[0],
    extrairFuncao(site, "dataPorExtenso"),
    extrairFuncao(site, "exibirBloqueioCPF"),
    "return exibirBloqueioCPF;"
  ].join("\n"))((opcoes) => { mostrado = opcoes; });
  exibir({ mensagem: erroCpfBloqueado(bloqueio).message });
  assert.ok(mostrado, "o aviso nao abriu.");
  return { ...mostrado, texto: [mostrado.titulo, mostrado.destaque, mostrado.mensagem].join("\n") };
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
    assert.deepEqual(aviso.botoes.map((b) => [b.texto, b.href]), [["Entendi", undefined]]);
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

// Quem le o aviso costuma perguntar ao robo em seguida: os tres tem de mandar
// para o mesmo lugar, com o mesmo telefone.
test("site, Guia e robo mandam ir ao mesmo lugar, com o mesmo telefone", () => {
  const ler = (...partes) => fs.readFileSync(path.join(raiz, ...partes), "utf8").replace(/\r\n/g, "\n");
  const contato = /const SECRETARIA_AGENDA_RG = \{([\s\S]*?)\};/.exec(site)[1];
  const telefone = /telefone: "([^"]+)"/.exec(contato)[1];
  const endereco = /endereco: "([^"]+)"/.exec(contato)[1];
  assert.ok(contato.includes("tel:+55" + telefone.replace(/\D/g, "")), "O telefone da tela liga para outro numero.");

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
