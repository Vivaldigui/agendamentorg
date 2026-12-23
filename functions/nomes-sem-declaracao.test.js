"use strict";

// Nome usado e nunca declarado so quebra quando a pessoa chega naquele ponto da
// tela: apagar uma funcao e esquecer uma chamada passava por todos os testes.
// Em novembro de 2026 foi assim com o Sair do painel e com o aviso de CPF
// bloqueado.
//
// O projeto nao tem dependencia de analise de codigo, entao o leitor abaixo
// separa o JavaScript em simbolos, junta tudo o que o arquivo declara e aponta o
// que sobra. Ele nao olha escopo: um nome declarado em qualquer ponto do arquivo
// vale para o arquivo inteiro.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const publico = path.resolve(__dirname, "..", "public");
const ler = (arquivo) => fs.readFileSync(path.join(publico, arquivo), "utf8");

const PALAVRAS = new Set(("async await break case catch class const continue debugger default delete do else export extends "
  + "false finally for from function if import in instanceof let new null of return super switch this throw true try typeof "
  + "undefined var void while with yield static").split(" "));

// Nomes que o proprio JavaScript oferece, tirados de um contexto limpo.
const DA_LINGUAGEM = new Set(vm.runInNewContext("Object.getOwnPropertyNames(globalThis)"));
const DO_NAVEGADOR = new Set(("window document navigator location history console localStorage sessionStorage "
  + "setTimeout clearTimeout setInterval clearInterval requestAnimationFrame cancelAnimationFrame alert confirm fetch crypto "
  + "performance getComputedStyle URL URLSearchParams Blob File FileReader Event CustomEvent AbortController "
  + "IntersectionObserver MutationObserver ResizeObserver HTMLElement Element Node CSS self caches clients Response Request "
  + "arguments event "
  // Bibliotecas carregadas por <script src> nas paginas.
  + "firebase grecaptcha gtag dataLayer").split(" "));

// ---------------------------------------------------------------- leitor de simbolos
const INICIO_NOME = /[A-Za-z_$\u00C0-\uFFFF]/;
const RESTO_NOME = /[\w$\u00C0-\uFFFF]/;

function separarSimbolos(codigo) {
  const simbolos = [];
  let i = 0;
  let linha = 1;
  const anota = (tipo, texto) => simbolos.push({ tipo, texto, linha });

  // Uma barra e divisao depois de valor e expressao regular no resto.
  function barraEhRegex() {
    const anterior = simbolos[simbolos.length - 1];
    if (!anterior) return true;
    if (anterior.tipo === "valor") return false;
    if (anterior.tipo === "nome") return PALAVRAS.has(anterior.texto) && !["this", "super", "null", "true", "false", "undefined"].includes(anterior.texto);
    return ![")", "]", "}"].includes(anterior.texto);
  }

  function lerAte(parada) {
    while (i < codigo.length) {
      const c = codigo[i];
      if (c === "\n") { linha++; i++; continue; }
      if (/\s/.test(c)) { i++; continue; }
      if (codigo.startsWith("//", i)) { while (i < codigo.length && codigo[i] !== "\n") i++; continue; }
      if (codigo.startsWith("/*", i)) {
        const fim = codigo.indexOf("*/", i + 2);
        linha += codigo.slice(i, fim).split("\n").length - 1;
        i = fim + 2;
        continue;
      }
      if (parada && c === parada) return;
      if (c === '"' || c === "'") {
        i++;
        while (codigo[i] !== c) i += codigo[i] === "\\" ? 2 : 1;
        i++;
        anota("valor", "texto");
        continue;
      }
      if (c === "`") { lerModelo(); continue; }
      if (c === "/" && barraEhRegex()) {
        i++;
        for (let naClasse = false; codigo[i] !== "/" || naClasse; i++) {
          if (codigo[i] === "\\") i++;
          else if (codigo[i] === "[") naClasse = true;
          else if (codigo[i] === "]") naClasse = false;
        }
        i++;
        while (RESTO_NOME.test(codigo[i] || "")) i++;
        anota("valor", "regex");
        continue;
      }
      if (/\d/.test(c)) {
        while (/[\w.]/.test(codigo[i] || "")) i++;
        anota("valor", "numero");
        continue;
      }
      if (INICIO_NOME.test(c)) {
        const inicio = i;
        while (RESTO_NOME.test(codigo[i] || "")) i++;
        anota("nome", codigo.slice(inicio, i));
        continue;
      }
      const sinal = ["...", "=>", "?."].find((s) => codigo.startsWith(s, i)) || c;
      i += sinal.length;
      anota("sinal", sinal);
      if (sinal === "{") {
        lerAte("}");
        i++;
        anota("sinal", "}");
      }
    }
  }

  // Texto entre crases: so interessa o que esta dentro de ${ }.
  function lerModelo() {
    i++;
    anota("valor", "modelo");
    while (codigo[i] !== "`") {
      if (codigo[i] === "\\") { i += 2; continue; }
      if (codigo[i] === "\n") linha++;
      if (codigo.startsWith("${", i)) {
        i += 2;
        anota("sinal", "(");
        lerAte("}");
        anota("sinal", ")");
      }
      i++;
    }
    i++;
  }

  lerAte("");
  return simbolos;
}

