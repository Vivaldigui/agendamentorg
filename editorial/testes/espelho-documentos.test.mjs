import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { RAIZ } from "./auxiliares.mjs";

function semAcentos(texto) {
  return texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function extrairFuncao(codigo, nome) {
  const inicio = codigo.indexOf(`function ${nome}(`);
  assert.notEqual(inicio, -1);
  const abre = codigo.indexOf("{", inicio);
  let nivel = 0;
  for (let i = abre; i < codigo.length; i++) {
    if (codigo[i] === "{") nivel++;
    if (codigo[i] === "}" && --nivel === 0) return codigo.slice(inicio, i + 1);
  }
  throw new Error(`Fim da função ${nome} não encontrado`);
}

test("as tres listas de documentos da home espelham categorias definidas em servico.json", async () => {
  const html = await fs.readFile(path.resolve(RAIZ, "..", "public", "index.html"), "utf8");
  // Desde janeiro de 2027 a lista visivel da home e a pagina "O que levar"
  // (#secao-levar), aberta do comprovante e de "Ver meu horario". Ela tomou o
  // lugar da lista da tela de sucesso e da janela "Documentos necessarios". As
  // outras duas sao o texto enviado pelo WhatsApp e o comprovante de imprimir.
  const inicioLevar = html.indexOf('<div class="secao" id="secao-levar">');
  assert.notEqual(inicioLevar, -1, "pagina O que levar nao encontrada");
  const inicioChecklist = html.indexOf('<ul class="docs"', inicioLevar);
  assert.notEqual(inicioChecklist, -1, "lista de documentos de O que levar nao encontrada");
  const fimChecklist = html.indexOf("</ul>", inicioChecklist);
  assert.equal(html.includes("function abrirDocumentosNecessarios("), false, "a janela de documentos nao deve voltar: a lista e uma so");
  const superficies = [
    html.slice(inicioChecklist, fimChecklist),
    extrairFuncao(html, "documentosTexto"),
    extrairFuncao(html, "documentosComprovanteHTML")
  ].map(semAcentos);
  const servico = JSON.parse(await fs.readFile(path.join(RAIZ, "dados/servico.json"), "utf8"));
  const categorias = Object.entries(servico.fatos).filter(([, fato]) => fato.termos_espelho);
  assert.equal(categorias.length, 5);
  for (const superficie of superficies) {
    const encontradas = categorias.filter(([, fato]) => fato.termos_espelho.every((termo) => superficie.includes(semAcentos(termo))));
    assert.equal(encontradas.length, categorias.length, `lista incompleta; encontradas: ${encontradas.map(([nome]) => nome).join(", ")}`);
  }
});
