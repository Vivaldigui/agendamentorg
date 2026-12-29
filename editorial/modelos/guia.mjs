import { esc, quebravel, formatarData, caminhoDocumento } from "../scripts/util.mjs";
import { paginaBase } from "./base.mjs";
import { ajudaZapHtml } from "./moldura.mjs";
import { jsonLdDocumento } from "./jsonld.mjs";

export function datas(dados) {
  const partes = [`Atualizado em ${formatarData(dados.atualizado)}.`];
  if (dados.conferido) partes.push(`Informações conferidas em ${formatarData(dados.conferido)}.`);
  partes.push(`Publicado em ${formatarData(dados.publicado)}.`);
  return `<p class="datas-conteudo">${partes.join(" ")}</p>`;
}

function ficha(servico) {
  const fatos = servico.fatos;
  const endereco = fatos.endereco.valor;
  const itens = [
    ["Serviço", "Emissão da Carteira de Identidade Nacional (CIN)"],
    ["Órgão emissor", fatos.orgao_emissor.valor],
    ["Local", `${endereco.rua}, ${endereco.bairro}, ${endereco.cidade} — ${endereco.uf}`],
    ["Quem atende", fatos.operador_posto.valor],
    ["Primeira via", fatos.primeira_via.valor],
    ["Prazo informado", fatos.prazo_emissao.valor]
  ];
  return `<section class="ficha-servico" aria-labelledby="ficha-titulo"><h2 id="ficha-titulo">Ficha do serviço</h2><dl>${itens.map(([termo, valor]) => `<div><dt>${esc(termo)}</dt><dd>${esc(valor)}</dd></div>`).join("")}</dl></section>`;
}

export function indiceHtml(indice) {
  if (indice.length < 4) return "";
  return `<nav class="indice" aria-labelledby="indice-titulo"><h2 id="indice-titulo">Nesta página</h2><ol>${indice.map((item) => `<li><a href="#${esc(item.id)}">${esc(item.texto)}</a></li>`).join("")}</ol></nav>`;
}

export function faqHtml(faq, md) {
  if (!faq.length) return "";
  return `<section class="faq" aria-labelledby="perguntas-frequentes"><h2 id="perguntas-frequentes">Perguntas frequentes</h2>${faq.map((item) => `<article class="faq-item"><h3>${esc(item.pergunta)}</h3>${md.render(item.markdown)}</article>`).join("")}</section>`;
}

export function fontesHtml(fontes) {
  if (!fontes.length) return "";
  return `<section class="fontes"><h2>Fontes consultadas</h2><ul>${fontes.map((fonte) => `<li><a href="${esc(fonte.url)}">${esc(fonte.titulo)}</a> — ${esc(fonte.orgao)}. Consultado em ${formatarData(fonte.consultado)}.</li>`).join("")}</ul></section>`;
}

export function relacionadosHtml(documento, documentos) {
  const relacionados = documento.dados.relacionados.map((slug) => documentos.find((item) => item.dados.slug === slug)).filter(Boolean);
  if (!relacionados.length) return "";
  return `<section class="relacionados"><h2>Leia também</h2><ul class="lista">${relacionados.map((item) => `<li><a href="${caminhoDocumento(item)}">${esc(item.dados.titulo)}</a></li>`).join("")}</ul></section>`;
}

// O próximo passo: uma frase e um botão. No computador, uma cópia fica no quadro da direita.
export function ctaHtml(cta, noLado = false) {
  const miolo = `<p>${esc(cta.texto)}</p><a class="botao-guia" href="${esc(cta.destino)}">${esc(cta.rotulo ?? "Ver se tem vaga")}</a>`;
  return noLado
    ? `<div class="cta-guia so-pc">${miolo}</div>`
    : `<aside class="cta-guia" aria-label="Próximo passo">${miolo}</aside>`;
}

// O corpo de uma página de leitura. No celular, uma coluna na ordem abaixo; no computador,
// o texto à esquerda e o quadro (índice e próximo passo) à direita.
export function corpoLeitura({ datasHtml, resposta, indice, cta, conteudo, depois = "" }) {
  return `${datasHtml}
        <div class="duas">
          <p class="resposta-direta">${quebravel(esc(resposta))}</p>
          <div class="lado">${indiceHtml(indice)}${cta ? ctaHtml(cta, true) : ""}</div>
          <div class="conteudo-editorial">${conteudo}</div>
          ${depois}
        </div>`;
}

export function renderizarGuia({ documento, documentos, config, servico, ctas, renderizado, faq, md, linksInstitucionais, aposConteudo = "", indiceExtra = [] }) {
  const caminho = caminhoDocumento(documento);
  const cta = ctas[documento.dados.cta];
  const breadcrumb = [{ nome: "Início", caminho: "/" }, { nome: "Guia da CIN", caminho: "/cin/" }];
  if (!documento.pilar) breadcrumb.push({ nome: documento.dados.titulo, caminho });
  const corpo = corpoLeitura({
    datasHtml: datas(documento.dados),
    resposta: documento.dados.resposta,
    indice: [...renderizado.indice, ...indiceExtra],
    cta,
    conteudo: renderizado.html,
    depois: `${aposConteudo}
          ${ctaHtml(cta)}
          ${faqHtml(faq, md)}
          ${ajudaZapHtml()}
          ${ficha(servico)}
          ${fontesHtml(documento.dados.fontes)}
          ${relacionadosHtml(documento, documentos)}`
  });
  return paginaBase({
    config,
    meta: documento.dados,
    caminho,
    jsonld: jsonLdDocumento(documento, config, servico, faq),
    breadcrumb,
    corpo,
    servico,
    linksInstitucionais
  });
}
