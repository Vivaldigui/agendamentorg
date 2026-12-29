"use strict";

// Terceira chave de consulta e cancelamento do cidadao (CPF e nascimento nunca
// bastam).
//
// Ate agosto de 2026, validarFatorExtra existia mas nunca era chamada: aparecia
// uma unica vez em index.js, a propria definicao. E criarAgendamentoCidadao nao
// gravava protocolo -- so criarEncaixeManual gravava. Somadas, as duas coisas
// significavam que CPF + data de nascimento bastavam para consultar E cancelar
// o agendamento de qualquer pessoa. Registrado no handoff de 13/08/2026 e ainda
// presente no commit que atendeu a abertura de 24/08.
//
// A primeira correcao usou `if (!dados.protocolo) return;` como suposta
// retrocompatibilidade. A auditoria independente do mesmo dia mostrou que isso
// nao devolvia os antigos ao comportamento antigo: ignorava TAMBEM o telefone
// gravado, entao o bypass seguia aberto para todo documento sem protocolo --
// os 40 agendamentos ativos de 24/08. Pior, um teste deste arquivo consagrava
// esse comportamento como se fosse a intencao.
//
// De 24/08/2026 a 28/12/2026 o protocolo teve precedencia: agendamento com
// protocolo so abria com ele. Em 28/12/2026 o responsavel pediu a retirada do
// codigo do site (as pessoas se confundiam e achavam que tinham de leva-lo no
// dia do atendimento), e a chave passou a ser o CELULAR INFORMADO AO MARCAR:
//   telefone gravado confere  -> abre
//   protocolo gravado confere -> abre (a pagina antiga ainda aberta manda ele)
//   nenhum dos dois gravado   -> recusa; a recepcao resolve
//
// O que este arquivo segura: sem a terceira chave nada abre, a chave errada nao
// abre, a recusa e uma mensagem so, e o site nao mostra mais o codigo.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const raiz = path.resolve(__dirname, "..");
const backend = fs.readFileSync(path.join(__dirname, "index.js"), "utf8");
const sitePublico = fs.readFileSync(path.join(raiz, "public", "index.html"), "utf8");

function extrairFuncao(codigo, nome) {
  const inicio = codigo.indexOf(`function ${nome}(`);
  assert.notEqual(inicio, -1, `Funcao ${nome} nao encontrada.`);
  const abre = codigo.indexOf("{", inicio);
  let nivel = 0;
  for (let i = abre; i < codigo.length; i++) {
    if (codigo[i] === "{") nivel++;
    if (codigo[i] === "}") {
      nivel--;
      if (nivel === 0) return codigo.slice(inicio, i + 1);
    }
  }
  throw new Error(`Fim da funcao ${nome} nao encontrado.`);
}

function extrairBlocoExport(codigo, nome) {
  const inicio = codigo.indexOf(`exports.${nome} =`);
  assert.notEqual(inicio, -1, `Export ${nome} nao encontrado.`);
  const resto = codigo.slice(inicio + 1);
  const proxima = resto.search(/\n(?:exports\.|(?:async )?function |const )/);
  return proxima === -1 ? codigo.slice(inicio) : codigo.slice(inicio, inicio + 1 + proxima);
}

class ErroFalso extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const validarFatorExtra = new Function(
  "HttpsError",
  "ERRO_SEM_AGENDAMENTO",
  [
    extrairFuncao(backend, "digitosTelefone"),
    extrairFuncao(backend, "telefoneCanonico"),
    extrairFuncao(backend, "telefonesConferem"),
    extrairFuncao(backend, "normalizarProtocolo"),
    extrairFuncao(backend, "validarFatorExtra"),
    "return validarFatorExtra;"
  ].join("\n")
)(ErroFalso, "Nenhum agendamento encontrado com os dados informados.");

const gerarProtocolo = new Function(
  "crypto",
  `${extrairFuncao(backend, "gerarProtocolo")}; return gerarProtocolo;`
)(require("node:crypto"));

// Os quatro casos que existem em producao, pelo que o documento TEM gravado.
const AMBOS   = { protocolo: "CIN-ABC12345", telefone: "(35) 99999-1234" }; // todo agendamento feito pelo site
const SO_PROT = { protocolo: "CIN-ABC12345" };                    // encaixes manuais sem telefone
const SO_TEL  = { telefone: "(35) 99999-1234" };                  // os anteriores ao protocolo
const NENHUM  = {};

