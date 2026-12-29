import { formatarData, caminhoDocumento } from "../scripts/util.mjs";
import { paginaBase } from "./base.mjs";
import { corpoLeitura, ctaHtml, faqHtml } from "./guia.mjs";
import { jsonLdDocumento } from "./jsonld.mjs";

export function renderizarAviso({ documento, config, servico, ctas, renderizado, faq, md, linksInstitucionais }) {
  const caminho = caminhoDocumento(documento);
  const cta = ctas[documento.dados.cta];
  const corpo = corpoLeitura({
    datasHtml: `<p class="datas-conteudo">Atualizado em ${formatarData(documento.dados.atualizado)}. Publicado em ${formatarData(documento.dados.publicado)}.</p>`,
    resposta: documento.dados.resposta,
    indice: renderizado.indice,
    cta,
    conteudo: renderizado.html,
    depois: `${ctaHtml(cta)}
          ${faqHtml(faq, md)}`
  });
  return paginaBase({
    config,
    meta: documento.dados,
    caminho,
    jsonld: jsonLdDocumento(documento, config, servico, faq),
    breadcrumb: [{ nome: "Início", caminho: "/" }, { nome: "Avisos", caminho: "/avisos/" }, { nome: documento.dados.titulo, caminho }],
    corpo,
    servico,
    linksInstitucionais
  });
}
