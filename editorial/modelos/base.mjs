import { esc, urlAbsoluta } from "../scripts/util.mjs";
import { breadcrumbHtml, rodapeHtml, topoHtml } from "./moldura.mjs";

export function serializarJsonLd(valor) {
  return JSON.stringify(valor, null, 2).replace(/</g, "\\u003c");
}

// O que toda página tem no <head>, fora o título e a descrição.
export function cabecaComum() {
  return `<meta name="theme-color" content="#1B2168">
  <link rel="icon" type="image/png" sizes="192x192" href="/icons/icon-192.png">
  <link rel="apple-touch-icon" href="/icons/icon-192.png">
  <link rel="stylesheet" href="/assets/cin/guia.css">`;
}

// A página inteira: topo, faixa com o caminho de volta e o título, o corpo e o rodapé.
export function paginaBase({ config, meta, caminho, jsonld, breadcrumb, corpo, servico, linksInstitucionais = {} }) {
  const canonical = urlAbsoluta(config.urlBase, caminho);
  const imagem = meta.imagem ? `\n  <meta property="og:image" content="${esc(urlAbsoluta(config.urlBase, meta.imagem))}">\n  <meta property="og:image:alt" content="${esc(meta.imagem_alt)}">\n  <meta name="twitter:image" content="${esc(urlAbsoluta(config.urlBase, meta.imagem))}">\n  <meta name="twitter:image:alt" content="${esc(meta.imagem_alt)}">` : "";
  const analytics = config.analyticsNoGuia
    ? `\n  <script async src="https://www.googletagmanager.com/gtag/js?id=${esc(config.gaId)}"></script>\n  <script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());gtag('config','${esc(config.gaId)}');</script>`
    : "";

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${esc(meta.titulo_seo)}</title>
  <meta name="description" content="${esc(meta.descricao)}">
  <link rel="canonical" href="${esc(canonical)}">
  <meta property="og:type" content="${["guia", "aviso"].includes(meta.tipo) ? "article" : "website"}">
  ${meta.status && meta.status !== "aprovado" ? '<meta name="robots" content="noindex, nofollow">' : ""}
  <meta property="og:title" content="${esc(meta.titulo)}">
  <meta property="og:description" content="${esc(meta.descricao)}">
  <meta property="og:url" content="${esc(canonical)}">
  <meta property="og:locale" content="pt_BR">${imagem}
  <meta name="twitter:card" content="${meta.imagem ? "summary_large_image" : "summary"}">
  ${cabecaComum()}${analytics}
  <script type="application/ld+json">${serializarJsonLd(jsonld)}</script>
</head>
<body>
  <a class="pular-conteudo" href="#conteudo">Pular para o conteúdo</a>
  ${topoHtml(linksInstitucionais)}
  <main id="conteudo">
    <article>
      <header class="faixa">
        <div class="miolo">
          ${breadcrumbHtml(breadcrumb)}
          <h1>${esc(meta.titulo)}</h1>
        </div>
      </header>
      <div class="miolo pagina-guia">
        ${corpo}
      </div>
    </article>
  </main>
  ${rodapeHtml(servico, linksInstitucionais)}
</body>
</html>`;
}