test("REGRESSAO: CPF e nascimento nao bastam; chave vazia ou qualquer nao abre", () => {
  // A guarda antiga era `if (!dados.protocolo) return`, e ela ignorava tambem o
  // telefone gravado: CPF mais nascimento bastavam para consultar e cancelar.
  // Em 24/08/2026 isso valia para os 40 agendamentos ativos. Um teste deste
  // arquivo chegou a consagrar o comportamento como se fosse retrocompatibilidade.
  for (const dados of [SO_TEL, AMBOS, SO_PROT]) {
    assert.throws(() => validarFatorExtra(dados, "", ""), /Nenhum agendamento encontrado/);
    assert.throws(() => validarFatorExtra(dados, undefined, undefined), /Nenhum agendamento encontrado/);
    assert.throws(() => validarFatorExtra(dados, "qualquer coisa", "qualquer coisa"), /Nenhum agendamento encontrado/);
    assert.throws(() => validarFatorExtra(dados, "(35) 98888-0000", "(35) 98888-0000"), /Nenhum agendamento encontrado/);
  }
});

test("o celular informado ao marcar abre, com ou sem mascara", () => {
  for (const dados of [SO_TEL, AMBOS]) {
    assert.doesNotThrow(() => validarFatorExtra(dados, "(35) 99999-1234", "(35) 99999-1234"));
    assert.doesNotThrow(() => validarFatorExtra(dados, "35999991234", "35999991234"));
    assert.doesNotThrow(() => validarFatorExtra(dados, "+55 35 99999-1234", "+55 35 99999-1234"));
    // Numero digitado sem o nono digito: e o mesmo celular.
    assert.doesNotThrow(() => validarFatorExtra(dados, "(35) 9999-1234", "(35) 9999-1234"));
  }
});

test("celular parecido nao abre: um digito trocado, outro DDD, numero pela metade", () => {
  for (const errado of ["(35) 99999-1235", "(31) 99999-1234", "99999-1234", "999991234", "3599999123"]) {
    assert.throws(() => validarFatorExtra(AMBOS, errado, errado), /Nenhum agendamento encontrado/, errado);
  }
});

test("DECISAO de 28/12/2026: com protocolo gravado, o celular certo tambem abre", () => {
  // Ate entao o protocolo tinha precedencia e o telefone certo NAO abria. O
  // codigo saiu do site a pedido do responsavel, e todo agendamento feito pelo
  // site tem os dois gravados: sem aceitar o celular, ninguem veria o proprio
  // horario. O custo (tres dados estaticos) esta escrito em validarFatorExtra.
  assert.doesNotThrow(() => validarFatorExtra(AMBOS, "(35) 99999-1234", "(35) 99999-1234"));
  assert.match(extrairFuncao(backend, "validarFatorExtra"), /28\/12\/2026/);
});

test("o protocolo continua aceito: a pagina antiga ainda aberta manda ele", () => {
  assert.doesNotThrow(() => validarFatorExtra(AMBOS, "CIN-ABC12345", "CIN-ABC12345"));
  assert.doesNotThrow(() => validarFatorExtra(AMBOS, "cin-abc12345", "cin-abc12345"), "protocolo e caixa-insensivel");
  assert.doesNotThrow(() => validarFatorExtra(SO_PROT, "CIN-ABC12345", "CIN-ABC12345"));
  assert.throws(() => validarFatorExtra(AMBOS, "CIN-ZZZ00000", "CIN-ZZZ00000"), /Nenhum agendamento encontrado/);
  // So protocolo gravado (encaixe sem telefone): telefone nenhum abre.
  assert.throws(() => validarFatorExtra(SO_PROT, "(35) 99999-1234", "(35) 99999-1234"), /Nenhum agendamento encontrado/);
});

test("sem protocolo e sem telefone: recusa, e a recepcao resolve", () => {
  // Unico caso que tranca alguem. Conferido em producao antes de implantar:
  // zero agendamentos ativos futuros nesta situacao.
  assert.throws(() => validarFatorExtra(NENHUM, "", ""), /Nenhum agendamento encontrado/);
  assert.throws(() => validarFatorExtra(NENHUM, "qualquer", "qualquer"), /Nenhum agendamento encontrado/);
  assert.throws(() => validarFatorExtra({ telefone: "123" }, "123", "123"), /Nenhum agendamento encontrado/);
});

