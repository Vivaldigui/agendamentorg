"use strict";

// Quem pede menos movimento nas configuracoes do aparelho (prefers-reduced-motion)
// nao ve animacao nem a tela deslizando. A pagina /acessibilidade/ afirma isso;
// estes testes impedem que a afirmacao fique falsa sem ninguem perceber.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const raiz = path.resolve(__dirname, "..");
const ler = (...partes) => fs.readFileSync(path.join(raiz, ...partes), "utf8");

// O miolo do bloco "@media (prefers-reduced-motion: reduce) { ... }" e o CSS sem ele.
// Os comentarios saem antes: um comentario com chaves ou virgulas confundiria a leitura.
function separarMenosMovimento(cssBruto) {
  const css = cssBruto.replace(/\/\*[\s\S]*?\*\//g, "");
  const blocos = [];
  const resto = css.replace(
    /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{((?:[^{}]*\{[^{}]*\})*[^{}]*)\}/g,
    (tudo, miolo) => { blocos.push(miolo); return ""; }
  );
  return { menos: blocos.join("\n"), resto };
}

// Os seletores das regras que declaram a propriedade (fora de @keyframes).
function seletoresCom(css, propriedade) {
  const semQuadros = css.replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
  const achados = [];
  for (const regra of semQuadros.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (new RegExp(`(?:^|[;\\s])${propriedade}\\s*:`).test(regra[2])) {
      achados.push(...regra[1].split(",").map((s) => s.trim()).filter(Boolean));
    }
  }
  return achados;
}

test("a pagina do agendamento nao desliza a tela para quem pede menos movimento", () => {
  const site = ler("public", "index.html");
  // Toda rolagem com efeito passa por jeitoDeRolar(), que consulta a preferencia.
  assert.doesNotMatch(site, /behavior:\s*["']smooth["']/);
  assert.match(site, /function jeitoDeRolar\(\) \{[\s\S]{0,400}\(prefers-reduced-motion: reduce\)[\s\S]{0,200}"auto" : "smooth"/);
  assert.ok((site.match(/behavior: jeitoDeRolar\(\)/g) || []).length >= 2);
  // Rolagem suave ligada pelo CSS valeria para a pagina inteira, sem consultar ninguem.
  assert.doesNotMatch(site, /scroll-behavior:\s*smooth/);
});

test("toda animacao da pagina do agendamento se desliga com menos movimento", () => {
  const site = ler("public", "index.html");
  const css = [...site.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join("\n");
  const { menos, resto } = separarMenosMovimento(css);
  assert.ok(menos, "o bloco de menos movimento saiu da pagina");

  const animados = seletoresCom(resto, "animation");
  assert.ok(animados.length >= 1);
  for (const seletor of animados) {
    assert.ok(menos.includes(seletor), `${seletor} tem animacao e nao esta no bloco de menos movimento`);
  }
  assert.match(menos, /animation:\s*none\s*!important/);
  // Transicao nova entra aqui junto com a regra que a desliga.
  assert.deepEqual(seletoresCom(resto, "transition"), []);
});

test("guia, duvidas e paginas institucionais nao tem animacao e desligam a rolagem suave", () => {
  const css = ler("editorial", "estilo", "guia.css");
  const { menos, resto } = separarMenosMovimento(css);
  assert.deepEqual(seletoresCom(resto, "animation"), []);
  assert.deepEqual(seletoresCom(resto, "transition"), []);
  assert.doesNotMatch(css, /@keyframes/);
  if (/scroll-behavior:\s*smooth/.test(resto)) {
    assert.match(menos, /scroll-behavior:\s*auto/);
  }
  // O que vai ao ar e a copia gerada, nao a fonte.
  assert.equal(ler("public", "assets", "cin", "guia.css").trim(), css.replace(/\r\n?/g, "\n").trim());
  // A pagina de duvidas e escrita a mao: o script dela nao pode trazer rolagem com efeito.
  assert.doesNotMatch(ler("public", "duvidas.html"), /behavior:\s*["']smooth["']|<style/);
});

test("a entrada da recepcao herda a regra geral de menos movimento do painel", () => {
  const { menos } = separarMenosMovimento(ler("public", "recepcao.css"));
  assert.match(menos, /\*[^{}]*\{[^{}]*animation-duration:\s*0\.01ms\s*!important/);
  assert.match(menos, /transition-duration:\s*0\.01ms\s*!important/);
});
