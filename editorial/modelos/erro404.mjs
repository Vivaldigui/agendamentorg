import { cabecaComum } from "./base.mjs";
import { breadcrumbHtml, rodapeHtml, topoHtml } from "./moldura.mjs";

export function renderizarErro404(servico, linksInstitucionais = {}) {
  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="robots" content="noindex">
  <title>Página não encontrada</title>
  <meta name="description" content="A página solicitada não foi encontrada.">
  ${cabecaComum()}
</head>
<body>
  <a class="pular-conteudo" href="#conteudo">Pular para o conteúdo</a>
  ${topoHtml(linksInstitucionais)}
  <main id="conteudo">
    <div class="faixa">
      <div class="miolo">
        ${breadcrumbHtml([{ nome: "Início", caminho: "/" }, { nome: "Página não encontrada", caminho: "/404.html" }])}
        <h1>Página não encontrada</h1>
        <p>O endereço pode ter mudado ou sido digitado errado.</p>
      </div>
    </div>
    <div class="miolo pagina-guia">
      <p>O agendamento do RG continua no mesmo lugar.</p>
      <p><a class="botao-guia" href="/">Voltar ao agendamento</a></p>
      <h2>Outros caminhos</h2>
      <ul class="lista">${linksInstitucionais.cin ? '<li><a href="/cin/">Guia da CIN</a></li>' : ""}<li><a href="/duvidas.html">Dúvidas frequentes</a></li></ul>
    </div>
  </main>
  ${rodapeHtml(servico, linksInstitucionais)}
</body>
</html>`;
}