test("cada comparacao so vale para o que esta gravado: protocolo nao e conferido como telefone", () => {
  // O site manda o MESMO valor nas duas posicoes. Um encaixe sem telefone, cujo
  // protocolo por acaso fosse so numeros, nao abre com um celular de mesmos digitos.
  assert.throws(() => validarFatorExtra({ protocolo: "35999991234" }, "(35) 99999-1234", "(35) 99999-1234"), /Nenhum agendamento encontrado/);
  // E telefone gravado nao e conferido como protocolo.
  assert.throws(() => validarFatorExtra({ telefone: "(35) 99999-1234" }, "CIN-ABC12345", "CIN-ABC12345"), /Nenhum agendamento encontrado/);
});

test("o erro nao distingue chave errada de agendamento inexistente", () => {
  // Mensagem diferente confirmaria que aquele CPF tem agendamento, e a
  // enumeracao voltaria pela porta dos fundos.
  const bloco = extrairFuncao(backend, "validarFatorExtra");
  assert.match(bloco, /"not-found"/);
  // Mensagem unica, numa constante compartilhada pelos dois pontos de recusa.
  assert.match(backend, /const ERRO_SEM_AGENDAMENTO = "Nenhum agendamento encontrado com os dados informados\.";/);
  assert.doesNotMatch(bloco, /"[^"]*nao confere[^"]*"|"[^"]*fator[^"]*"/i, "Mensagem especifica confirmaria que o CPF tem agendamento.");
});