const ABRE = { "(": ")", "[": "]", "{": "}" };
const FECHA = new Set([")", "]", "}"]);

function nomesSemDeclaracao(codigo) {
  const s = separarSimbolos(codigo);
  const eh = (indice, texto) => Boolean(s[indice]) && s[indice].tipo !== "valor" && s[indice].texto === texto;
  const ehNome = (indice) => Boolean(s[indice]) && s[indice].tipo === "nome" && !PALAVRAS.has(s[indice].texto);
  const declarados = new Set();
  const ignorar = new Set();

  function fechamento(indice) {
    let nivel = 0;
    for (let j = indice; j < s.length; j++) {
      if (s[j].tipo !== "sinal") continue;
      if (ABRE[s[j].texto]) nivel++;
      else if (FECHA.has(s[j].texto) && --nivel === 0) return j;
    }
    return s.length;
  }

  function abertura(indice) {
    let nivel = 0;
    for (let j = indice; j >= 0; j--) {
      if (s[j].tipo !== "sinal") continue;
      if (FECHA.has(s[j].texto)) nivel++;
      else if (ABRE[s[j].texto] && --nivel === 0) return j;
    }
    return -1;
  }

  // Passa por um valor inicial e para na virgula ou no fim daquele nivel.
  function depoisDoValor(indice, fim) {
    let j = indice;
    while (j < fim) {
      if (s[j].tipo === "sinal") {
        if (ABRE[s[j].texto]) { j = fechamento(j) + 1; continue; }
        if (FECHA.has(s[j].texto) || s[j].texto === "," || s[j].texto === ";") return j;
      }
      j++;
    }
    return j;
  }

  // Parametros e desestruturacao: { a, b: c = 1, ...resto } declara a, c e resto.
  function declararPadrao(inicio, fim) {
    for (let j = inicio; j < fim; j++) {
      if (eh(j, "=")) { j = depoisDoValor(j + 1, fim) - 1; continue; }
      if (!ehNome(j)) continue;
      if (eh(j + 1, ":")) ignorar.add(j);
      else declarados.add(s[j].texto);
    }
  }

  for (let i = 0; i < s.length; i++) {
    if (eh(i, "function")) {
      let j = i + 1;
      if (eh(j, "*")) j++;
      if (ehNome(j)) declarados.add(s[j++].texto);
      declararPadrao(j + 1, fechamento(j));
    } else if (eh(i, "class") && ehNome(i + 1)) {
      declarados.add(s[i + 1].texto);
    } else if (eh(i, "catch") && eh(i + 1, "(")) {
      declararPadrao(i + 2, fechamento(i + 1));
    } else if (eh(i, "=>")) {
      if (eh(i - 1, ")")) declararPadrao(abertura(i - 1) + 1, i - 1);
      else if (ehNome(i - 1)) declarados.add(s[i - 1].texto);
    } else if (eh(i, "const") || eh(i, "let") || eh(i, "var")) {
      let j = i + 1;
      for (;;) {
        if (ehNome(j)) declarados.add(s[j++].texto);
        else if (eh(j, "{") || eh(j, "[")) { const fim = fechamento(j); declararPadrao(j + 1, fim); j = fim + 1; }
        else break;
        if (eh(j, "=")) j = depoisDoValor(j + 1, s.length);
        if (!eh(j, ",")) break;
        j++;
      }
    } else if (ehNome(i) && eh(i + 1, "(") && (eh(i - 1, "{") || eh(i - 1, ",") || eh(i - 1, "async"))) {
      // Metodo de objeto ou de classe: nome(...) { corpo }
      const fim = fechamento(i + 1);
      if (eh(fim + 1, "{")) { ignorar.add(i); declararPadrao(i + 2, fim); }
    }
  }

  const faltando = new Map();
  s.forEach((simbolo, i) => {
    if (!ehNome(i) || ignorar.has(i) || eh(i - 1, ".") || eh(i - 1, "?.")) return;
    if (eh(i + 1, ":") && (eh(i - 1, "{") || eh(i - 1, ","))) return; // chave de objeto
    const nome = simbolo.texto;
    if (declarados.has(nome) || DA_LINGUAGEM.has(nome) || DO_NAVEGADOR.has(nome)) return;
    if (!faltando.has(nome)) faltando.set(nome, simbolo.linha);
  });
  return { faltando, declarados };
}

