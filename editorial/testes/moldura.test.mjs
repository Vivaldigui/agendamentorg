import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { quebravel } from "../scripts/util.mjs";
import { RAIZ } from "./auxiliares.mjs";

const PUBLICO = path.resolve(RAIZ, "..", "public");
const ler = (caminho) => fs.readFile(path.join(PUBLICO, caminho), "utf8");
const texto = (trecho) => trecho
  .replace(/<svg[\s\S]*?<\/svg>/g, "")
  .replace(/<br\s*\/?>/g, " | ")
  .replace(/<[^>]+>/g, "")
  .replace(/\s+/g, " ")
  .trim();

// O que o rodapé diz: endereço, horário, caminhos e o Instagram, sem a formatação do HTML.
function rodape(html, onde) {
  const bloco = /<footer class="rodape-publico">([\s\S]*?)<\/footer>/.exec(html);
  assert.ok(bloco, `${onde}: sem rodapé`);
  const elos = /<p class="elos">([\s\S]*?)<\/p>/.exec(bloco[1]);
  assert.ok(elos, `${onde}: rodapé sem os caminhos`);
  const instagram = /<a class="instagram-rodape"[^>]*href="([^"]+)"[^>]*aria-label="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(bloco[1]);
  assert.ok(instagram, `${onde}: rodapé sem o Instagram`);
  return {
    frases: [...bloco[1].matchAll(/<p>([\s\S]*?)<\/p>/g)].map((item) => texto(item[1])),
    elos: [...elos[1].matchAll(/<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map((item) => `${item[1]} ${texto(item[2])}`),
    instagram: [instagram[1], instagram[2], texto(instagram[3])]
  };
}

test("o rodape e o mesmo em todas as paginas", async () => {
  const servico = JSON.parse(await fs.readFile(path.join(RAIZ, "dados", "servico.json"), "utf8"));
  const endereco = servico.fatos.endereco.valor;
  const horario = `RG de ${servico.fatos.horario_atendimento_cin.valor}.`;
  const modelo = rodape(await ler("sobre/index.html"), "/sobre/");

  assert.deepEqual(modelo.frases, [`${servico.organizacoes.camara.nome} | ${endereco.rua}, ${endereco.bairro}`, horario]);
  assert.ok(modelo.elos.length >= 3);
  // Escritas à mão (o agendamento e as dúvidas) e geradas (guia e página não encontrada).
  for (const pagina of ["index.html", "duvidas.html", "cin/index.html", "cin/documentos/index.html", "404.html"]) {
    assert.deepEqual(rodape(await ler(pagina), pagina), modelo, `rodapé diferente em ${pagina}`);
  }
  // Todo caminho do rodapé leva a uma página que existe.
  for (const elo of modelo.elos) {
    const destino = elo.split(" ")[0];
    await fs.access(path.join(PUBLICO, destino.endsWith("/") ? `${destino}index.html` : destino));
  }
  // O quadro "Onde" da página do agendamento repete o horário conferido.
  const agendamento = await ler("index.html");
  const onde = /<h2>Onde<\/h2>([\s\S]*?)<\/section>/.exec(agendamento);
  assert.ok(onde, "a página do agendamento perdeu o quadro Onde");
  assert.ok(texto(onde[1]).endsWith(horario), "o quadro Onde não traz o horário conferido");
});

test("o topo das duvidas e o mesmo das paginas geradas", async () => {
  const topo = (html) => /<header class="topo">([\s\S]*?)<\/header>/.exec(html)?.[1].replace(/\s+/g, " ").replace(/> </g, "><").trim();
  const duvidas = topo(await ler("duvidas.html"));
  assert.ok(duvidas);
  assert.match(duvidas, /<a href="\/duvidas\.html" aria-current="page">Ajuda<\/a>/);
  assert.equal(duvidas.replace(' aria-current="page"', ""), topo(await ler("sobre/index.html")));
});

test("e-mail ganha ponto de quebra depois do arroba e o resto do texto fica igual", async () => {
  assert.equal(quebravel("Escreva para secretaria@itanhandu.cam.mg.gov.br."), "Escreva para secretaria@<wbr>itanhandu.cam.mg.gov.br.");
  assert.equal(quebravel("Acompanhe a Câmara: @camaraitanhandu"), "Acompanhe a Câmara: @camaraitanhandu");
  assert.equal(quebravel("Das 14h às 17h &amp; com hora marcada"), "Das 14h às 17h &amp; com hora marcada");

  const sobre = await ler("sobre/index.html");
  const [cabeca, corpo] = sobre.split("</head>");
  assert.ok(corpo.includes("secretaria@<wbr>itanhandu.cam.mg.gov.br"));
  assert.ok(!cabeca.includes("<wbr>"), "o ponto de quebra não entra na descrição nem nos dados estruturados");
  // Rede de segurança para qualquer palavra mais larga que a tela de um celular pequeno.
  assert.match(await ler("assets/cin/guia.css"), /overflow-wrap:\s*break-word/);
});

test("telefone e CEP ficam inteiros na linha", async () => {
  assert.equal(quebravel("WhatsApp (35) 3504-0397 ou (35) 98421-5361."), 'WhatsApp <span class="inteiro">(35) 3504-0397</span> ou <span class="inteiro">(35) 98421-5361</span>.');
  assert.equal(quebravel("Itanhandu, MG, CEP 37464-000."), 'Itanhandu, MG, CEP <span class="inteiro">37464-000</span>.');
  assert.equal(quebravel("Rua Nicolau Scarpa, 332, das 8h às 17h"), "Rua Nicolau Scarpa, 332, das 8h às 17h");
  assert.match(await ler("assets/cin/guia.css"), /\.inteiro \{ white-space: nowrap; \}/);

  // Nas páginas prontas (geradas e as dúvidas, escritas à mão), todo telefone e todo CEP do
  // texto está dentro da marca que impede a quebra. Atributos e dados estruturados ficam de fora.
  const paginas = ["duvidas.html", "404.html", "sobre/index.html", "cin/index.html"];
  for (const pasta of await fs.readdir(path.join(PUBLICO, "cin"), { withFileTypes: true })) {
    if (pasta.isDirectory()) paginas.push(`cin/${pasta.name}/index.html`);
  }
  let conferidos = 0;
  for (const pagina of paginas) {
    const corpo = (await ler(pagina)).split("</head>")[1]
      .replace(/<script[\s\S]*?<\/script>/g, "")
      .replace(/<[^>]+>/g, (marca) => (marca === '<span class="inteiro">' ? "\u0001" : "\u0002"));
    for (const achado of corpo.matchAll(/(\u0001)?(\(\d{2}\) ?\d{4,5}-\d{4}|\b\d{5}-\d{3}\b)/g)) {
      conferidos += 1;
      assert.ok(achado[1], `${pagina}: "${achado[2]}" pode partir no meio da linha`);
    }
  }
  assert.ok(conferidos >= 10, "a conferência dos telefones não achou o que conferir");
});
