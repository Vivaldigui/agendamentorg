import { formatarData, caminhoDocumento } from "../scripts/util.mjs";
import { paginaBase } from "./base.mjs";
import { corpoLeitura } from "./guia.mjs";
import { jsonLdDocumento } from "./jsonld.mjs";

export function renderizarInstitucional({ documento, config, servico, ctas, renderizado, faq, linksInstitucionais }) {
  const caminho = caminhoDocumento(documento);
  const corpo = corpoLeitura({
    datasHtml: `<p class="datas-conteudo">Atualizado em ${formatarData(documento.dados.atualizado)}.</p>`,
    resposta: documento.dados.resposta,
    indice: renderizado.indice,
    cta: ctas[documento.dados.cta],
    conteudo: renderizado.html
  });
  return paginaBase({
    config,
    meta: documento.dados,
    caminho,
    jsonld: jsonLdDocumento(documento, config, servico, faq),
    breadcrumb: [{ nome: "Início", caminho: "/" }, { nome: documento.dados.titulo, caminho }],
    corpo,
    servico,
    linksInstitucionais
  });
}