// ---------------------------------------------------------------- paginas
// Os <script> de uma pagina dividem o mesmo espaco de nomes. As linhas em branco
// mantem o numero da linha igual ao do arquivo.
function scriptsDaPagina(html) {
  let js = "";
  const achar = /<script(?![^>]*\bsrc=)(?![^>]*json)[^>]*>([\s\S]*?)<\/script>/g;
  for (let bloco; (bloco = achar.exec(html));) {
    const comeco = bloco.index + bloco[0].indexOf(">") + 1;
    const linha = html.slice(0, comeco).split("\n").length;
    js += "\n".repeat(Math.max(0, linha - js.split("\n").length)) + bloco[1] + ";";
  }
  return js;
}

function relatorio(faltando) {
  return [...faltando].map(([nome, linha]) => `${nome} (linha ${linha})`);
}

for (const pagina of ["index.html", "duvidas.html"]) {
  test(`${pagina} nao usa nome que ninguem declarou`, () => {
    const html = ler(pagina);
    const { faltando, declarados } = nomesSemDeclaracao(scriptsDaPagina(html));
    assert.ok(declarados.size > 0, "o leitor nao achou nenhuma declaracao: a pagina mudou de formato?");
    assert.deepEqual(relatorio(faltando), []);

    // onclick="...", oninput="..." e afins, no HTML e nos trechos montados em JS.
    for (const [, gatilho] of html.matchAll(/\son[a-z]+="([^"]+)"/g)) {
      const soltos = [...nomesSemDeclaracao(gatilho).faltando.keys()].filter((nome) => !declarados.has(nome));
      assert.deepEqual(soltos, [], `gatilho com nome inexistente: ${gatilho}`);
    }
  });
}

for (const arquivo of ["recepcao.js", "sw.js"]) {
  test(`${arquivo} nao usa nome que ninguem declarou`, () => {
    assert.deepEqual(relatorio(nomesSemDeclaracao(ler(arquivo)).faltando), []);
  });
}

// ---------------------------------------------------------------- o proprio leitor
test("o leitor acusa a chamada, a referencia e o uso dentro de crases", () => {
  const codigo = [
    "function sair() { parar(); auth.signOut(); }",
    "const auth = {};",
    "const botoes = [{ texto: 'Falar', acao: abrirConversa }];",
    "const html = `<b>${formatar(botoes)}</b>`;",
    "if (html) contador = 1;"
  ].join("\n");
  assert.deepEqual(relatorio(nomesSemDeclaracao(codigo).faltando), [
    "parar (linha 1)", "abrirConversa (linha 3)", "formatar (linha 4)", "contador (linha 5)"
  ]);
});

test("o leitor nao acusa o que esta declarado nem o que e texto", () => {
  const codigo = [
    "// comentario com funcaoQualquer()",
    "/* outro(comentario) */",
    "const { a, b: c = 2, ...resto } = window.dados, [d, e = a] = resto;",
    "let f = 1, g = /[/'\"`]naoExiste()/g, h;",
    "const media = (f + d) / e / c;",
    "function soma(x, { y, z = x } = {}, ...mais) { return x + y + z + mais.length; }",
    "const dobra = n => n * 2, junta = (p, q = 'texto(solto)') => p + q;",
    "const objeto = { chave: 1, 'outra': 2, metodo(m) { return m; }, async busca(w) { return w; }, soma };",
    "try { objeto.metodo(h); } catch (erro) { console.warn(erro.message, `ola ${erro ? `x${media}` : 'y'}`); }",
    "for (const item of [dobra, junta]) item?.(g);",
    "class Lista { tamanho(k) { return k; } }",
    "switch (f) { case d: break; default: new Lista(); }"
  ].join("\n");
  assert.deepEqual(relatorio(nomesSemDeclaracao(codigo).faltando), []);
});