test("validarFatorExtra deixou de ser codigo morto", () => {
  const chamadas = backend.split("validarFatorExtra(").length - 1;
  assert.ok(chamadas >= 3, `validarFatorExtra aparece ${chamadas}x: definicao sem nenhuma chamada.`);
  assert.match(
    extrairBlocoExport(backend, "consultarAgendamentoCidadao"),
    /validarFatorExtra\(\s*encontrado\.dados/,
    "Consulta sem a terceira chave: CPF e nascimento bastam para ver o agendamento alheio."
  );
  assert.match(
    extrairBlocoExport(backend, "prepararCancelamentoCidadao"),
    /validarFatorExtra\(\s*encontrado\.dados/,
    "Cancelamento sem a terceira chave: CPF e nascimento bastam para cancelar o agendamento alheio."
  );
  // A guarda antiga NAO pode voltar: ela ignorava tambem o telefone gravado.
  assert.doesNotMatch(extrairFuncao(backend, "validarFatorExtra"), /if \(!dados\.protocolo\) return;/);
});

test("o agendamento continua nascendo com protocolo: o painel da recepcao busca por ele", () => {
  const criar = extrairBlocoExport(backend, "criarAgendamentoCidadao");
  assert.match(criar, /const protocolo = gerarProtocolo\(agendamentoRef\.id\)/);
  // \s em vez de \n literal: o repo nao tem .gitattributes, entao o mesmo
  // arquivo chega com LF ou CRLF conforme o checkout. Exigir "\n" logo apos a
  // virgula reprovava por causa do \r, com o codigo intacto.
  assert.match(criar, /slotId,\s*protocolo,\s*status: "agendado"/);
  assert.match(criar, /hora,\s*protocolo\s*\},\s*substituiu: agendamentoSubstituido/);
  assert.match(criar, /protocolo: agSlotDoc\.data\(\)\.protocolo \|\| ""/);
  assert.match(gerarProtocolo("abc123def456"), /^CIN-[A-Z0-9]{1,8}$/);
  // A resposta publica ainda leva o protocolo, para a pagina antiga aberta.
  assert.match(extrairFuncao(backend, "respostaPublica"), /protocolo: dados\.protocolo \|\| ""/);
});

test("o site publico pede o celular e envia a chave nas duas chamadas", () => {
  for (const id of ["cons-fator", "cancelar-fator"]) {
    const campo = new RegExp(`<label for="${id}">([^<]*)</label>[\\s\\S]*?<input id="${id}"([^>]*)/>`).exec(sitePublico);
    assert.ok(campo, `${id}: campo ausente.`);
    assert.equal(campo[1], "Celular informado ao marcar");
    assert.match(campo[2], /type="tel"/);
    assert.match(campo[2], /inputmode="tel"/);
    assert.match(campo[2], /oninput="mascaraCelularDaBusca\(this\)"/);
  }
  assert.match(
    sitePublico,
    /chamarFuncao\("consultarAgendamentoCidadao",\s*\{ cpf, nascimento: nascISO, fatorExtra \}\)/
  );
  assert.match(
    sitePublico,
    /chamarFuncao\("prepararCancelamentoCidadao",\s*\{ cpf, nascimento: nascISO, fatorExtra \}\)/
  );
  // A chave vai como a pessoa digitou: o servidor e que compara os numeros.
  assert.match(extrairFuncao(sitePublico, "consultarAgendamento"), /fatorExtra=document\.getElementById\("cons-fator"\)\.value\.trim\(\)/);
  assert.match(extrairFuncao(sitePublico, "buscarParaCancelar"), /fatorExtra=document\.getElementById\("cancelar-fator"\)\.value\.trim\(\)/);
});

test("o codigo saiu do site: nenhuma tela, comprovante ou mensagem mostra CIN-", () => {
  // Pedido do responsavel em 28/12/2026. O que a pessoa le nao fala mais em
  // codigo; sobram so os comentarios que contam a historia e a limpeza do
  // registro antigo guardado no aparelho.
  const semComentarios = sitePublico
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(semComentarios, /Código do comprovante|código do comprovante|Anote este código|Perdeu o código|CIN-/);
  assert.doesNotMatch(semComentarios, /ticket-protocolo|copiarProtocolo|mostrarProtocoloConfirmado|normalizarCodigoComprovante|preencherCodigoSalvo/);
  const comProtocolo = semComentarios.split("\n").filter((linha) => /protocolo/i.test(linha)).map((linha) => linha.trim());
  assert.deepEqual(comProtocolo, ["if (dados.protocolo) guardarAgendamentoLocalmente({ dataISO, hora: dados.hora });"]);
});

// Executa a funcao real com um DOM minimo, em vez de olhar o texto dela. A
// versao por regex deste teste exigia justamente a guarda defeituosa e passava
// verde enquanto o atalho conduzia ao fator errado.
function rodarPreencherFator({ campoAtual, ultimo }) {
  const campo = { value: campoAtual };
  const fn = new Function(
    "document", "ultimoAgendamentoConfirmado",
    `${extrairFuncao(sitePublico, "preencherFatorDoUltimoAgendamento")}; return preencherFatorDoUltimoAgendamento;`
  )({ getElementById: (id) => (id === "cancelar-fator" ? campo : null) }, ultimo);
  fn();
  return campo.value;
}

test("o atalho de cancelar leva o celular do agendamento ATUAL", () => {
  assert.equal(
    rodarPreencherFator({ campoAtual: "", ultimo: { telefone: "(35) 99999-1234" } }),
    "(35) 99999-1234"
  );
  // Resposta de servidor antigo ainda com protocolo: o campo recebe o celular.
  assert.equal(
    rodarPreencherFator({ campoAtual: "", ultimo: { protocolo: "CIN-NOVO0001", telefone: "(35) 99999-1234" } }),
    "(35) 99999-1234"
  );
});

test("REGRESSAO: o atalho nao conserva a chave de um agendamento anterior", () => {
  // Cenario real: a pessoa cancela um horario, marca outro com outro celular
  // sem recarregar e toca em "Cancelar este horário" no comprovante. O campo
  // trazia o numero antigo, e o proprio atalho levava a "nao encontrado".
  assert.equal(
    rodarPreencherFator({ campoAtual: "(35) 98888-7777", ultimo: { telefone: "(35) 99999-1234" } }),
    "(35) 99999-1234",
    "A chave do agendamento anterior tem de ser substituida."
  );
});

test("sem agendamento em memoria, o atalho nao mexe no que a pessoa digitou", () => {
  assert.equal(rodarPreencherFator({ campoAtual: "digitado a mao", ultimo: null }), "digitado a mao");
  assert.equal(rodarPreencherFator({ campoAtual: "digitado a mao", ultimo: {} }), "digitado a mao");
});

test("o atalho e chamado ao abrir a aba de cancelamento", () => {
  assert.match(
    extrairFuncao(sitePublico, "abrirAbaCancelar"),
    /preencherFatorDoUltimoAgendamento\(\)/,
    "Sem isso, quem toca em 'Cancelar este horário' no comprovante tem de digitar o celular de novo."
  );
});

test("o comprovante de imprimir e a mensagem de WhatsApp dizem o que a busca pede, sem codigo", () => {
  // Sao os dois lugares onde a pessoa de fato guarda o comprovante.
  const comprovante = extrairFuncao(sitePublico, "baixarComprovante");
  assert.match(comprovante, /linhaComprovante\("Celular", ag\.telefone\)/);
  assert.match(comprovante, /com o CPF, a data de nascimento e o celular que estão neste comprovante\./);
  assert.doesNotMatch(comprovante, /protocolo|ódigo/);
  assert.doesNotMatch(extrairFuncao(sitePublico, "mensagemConfirmacao"), /protocolo|ódigo/);
});
