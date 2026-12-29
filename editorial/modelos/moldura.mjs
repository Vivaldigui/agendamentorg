import { esc } from "../scripts/util.mjs";

// Topo e rodapé de todas as páginas do site.
// A página do agendamento (public/index.html) e a de dúvidas (public/duvidas.html) são
// escritas à mão e repetem o rodapé daqui. O teste "o rodape e o mesmo em todas as paginas"
// acusa quando uma delas fica para trás.

export const ZAP_DUVIDAS = "https://wa.me/5535984215361?text=Ol%C3%A1!%20Tenho%20uma%20d%C3%BAvida%20sobre%20o%20RG.";

const ICONE_INSTAGRAM = '<svg class="icone-marca" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" focusable="false"><rect x="2.5" y="2.5" width="19" height="19" rx="5.5"/><circle cx="12" cy="12" r="4.6"/><circle cx="17.4" cy="6.6" r="1.2" fill="currentColor" stroke="none"/></svg>';
// Símbolo de acessibilidade em destaque: Lei Brasileira de Inclusão, art. 63, § 1º.
const ICONE_ACESSO = '<svg class="icone-acesso" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9.5"/><circle cx="12" cy="7.2" r="1.2" fill="currentColor" stroke="none"/><path d="M7.4 10.1c3.1.9 6.1.9 9.2 0M12 10.8v3.5l-2.3 4.1M12 14.3l2.3 4.1"/></svg>';

export function topoHtml(links = {}) {
  const atalhos = [
    links.cin ? '<span class="so-pc"><a href="/cin/">Guia da CIN</a></span>' : "",
    links.avisos ? '<span class="so-pc"><a href="/avisos/">Avisos</a></span>' : "",
    '<span class="so-pc"><a href="/duvidas.html">Ajuda</a></span>',
    '<a class="acao-topo" href="/">Agendar</a>'
  ].join("");
  return `<header class="topo">
    <div class="miolo">
      <a class="marca" href="/"><img src="/assets/brasao.png" alt="" width="42" height="36"><span>Câmara Municipal <br>de Itanhandu</span></a>
      <nav aria-label="Atalhos">${atalhos}</nav>
    </div>
  </header>`;
}

// Os caminhos do rodapé, na ordem em que aparecem. Só entra o que existe.
export function elosRodape(links = {}) {
  return [
    links.comoAgendar ? ["/cin/como-agendar/", "Como agendar"] : null,
    links.documentos ? ["/cin/documentos/", "O que levar"] : null,
    ["/duvidas.html", "Dúvidas"],
    links.cin ? ["/cin/", "Guia da CIN"] : null,
    links.avisos ? ["/avisos/", "Avisos"] : null,
    links.sobre ? ["/sobre/", "Sobre o serviço"] : null,
    links.privacidade ? ["/privacidade/", "Privacidade"] : null,
    links.acessibilidade ? ["/acessibilidade/", "Acessibilidade"] : null
  ].filter(Boolean);
}

export function horarioRodape(servico) {
  const horario = servico.fatos.horario_atendimento_cin;
  return horario.status === "verificado" ? `RG de ${horario.valor}.` : "";
}

export function rodapeHtml(servico, links = {}) {
  const endereco = servico.fatos.endereco.valor;
  const horario = horarioRodape(servico);
  const elos = elosRodape(links)
    .map(([destino, nome]) => `<a href="${destino}">${destino === "/acessibilidade/" ? ICONE_ACESSO : ""}${esc(nome)}</a>`)
    .join("");
  return `<footer class="rodape-publico">
    <div class="miolo">
      <p><strong>${esc(servico.organizacoes.camara.nome)}</strong><br>${esc(endereco.rua)}, ${esc(endereco.bairro)}</p>
      ${horario ? `<p>${esc(horario)}</p>` : ""}
      <p class="elos">${elos}</p>
      <a class="instagram-rodape" href="https://www.instagram.com/camaraitanhandu/" target="_blank" rel="noopener noreferrer" aria-label="Acompanhe a Câmara no Instagram: @camaraitanhandu; abre em nova aba">${ICONE_INSTAGRAM}<span>Acompanhe a Câmara: <strong>@camaraitanhandu</strong></span></a>
    </div>
  </footer>`;
}

// O caminho de volta, dentro da faixa do título. A página atual fica só para o leitor de tela:
// o título vem logo abaixo.
export function breadcrumbHtml(itens) {
  return `<nav class="breadcrumb" aria-label="Navegação estrutural"><ol>${itens.map((item, indice) => indice === itens.length - 1
    ? `<li class="so-leitor"><span aria-current="page">${esc(item.nome)}</span></li>`
    : `<li><a href="${esc(item.caminho)}">${esc(item.nome)}</a></li>`).join("")}</ol></nav>`;
}

// A pergunta pelo WhatsApp, em linha, no lugar do botão que flutuava sobre o texto. Em tela
// estreita o número desce inteiro para a linha de baixo.
export function ajudaZapHtml() {
  return `<p class="ajuda-zap">Ficou com dúvida? <a href="${ZAP_DUVIDAS}" target="_blank" rel="noopener noreferrer">Pergunte pelo WhatsApp <span class="inteiro">(35) 98421-5361</span><span class="so-leitor"> (abre em outra aba)</span></a></p>`;
}
