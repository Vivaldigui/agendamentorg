"use strict";

// Textos de apoio ao cidadao ajustados antes da abertura de 14/09/2026, a partir
// da auditoria de usabilidade: contraste da ajuda dos campos, caminho para quem
// perdeu o codigo do comprovante, pergunta "Perdi o horario" e a ordem do fluxo
// ensinada no Guia da CIN.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const raiz = path.resolve(__dirname, "..");
const ler = (...partes) => fs.readFileSync(path.join(raiz, ...partes), "utf8");
const sitePublico = ler("public", "index.html");
const duvidas = ler("public", "duvidas.html");

function luminancia(hex) {
  const [r, g, b] = hex.replace("#", "").match(/../g).map((canal) => {
    const v = parseInt(canal, 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contraste(corA, corB) {
  const [clara, escura] = [luminancia(corA), luminancia(corB)].sort((x, y) => y - x);
  return (clara + 0.05) / (escura + 0.05);
}

test("a ajuda dos campos tem contraste AA sobre branco", () => {
  // Estava em --gray-400 (#94a3b8): 2,56:1, abaixo do minimo para texto pequeno.
  const regra = /\.ajuda-campo \{ color: var\(--([\w-]+)\);/.exec(sitePublico);
  assert.ok(regra, "regra .ajuda-campo nao encontrada.");
  const token = new RegExp(`--${regra[1]}: (#[0-9a-fA-F]{6});`).exec(sitePublico);
  assert.ok(token, `token --${regra[1]} nao encontrado.`);
  const valor = contraste(token[1], "#ffffff");
  assert.ok(valor >= 4.5, `contraste ${valor.toFixed(2)}:1; o minimo para texto pequeno e 4,5:1.`);
});

test("o vermelho dos botoes e dos avisos tem contraste AA", () => {
  // Era #ef4444: 3,76:1 com a letra branca de "Localizar Agendamento".
  const cor = (nome) => new RegExp(`--${nome}: (#[0-9a-fA-F]{6});`).exec(sitePublico)[1];
  // Os botoes da tela antiga de consulta (.btn-acao-sucesso) sairam em janeiro de 2027.
  for (const botao of ["btn-principal.vermelho", "modal-btn.perigo"]) {
    assert.ok(sitePublico.includes(`.${botao} { background: var(--danger); color: white; }`), botao);
  }
  const pares = [["danger", "#ffffff"], ["danger-dark", "#ffffff"], ["danger-dark", cor("danger-light")]];
  for (const [nome, outra] of pares) {
    const valor = contraste(cor(nome), outra);
    assert.ok(valor >= 4.5, `--${nome} com ${outra}: ${valor.toFixed(2)}:1; o minimo e 4,5:1.`);
  }
});

test("todo botao de letra branca tem contraste AA", () => {
  // O verde #10b981 dava 2,54:1 em "Enviar no WhatsApp", "Abrir conversa" e "Ok".
  const estilos = /<style[^>]*>([\s\S]*?)<\/style>/.exec(sitePublico)[1];
  const cor = (valor) => valor.startsWith("#") ? valor : new RegExp(`${valor.slice(4, -1)}: (#[0-9a-fA-F]{6});`).exec(estilos)[1];
  const botoes = [...estilos.matchAll(/^\s*([^{}@\n]*\bbtn[^{}\n]*)\{([^{}]*)\}/gm)]
    .filter(([, , regras]) => /(?:^|[\s;])color: (?:white|#fff(?:fff)?);/.test(regras))
    .map(([, seletor, regras]) => [seletor.trim(), /background: (#[0-9a-fA-F]{6}|var\(--[\w-]+\));/.exec(regras)?.[1]])
    .filter(([, fundo]) => fundo);
  // Eram 10 ate janeiro de 2027, com os tres da tela antiga de consulta.
  assert.ok(botoes.length >= 7, `So ${botoes.length} botoes encontrados: a leitura dos estilos falhou.`);
  const fracos = botoes.map(([seletor, fundo]) => [seletor, contraste(cor(fundo), "#ffffff")]).filter(([, valor]) => valor < 4.5);
  assert.deepEqual(fracos.map(([seletor, valor]) => `${seletor} ${valor.toFixed(2)}:1`), []);
});

test("quem nao lembra o celular encontra o WhatsApp da Camara nos dois formularios", () => {
  // Ate 28/12/2026 a ajuda era "Perdeu o código?". A chave da busca passou a ser
  // o celular informado ao marcar: quem trocou de numero ou nao lembra qual deu
  // precisa do mesmo caminho.
  for (const id of ["cons-fator", "cancelar-fator"]) {
    const grupo = new RegExp(
      `<input id="${id}"[^>]*/>\\s*<p class="ajuda-campo ajuda-outro-numero">([\\s\\S]*?)</p>`
    ).exec(sitePublico);
    assert.ok(grupo, `${id}: orientacao para quem nao lembra o numero ausente logo apos o campo.`);
    assert.match(grupo[1], /Não lembra o número\?/);
    assert.match(grupo[1], /href="https:\/\/wa\.me\/553535040397"/);
    assert.match(grupo[1], /rel="noopener noreferrer"/);
  }
  // O link fica dentro de texto pequeno: sem altura minima, vira alvo de toque
  // dificil justamente para quem tem menos pratica com o celular.
  const altura = /\.ajuda-outro-numero a \{[^}]*min-height: (\d+)px;/.exec(sitePublico);
  assert.ok(altura && Number(altura[1]) >= 44, "o link de ajuda do celular precisa de ao menos 44px de altura.");
});

test("Perdi o horario orienta pelo WhatsApp e avisa do bloqueio, igual no texto e no schema", () => {
  const visivel = /<summary>Perdi o horário\. O que faço\?<\/summary>\s*<div class="resposta">([\s\S]*?)<\/div>/.exec(duvidas);
  assert.ok(visivel, "resposta visivel nao encontrada.");
  const textoVisivel = visivel[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

  const bloco = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(duvidas);
  assert.ok(bloco, "JSON-LD ausente.");
  const schema = JSON.parse(bloco[1]);
  const faq = [schema, ...(schema["@graph"] || [])].find((item) => item["@type"] === "FAQPage");
  assert.ok(faq, "FAQPage ausente.");
  const pergunta = faq.mainEntity.find((item) => item.name === "Perdi o horário. O que faço?");
  assert.ok(pergunta, "pergunta ausente no schema.");

  assert.equal(pergunta.acceptedAnswer.text, textoVisivel, "o schema precisa repetir exatamente o texto visivel.");
  assert.match(textoVisivel, /\(35\) 3504-0397/);
  assert.match(textoVisivel, /por 2 meses/);
});

test("a certidao digital aparece onde o site e o painel falam da certidao", () => {
  // Vale desde novembro de 2026: original, digital emitida pelo cartorio ou copia
  // autenticada. A regra antiga ficou esquecida em nove trechos.
  const superficies = { "index.html": sitePublico, "duvidas.html": duvidas, "recepcao.js": ler("public", "recepcao.js") };
  for (const [arquivo, texto] of Object.entries(superficies)) {
    const semAcento = texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    assert.match(semAcento, /digital emitida pelo cartorio ou copia autenticada/i, arquivo);
    assert.doesNotMatch(semAcento, /original ou copia autenticada/i, arquivo);
  }
});

test("o Guia ensina a ordem atual do fluxo: dados, dia e horario, confirmacao", () => {
  const guia = ler("editorial", "conteudo", "guia", "como-agendar.md");
  const secao = /## Passo a passo pelo celular\s+([\s\S]*?)\n## /.exec(guia);
  assert.ok(secao, "secao de passo a passo nao encontrada.");
  const texto = secao[1];
  const posicao = (trecho) => {
    const indice = texto.indexOf(trecho);
    assert.notEqual(indice, -1, `trecho ausente no passo a passo: ${trecho}`);
    return indice;
  };
  const dados = posicao("preencha os dados");
  const escolher = posicao("Escolher o dia");
  const confirmar = posicao("Confirmar agendamento");
  assert.ok(dados < escolher && escolher < confirmar, "a ordem ensinada precisa ser dados, Escolher o dia e Confirmar.");
  assert.doesNotMatch(texto, /Escolha a data e o horário que estiverem disponíveis\. Preencha o formulário/);
});
