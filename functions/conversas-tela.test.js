"use strict";

// A tela "Conversas" do painel da recepcao (public/recepcao.*), de 29/12/2026.
// O servidor tem os proprios testes (whatsapp-conversas.test.js e
// conversas-painel.test.js). Aqui: o que a tela faz com o que recebe. As
// funcoes sao tiradas do proprio recepcao.js e rodadas fora do navegador.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const publico = path.join(__dirname, "..", "public");
const painelJs = fs.readFileSync(path.join(publico, "recepcao.js"), "utf8");
const painelHtml = fs.readFileSync(path.join(publico, "recepcao.html"), "utf8");
const painelCss = fs.readFileSync(path.join(publico, "recepcao.css"), "utf8");

const inicioBloco = painelJs.indexOf("// ---- Conversas do WhatsApp ---");
const fimBloco = painelJs.indexOf("// ---- RG pronto para retirar ---");
assert.ok(inicioBloco > 0 && fimBloco > inicioBloco, "Bloco das conversas nao encontrado em recepcao.js.");
const bloco = painelJs.slice(inicioBloco, fimBloco);
const blocoSemComentarios = bloco.replace(/^\s*\/\/[^\n]*$/gm, "");

function extrairFuncao(nome) {
  const marcador = new RegExp(`(?:async )?function ${nome}\\(`).exec(painelJs);
  assert.ok(marcador, `Funcao ${nome} nao encontrada.`);
  let nivel = 0;
  for (let i = painelJs.indexOf("{", painelJs.indexOf(")", marcador.index)); i < painelJs.length; i++) {
    if (painelJs[i] === "{") nivel++;
    if (painelJs[i] === "}" && --nivel === 0) return painelJs.slice(marcador.index, i + 1);
  }
  throw new Error(`Fim da funcao ${nome} nao encontrado.`);
}

function extrairConst(nome) {
  const inicio = bloco.indexOf(`const ${nome} = `);
  assert.notEqual(inicio, -1, `Constante ${nome} nao encontrada.`);
  const umaLinha = bloco.indexOf(";\n", inicio);
  const objeto = bloco.indexOf("\n};", inicio);
  const abreObjeto = /^const \w+ = \{\s*$/m.test(bloco.slice(inicio, bloco.indexOf("\n", inicio)));
  return abreObjeto ? bloco.slice(inicio, objeto + 3) : bloco.slice(inicio, umaLinha + 1);
}

// Monta as funcoes pedidas num escopo so delas. "ambiente" entra como variaveis.
function montar(funcoes, constantes = [], ambiente = {}) {
  const codigo = [...constantes.map(extrairConst), ...funcoes.map(extrairFuncao)].join("\n");
  const nomes = Object.keys(ambiente);
  return new Function(...nomes, `${codigo}\nreturn { ${funcoes.join(", ")} };`)(...nomes.map((n) => ambiente[n]));
}

const TAGS_PERMITIDAS = /<\/?(strong|em|s)>/g;
const semTagsPermitidas = (html) => html.replace(TAGS_PERMITIDAS, "");

test("a aba Conversas fica entre RG pronto e Configuração, com painel proprio", () => {
  const abas = [...painelHtml.matchAll(/id="btn-vista-([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(abas, ["hoje", "lista", "retirada", "conversas", "config", "relatorios"]);
  assert.match(painelHtml, /<button type="button" class="btn-vista" id="btn-vista-conversas" role="tab" aria-selected="false" aria-controls="vista-conversas" data-acao="vista" data-vista="conversas">/);
  assert.match(painelHtml, /<section id="vista-conversas" role="tabpanel" aria-labelledby="btn-vista-conversas" hidden>/);
  assert.match(painelJs, /const VISTAS_PAINEL = \["hoje", "lista", "retirada", "conversas", "config", "relatorios"\];/);
  // Entrar na aba liga a atualizacao; sair desliga.
  const vista = extrairFuncao("mostrarVistaPainel");
  assert.match(vista, /if \(vistaPainelAtual === "conversas"\) iniciarConversas\(\);\s*else if \(anterior === "conversas"\) pararConversas\(\);/);
  assert.match(vista, /if \(vistaPainelAtual === "conversas" && conversasEstado\.semAcesso\) vistaPainelAtual = "hoje";/);
});

test("a tela avisa, antes de qualquer resposta, que responder para o robo por 24 horas", () => {
  const secao = painelHtml.slice(painelHtml.indexOf('<section id="vista-conversas"'), painelHtml.indexOf('<section id="vista-relatorios"'));
  assert.match(secao, /Se você responder por aqui, ele para de responder a essa pessoa por 24 horas\./);
  assert.match(extrairFuncao("notaDaConversa"), /Ao enviar, o robô para de responder a esta pessoa por 24 horas\./);
  assert.match(secao, /<textarea id="conversa-texto" rows="1" maxlength="1500"/);
  assert.match(bloco, /const CONVERSAS_TEXTO_MAXIMO = 1500;/);
});

test("o painel so fala com a callable: nada de WhatsApp direto e nada guardado no navegador", () => {
  assert.equal((blocoSemComentarios.match(/httpsCallable\(/g) || []).length, 1);
  assert.match(blocoSemComentarios, /functions\.httpsCallable\("conversasWhatsappAdmin", \{ timeout: 40000 \}\)/);
  for (const proibido of [/\bfetch\(/, /XMLHttpRequest/, /WebSocket/, /localStorage/, /sessionStorage/, /indexedDB/, /document\.cookie/, /https?:\/\//, /db\.collection/]) {
    assert.doesNotMatch(blocoSemComentarios, proibido, `O bloco das conversas nao deveria usar ${proibido}.`);
  }
});

test("o que a pessoa escreveu nunca vira marcacao: so negrito, italico e riscado do WhatsApp", () => {
  const { textoWhatsappHtml } = montar(["textoSeguro", "textoWhatsappHtml"]);
  const hostil = '<img src=x onerror=alert(1)> <b>oi</b> <script>alert(2)</script> "aspas" & \'apostrofo\'';
  const saida = textoWhatsappHtml(hostil);
  assert.doesNotMatch(saida, /<(?!\/?(strong|em|s)>)/, "Sobrou uma tag que nao e de formatacao.");
  assert.match(saida, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(saida, /&quot;aspas&quot; &amp; &#0?39;apostrofo&#0?39;/);

  assert.equal(textoWhatsappHtml("*negrito* _itálico_ ~riscado~"), "<strong>negrito</strong> <em>itálico</em> <s>riscado</s>");
  assert.equal(textoWhatsappHtml("Leve a *certidão de nascimento* original."), "Leve a <strong>certidão de nascimento</strong> original.");
  // Conta, nome de arquivo e asterisco solto nao viram formatacao.
  assert.equal(textoWhatsappHtml("2*3*4"), "2*3*4");
  assert.equal(textoWhatsappHtml("arquivo_de_teste_final.pdf"), "arquivo_de_teste_final.pdf");
  assert.equal(textoWhatsappHtml("* item solto *"), "* item solto *");
  // Formatacao nao atravessa linha e nao fecha tag aberta pela pessoa.
  assert.equal(textoWhatsappHtml("*uma\nduas*"), "*uma\nduas*");
  assert.equal(semTagsPermitidas(textoWhatsappHtml("*<b>x</b>*")), "&lt;b&gt;x&lt;/b&gt;");
  // Link continua texto: o painel nao cria link clicavel a partir de mensagem.
  assert.doesNotMatch(textoWhatsappHtml("veja https://exemplo.test/pagina"), /<a\b/);
});

test("a mensagem e desenhada escapada; anexo aparece como marca, com a legenda", () => {
  const { mensagemConversaHtml } = montar(
    ["textoSeguro", "textoWhatsappHtml", "mensagemConversaHtml"],
    ["HORA_CONVERSA", "MIDIA_CONVERSA", "SITUACAO_CONVERSA"]
  );
  const base = { id: "a", quando: Date.UTC(2026, 11, 29, 15, 4), origem: "pessoa", tipo: "texto", texto: "<svg onload=alert(1)>", situacao: "" };
  const daPessoa = mensagemConversaHtml(base);
  assert.match(daPessoa, /class="msg msg-pessoa"/);
  assert.match(daPessoa, /&lt;svg onload=alert\(1\)&gt;/);
  assert.doesNotMatch(daPessoa, /<svg/);
  assert.match(daPessoa, /<time datetime="2026-12-29T15:04:00\.000Z">12:04<\/time>/, "Hora de Brasilia, nao a do computador.");
  assert.doesNotMatch(daPessoa, /fa-check/, "Mensagem da pessoa nao tem sinal de entrega.");

  const foto = mensagemConversaHtml({ ...base, tipo: "foto", texto: "minha certidão" });
  assert.match(foto, /fa-image/);
  assert.match(foto, /<strong>Foto<\/strong>/);
  assert.match(foto, /Só abre no celular do RG\./);
  assert.match(foto, /minha certidão/);
  const audio = mensagemConversaHtml({ ...base, tipo: "áudio", texto: "" });
  assert.match(audio, /<strong>Áudio<\/strong>/);
  assert.doesNotMatch(audio, /class="msg-texto"/);
  // Tipo que a tela nao conhece vira "Arquivo", nunca texto cru.
  assert.match(mensagemConversaHtml({ ...base, tipo: "<b>", texto: "" }), /<strong>Arquivo<\/strong>/);

  const lida = mensagemConversaHtml({ ...base, origem: "sistema", texto: "ok", situacao: "read" });
  assert.match(lida, /class="msg msg-nossa"/);
  assert.match(lida, /fa-check-double msg-lida/);
  assert.match(lida, /<span class="sr-only">lida<\/span>/);
  const falhou = mensagemConversaHtml({ ...base, origem: "celular", texto: "ok", situacao: "error" });
  assert.match(falhou, /class="msg msg-nossa msg-falhou"/);
  assert.match(falhou, /Não enviada/);
  assert.doesNotMatch(falhou, /fa-check/);
});

test("a linha da lista escapa o texto e troca a marca do anexo pelo nome", () => {
  const { previaConversaHtml } = montar(["textoSeguro", "previaConversaHtml"], ["MIDIA_CONVERSA"]);
  assert.equal(previaConversaHtml("<b>oi</b>"), "&lt;b&gt;oi&lt;/b&gt;");
  assert.equal(previaConversaHtml(""), "Sem texto");
  assert.match(previaConversaHtml("[foto] <i>legenda</i>"), /^<i class="fa-solid fa-image" aria-hidden="true"><\/i> Foto: &lt;i&gt;legenda&lt;\/i&gt;$/);
  assert.match(previaConversaHtml("[áudio]"), /^<i class="fa-solid fa-microphone" aria-hidden="true"><\/i> Áudio$/);
  // Marca desconhecida fica como texto.
  assert.equal(previaConversaHtml("[<script>] x"), "[&lt;script&gt;] x");
});

test("a busca acha por nome sem acento e por numero, com ou sem mascara", () => {
  const { conversaCombinaComBusca } = montar(["normalizarNomeBusca", "conversaCombinaComBusca"]);
  const c = { id: "553580011037@c.us", nome: "José Antônio", telefone: "5535980011037" };
  assert.equal(conversaCombinaComBusca(c, "jose"), true);
  assert.equal(conversaCombinaComBusca(c, "ANTONIO"), true);
  assert.equal(conversaCombinaComBusca(c, "maria"), false);
  assert.equal(conversaCombinaComBusca(c, "98001"), true);
  assert.equal(conversaCombinaComBusca(c, "(35) 98001-1037"), true);
  assert.equal(conversaCombinaComBusca(c, "80011037"), true, "O WhatsApp guarda numero antigo sem o nono digito.");
  assert.equal(conversaCombinaComBusca(c, "12"), false, "Dois digitos nao bastam.");
  assert.equal(conversaCombinaComBusca({ id: "100200300400500@lid", nome: "", telefone: "" }, "jose"), false);
});

test("telefone aparece com mascara e conversa sem nome nem numero tem titulo", () => {
  const { telefoneConversa, tituloConversa } = montar(["telefoneConversa", "tituloConversa"]);
  assert.equal(telefoneConversa("5535980011037"), "(35) 98001-1037");
  assert.equal(telefoneConversa(""), "");
  assert.equal(telefoneConversa("123"), "");
  assert.equal(tituloConversa({ nome: "Ana", telefone: "5535980011037" }), "Ana");
  assert.equal(tituloConversa({ nome: "", telefone: "5535980011037" }), "(35) 98001-1037");
  assert.equal(tituloConversa({ nome: "", telefone: "" }), "Número não identificado");
});

test("erro no envio: sem certeza, a tela nao afirma que a mensagem nao saiu", () => {
  const frase = (motivo, quando, onLine = true) => montar(
    ["motivoErroConversas", "fraseErroConversas"], [], { navigator: { onLine } }
  ).fraseErroConversas(motivo === null ? new Error("rede") : { details: { motivo } }, quando);

  for (const motivo of ["whatsapp", "sem_resposta", null]) {
    assert.equal(frase(motivo, "enviar"), "Não deu para confirmar se a mensagem saiu. Confira a conversa antes de enviar de novo.");
  }
  assert.match(frase(null, "enviar", false), /^Sem internet\. Quando a conexão voltar, confira na conversa se a mensagem saiu/);
  // Quando o servidor recusou antes de enviar, a frase diz o que fazer.
  assert.match(frase("sem_conversa", "enviar"), /só dá para responder a quem já escreveu/);
  assert.match(frase("texto_longo", "enviar"), /1\.500 letras/);
  assert.match(frase("muitas", "enviar"), /Espere um minuto/);
  assert.match(frase("configuracao", "ler"), /ainda não estão ligadas no servidor/);
  assert.match(frase("pedido", "enviar"), /Atualize a página/);
  assert.match(frase("whatsapp", "ler"), /O WhatsApp do RG não respondeu/);
  assert.match(frase(null, "ler", false), /^Sem internet\. Confira a conexão/);
  assert.match(frase("sem_resposta", "retomar"), /devolver a conversa ao robô/);
  // Nenhuma frase mostra codigo, endereco ou o texto do erro do servidor.
  const todas = ["sem_acesso", "muitas", "configuracao", "sem_conversa", "texto_vazio", "texto_longo", "pedido", "whatsapp", "sem_resposta", null]
    .flatMap((m) => ["ler", "enviar", "retomar"].map((q) => frase(m, q)));
  for (const f of todas) assert.doesNotMatch(f, /https?:|functions\/|n8n|WAHA|token|undefined|\[object/i);

  // So os erros em que o servidor recusou antes de enviar dispensam a conferencia.
  const enviar = extrairFuncao("enviarConversa");
  assert.match(enviar, /semCerteza = !\["muitas", "configuracao", "sem_conversa", "texto_vazio", "texto_longo", "pedido"\]\.includes\(motivoErroConversas\(erro\)\);/);
  assert.match(enviar, /const incerto = semCerteza \? \{ texto, desde: inicio, saiu: false \} : null;/);
  // O aviso de "enviada" para quem ja trocou de conversa so sai se o envio deu certo.
  assert.match(enviar, /else if \(enviada\) avisoPainel\(`Mensagem enviada para \$\{para\}\.`, "sucesso"\);/);
});

test("mensagens se juntam por id e a bolha do envio sai quando a de verdade chega", () => {
  const conversasEstado = { mensagens: [] };
  const { juntarMensagensConversa } = montar(["juntarMensagensConversa"], [], { conversasEstado });
  const agora = Date.now();
  const m = (id, quando, origem, texto) => ({ id, quando, origem, tipo: "texto", texto, situacao: "" });

  assert.equal(juntarMensagensConversa([m("b", agora - 2000, "sistema", "menu"), m("a", agora - 3000, "pessoa", "oi")]), 1);
  assert.deepEqual(conversasEstado.mensagens.map((x) => x.id), ["a", "b"], "Da mais antiga para a mais nova.");
  // A mesma pagina de novo nao duplica nem conta como nova.
  assert.equal(juntarMensagensConversa([m("a", agora - 3000, "pessoa", "oi"), m("b", agora - 2000, "sistema", "menu")]), 0);
  assert.equal(conversasEstado.mensagens.length, 2);

  // Bolha local: fica ate a mensagem de verdade aparecer (pelo id devolvido ou pelo texto).
  conversasEstado.mensagens.push({ ...m("local-1", agora, "sistema", "Pode vir amanhã."), local: true, idReal: "real-9" });
  juntarMensagensConversa([m("c", agora - 1000, "pessoa", "posso ir amanhã?")]);
  assert.equal(conversasEstado.mensagens.filter((x) => x.local).length, 1);
  juntarMensagensConversa([m("real-9", agora + 500, "sistema", "Pode vir amanhã.")]);
  assert.deepEqual(conversasEstado.mensagens.map((x) => x.id), ["a", "b", "c", "real-9"]);

  conversasEstado.mensagens.push({ ...m("local-2", agora, "sistema", "Até lá!"), local: true, idReal: "" });
  // Texto igual vindo da pessoa nao derruba a bolha; vindo de nos, sim.
  juntarMensagensConversa([m("d", agora + 100, "pessoa", "Até lá!")]);
  assert.equal(conversasEstado.mensagens.some((x) => x.id === "local-2"), true);
  juntarMensagensConversa([m("e", agora + 200, "celular", "Até lá!")]);
  assert.equal(conversasEstado.mensagens.some((x) => x.id === "local-2"), false);
});

test("envio sem confirmacao: se a mensagem apareceu na conversa, o texto sai da caixa", () => {
  const agora = Date.now();
  const campo = { value: "Pode vir amanhã às 15h." };
  const chamadas = [];
  const conversasEstado = { aberta: { id: "c1" }, conferirEnvio: { texto: "Pode vir amanhã às 15h.", desde: agora, saiu: false } };
  const pendente = conversasEstado.conferirEnvio;
  const conversasEnviosIncertos = new Map([["c1", pendente], ["c2", { texto: "de outra conversa", desde: agora, saiu: false }]]);
  const { conferirEnvioPendente } = montar(["conferirEnvioPendente"], [], {
    conversasEstado,
    conversasEnviosIncertos,
    document: { getElementById: () => campo },
    ajustarCampoConversa: (c) => chamadas.push(c.value)
  });
  const m = (origem, texto, quando) => ({ id: "x", quando, origem, tipo: "texto", texto, situacao: "" });

  // Ainda nao apareceu: nada muda, a pessoa continua com o texto na caixa.
  conferirEnvioPendente([m("pessoa", "Pode vir amanhã às 15h.", agora + 1000), m("sistema", "outra coisa", agora + 1000)]);
  assert.equal(campo.value, "Pode vir amanhã às 15h.");
  assert.equal(conversasEstado.conferirEnvio, pendente);
  // Apareceu, vinda de nos: saiu.
  conferirEnvioPendente([m("sistema", "Pode vir amanhã às 15h.", agora + 1500)]);
  assert.equal(campo.value, "");
  assert.deepEqual(chamadas, [""]);
  assert.equal(pendente.saiu, true);
  assert.equal(conversasEstado.conferirEnvio, null);
  assert.deepEqual([...conversasEnviosIncertos.keys()], ["c2"], "So a pendencia desta conversa sai.");

  // Se a pessoa ja mudou o texto da caixa, ele fica.
  const outro = { value: "texto novo" };
  const estado2 = { aberta: { id: "c1" }, conferirEnvio: { texto: "antigo", desde: agora, saiu: false } };
  montar(["conferirEnvioPendente"], [], { conversasEstado: estado2, conversasEnviosIncertos: new Map(), document: { getElementById: () => outro }, ajustarCampoConversa: () => {} })
    .conferirEnvioPendente([m("sistema", "antigo", agora + 10)]);
  assert.equal(outro.value, "texto novo");
  // Mensagem igual de antes do envio nao conta.
  const estado3 = { aberta: { id: "c1" }, conferirEnvio: { texto: "bom dia", desde: agora, saiu: false } };
  montar(["conferirEnvioPendente"], [], { conversasEstado: estado3, conversasEnviosIncertos: new Map(), document: { getElementById: () => ({ value: "bom dia" }) }, ajustarCampoConversa: () => {} })
    .conferirEnvioPendente([m("sistema", "bom dia", agora - 3600000)]);
  assert.equal(estado3.conferirEnvio.saiu, false);
  // Depois de dois minutos sem aparecer, a pendencia e largada (aqui e no mapa).
  const velho = { texto: "sumiu", desde: agora - 130000, saiu: false };
  const estado4 = { aberta: { id: "c9" }, conferirEnvio: velho };
  const mapa4 = new Map([["c9", velho]]);
  montar(["conferirEnvioPendente"], [], { conversasEstado: estado4, conversasEnviosIncertos: mapa4, document: { getElementById: () => ({ value: "sumiu" }) }, ajustarCampoConversa: () => {} })
    .conferirEnvioPendente([]);
  assert.equal(estado4.conferirEnvio, null);
  assert.equal(mapa4.size, 0);

  // A pendencia e por conversa e sobrevive a troca: abrir de novo a retoma.
  assert.match(extrairFuncao("abrirConversa"), /Object\.assign\(e, estadoInicialDaConversa\(\)\);\s*e\.conferirEnvio = conversasEnviosIncertos\.get\(id\) \|\| null;/);
  assert.match(extrairFuncao("enviarConversa"), /if \(incerto\) conversasEnviosIncertos\.set\(id, incerto\);/);
  assert.match(extrairFuncao("limparTelaDeConversas"), /conversasEnviosIncertos\.clear\(\);/);
});

test("sem acesso as conversas tira so a aba; a sessao so cai por acesso revogado de verdade", async () => {
  const visto = [];
  const { falhaDeAcessoConversas } = montar(["motivoErroConversas", "falhaDeAcessoConversas"], [], {
    aplicarAcessoConversas: (liberado) => visto.push(["aba", liberado]),
    avisoPainel: (texto, tipo) => visto.push(["aviso", tipo]),
    fraseErroConversas: () => "frase",
    encerrarSessaoPorAcessoRevogado: async (erro) => { visto.push(["sessao", erro.code]); return erro.code === "functions/permission-denied"; }
  });
  assert.equal(await falhaDeAcessoConversas({ code: "functions/failed-precondition", details: { motivo: "sem_acesso" } }), true);
  assert.deepEqual(visto, [["aba", false], ["aviso", "erro"]]);
  visto.length = 0;
  assert.equal(await falhaDeAcessoConversas({ code: "functions/permission-denied" }), true);
  assert.equal(await falhaDeAcessoConversas({ code: "functions/unavailable", details: { motivo: "whatsapp" } }), false);
  assert.deepEqual(visto, [["sessao", "functions/permission-denied"], ["sessao", "functions/unavailable"]]);
});

test("conversas: false esconde a aba sem entrar na validacao do login", () => {
  assert.doesNotMatch(extrairFuncao("validarAdministradorAtivo"), /conversa/i);
  const inicio = painelJs.indexOf("auth.onAuthStateChanged");
  const entrada = painelJs.slice(inicio, painelJs.indexOf("async function fazerLogin", inicio));
  const validacao = entrada.indexOf("cadastro = await validarAdministradorAtivo(user) || {};");
  const aplicacao = entrada.indexOf('try { aplicarAcessoConversas(cadastro.conversas !== false); } catch (erro) { console.warn("Aba de conversas indisponivel", erro); }');
  const revogado = entrada.indexOf("await encerrarSessaoPorAcessoRevogado(e)");
  assert.ok(validacao > 0 && revogado > validacao && aplicacao > revogado, "A aba e decidida depois de a validacao terminar, em try proprio.");
  // Ao sair do painel, nada das conversas fica na pagina.
  const saida = entrada.slice(entrada.lastIndexOf("else {"));
  assert.match(saida, /limparTelaDeConversas\(\);/);
  const limpar = extrairFuncao("limparTelaDeConversas");
  assert.match(limpar, /pararConversas\(\);/);
  assert.match(limpar, /conversasRascunhos\.clear\(\);/);
  assert.match(limpar, /lista: \[\]/);
  assert.match(limpar, /e\.sessao \+= 1;/);
  assert.match(extrairFuncao("renderConversaAberta"), /getElementById\("conversa-mensagens"\)\.innerHTML = "";/);
});

test("atualizacao sozinha: 15 s na conversa, 60 s na lista, para em 10 min e so com a tela visivel", () => {
  assert.match(bloco, /const CONVERSAS_ABERTA_MS = 15 \* 1000;/);
  assert.match(bloco, /const CONVERSAS_LISTA_MS = 60 \* 1000;/);
  assert.match(bloco, /const CONVERSAS_OCIOSO_MS = 10 \* 60 \* 1000;/);
  const passo = extrairFuncao("passoConversas");
  assert.match(passo, /if \(vistaPainelAtual !== "conversas" \|\| document\.visibilityState !== "visible" \|\| e\.semAcesso \|\| !auth\.currentUser\) return;/);
  assert.match(passo, /if \(e\.aberta && !e\.enviando && agora - e\.conversaEm >= CONVERSAS_ABERTA_MS\) carregarConversaAberta\(\{ silencioso: true \}\);/);
  // A atualizacao sozinha nunca pede o quadro do agendamento (le o Firestore) nem conta como uso.
  assert.doesNotMatch(passo, /comAgenda|registrarUsoConversas/);
  // Mensagens antigas e conversas antigas: por paginas de 50.
  assert.match(bloco, /const CONVERSAS_PAGINA = 50;/);
  assert.match(extrairFuncao("carregarMensagensAntigas"), /pulo: e\.paginasMensagens \* CONVERSAS_PAGINA/);
  assert.match(extrairFuncao("buscarListaDeConversas"), /pulo: mais \? e\.paginasLista \* CONVERSAS_PAGINA : 0/);
});

test("clique em Mais conversas no meio de uma atualizacao sozinha espera e roda, nao se perde", async () => {
  const pedidos = [];
  const soltar = [];
  const desenhos = [];
  const conversasEstado = {
    lista: [], temMais: true, paginasLista: 1, listaEm: 1, listaFalhou: false, carregandoLista: false, buscaDaLista: null,
    erroLista: "", sessao: 0, semAcesso: false, aberta: null
  };
  const { carregarConversas } = montar(["carregarConversas", "buscarListaDeConversas"], ["CONVERSAS_PAGINA"], {
    conversasEstado,
    pedirConversas: (pedido) => { pedidos.push(pedido); return new Promise((resolve) => soltar.push(() => resolve({ conversas: [], temMais: true }))); },
    juntarListaConversas: () => {},
    registrarUsoConversas: () => {},
    renderListaConversas: () => desenhos.push(conversasEstado.carregandoLista),
    marcarAtualizacaoConversas: () => {},
    anunciarConversas: () => {},
    tituloConversa: () => "",
    falhaDeAcessoConversas: async () => false,
    fraseErroConversas: () => "erro"
  });
  const vez = () => new Promise((resolve) => setImmediate(resolve));

  const sozinha = carregarConversas({ silencioso: true });
  assert.equal(pedidos.length, 1);
  assert.equal(conversasEstado.carregandoLista, false, "A atualizacao sozinha nao troca o botao por Carregando.");
  await carregarConversas({ silencioso: true });
  assert.equal(pedidos.length, 1, "Outra atualizacao sozinha no meio desiste.");

  const pedida = carregarConversas({ mais: true });
  assert.equal(conversasEstado.carregandoLista, true, "A pessoa ve na hora que o pedido foi aceito.");
  assert.equal(pedidos.length, 1, "O pedido espera a busca que esta no meio.");
  await carregarConversas({ mais: true });
  assert.equal(pedidos.length, 1, "Clique repetido nao vira dois pedidos.");

  soltar[0]();
  await sozinha;
  await vez();
  assert.equal(pedidos.length, 2);
  assert.deepEqual(pedidos[1], { acao: "conversas", limite: 50, pulo: 50 });
  assert.equal(conversasEstado.carregandoLista, true);
  soltar[1]();
  await pedida;
  assert.equal(conversasEstado.carregandoLista, false);
  assert.equal(conversasEstado.buscaDaLista, null);
  assert.equal(conversasEstado.paginasLista, 2);
  assert.equal(desenhos[desenhos.length - 1], false);

  // Sem acesso, nada e pedido. Tela limpa no meio: a resposta velha nao mexe em nada.
  conversasEstado.semAcesso = true;
  await carregarConversas();
  assert.equal(pedidos.length, 2);
  conversasEstado.semAcesso = false;
  const velha = carregarConversas();
  conversasEstado.sessao += 1;
  conversasEstado.lista = [];
  soltar[2]();
  await velha;
  assert.equal(conversasEstado.paginasLista, 2, "Resposta de antes da limpeza e ignorada.");
});

test("rascunho e de cada conversa e Enter so envia com mouse e teclado", () => {
  const abrir = extrairFuncao("abrirConversa");
  assert.match(abrir, /campo\.value = conversasRascunhos\.get\(id\) \|\| "";/);
  assert.match(extrairFuncao("ajustarCampoConversa"), /conversasRascunhos\.set\(e\.aberta\.id, campo\.value\);/);
  assert.match(extrairFuncao("teclaEnterEnviaConversa"), /\(hover: hover\) and \(pointer: fine\)/);
  assert.match(bloco, /if \(evento\.key !== "Enter" \|\| evento\.shiftKey \|\| evento\.isComposing \|\| !teclaEnterEnviaConversa\(\)\) return;/);
  // Resposta que chega depois de a pessoa trocar de conversa nao mexe na tela.
  const enviar = extrairFuncao("enviarConversa");
  assert.match(enviar, /const geracao = e\.geracao;/);
  assert.match(enviar, /if \(geracao === e\.geracao\) \{\s*campo\.value = "";/);
});

test("o registro do painel mostra as acoes novas e a conversa pelo final do numero", () => {
  const { acaoLogLabel } = montar(["acaoLogLabel"]);
  assert.equal(acaoLogLabel("whatsapp_conversa_resposta"), "Resposta pelo WhatsApp (painel)");
  assert.equal(acaoLogLabel("whatsapp_conversa_devolvida"), "Conversa devolvida ao robô");
  const { nomeCidadaoDoLog } = montar(["nomeCidadaoDoLog"], [], { buscarAgendamentoCache: () => null });
  assert.equal(nomeCidadaoDoLog({ detalhes: { conversa: "WhatsApp final 1037", tamanho: 12 } }), "WhatsApp final 1037");
  assert.equal(nomeCidadaoDoLog({ detalhes: {} }), "Configuração do painel");
});

test("o estilo das conversas usa so as cores do painel e some com a lista ate 860px", () => {
  const inicio = painelCss.indexOf("/* ---- 15. Conversas do WhatsApp");
  assert.notEqual(inicio, -1, "Secao 15 nao encontrada em recepcao.css.");
  const secao = painelCss.slice(inicio);
  assert.doesNotMatch(secao.replace(/\/\*[\s\S]*?\*\//g, ""), /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/, "Cor fixa: o modo escuro so troca tokens.");
  assert.match(secao, /@media \(max-width: 860px\) \{[\s\S]*#vista-conversas\.com-conversa \.conversas-coluna \{ display: none; \}/);
  assert.match(bloco, /const CONVERSAS_UMA_COLUNA = "\(max-width: 860px\)";/);
  assert.match(secao, /\.msg-texto \{ white-space: pre-wrap; \}/);
  assert.match(secao, /overflow-wrap: anywhere/);
});

test("no celular, a lista volta ao mesmo ponto depois da conversa, pelo botao ou pelo voltar do aparelho", () => {
  const chamadas = [];
  const history = {
    scrollRestoration: "auto",
    pushState: () => chamadas.push(["pushState", window.scrollY, history.scrollRestoration]),
    back: () => chamadas.push(["back"])
  };
  const window = { scrollY: 420, scrollTo: ({ top }) => { window.scrollY = top; } };
  const item = { dataset: { id: "c1" }, focus: (opcoes) => chamadas.push(["foco", Boolean(opcoes && opcoes.preventScroll)]) };
  const campo = { value: "", focus: () => {} };
  const document = { getElementById: () => campo, querySelectorAll: () => [item] };
  const conversasEstado = {
    lista: [{ id: "c1", nome: "Ana", telefone: "5535999990000" }],
    aberta: null, semAcesso: false, noHistorico: false, geracao: 0, rolagemDaLista: 0
  };
  const quadros = [];
  const { abrirConversa, fecharConversaEVoltarALista, voltarConversas } = montar(
    ["abrirConversa", "fecharConversaAberta", "fecharConversaEVoltarALista", "voltarConversas"], [], {
      conversasEstado, conversasRascunhos: new Map(), conversasEnviosIncertos: new Map(), document, window, history,
      vistaPainelAtual: "conversas",
      estadoInicialDaConversa: () => ({}), registrarUsoConversas: () => {}, conversasEmUmaColuna: () => true,
      renderListaConversas: () => {}, renderConversaAberta: () => {}, ajustarCampoConversa: () => {},
      teclaEnterEnviaConversa: () => false, carregarConversaAberta: () => {},
      requestAnimationFrame: (f) => quadros.push(f)
    });

  abrirConversa("c1");
  // A entrada no historico entra com a lista ainda na tela (rolagem 420) e ja
  // com a rolagem por conta desta tela.
  assert.deepEqual(chamadas[0], ["pushState", 420, "manual"]);
  assert.equal(conversasEstado.noHistorico, true);
  assert.equal(conversasEstado.rolagemDaLista, 420);
  assert.equal(window.scrollY, 0, "A conversa abre do alto da pagina.");

  // O botao "Conversas" volta pelo historico: quem fecha e o popstate.
  voltarConversas();
  assert.deepEqual(chamadas[chamadas.length - 1], ["back"]);

  // O que o popstate faz com a aba Conversas na frente.
  conversasEstado.noHistorico = false;
  fecharConversaEVoltarALista();
  assert.equal(conversasEstado.aberta, null);
  assert.equal(window.scrollY, 420, "A lista volta ao ponto em que estava.");
  assert.deepEqual(chamadas[chamadas.length - 1], ["foco", true], "O foco volta para a conversa na lista, sem rolar.");
  // O navegador pode repor a rolagem por conta propria logo depois: o quadro seguinte corrige.
  window.scrollY = 0;
  quadros.splice(0).forEach((f) => f());
  assert.equal(window.scrollY, 420);

  // Se a pessoa ja abriu outra conversa antes do quadro seguinte, ele nao mexe na rolagem.
  abrirConversa("c1");
  conversasEstado.noHistorico = false;
  fecharConversaEVoltarALista();
  conversasEstado.aberta = { id: "c2" };
  window.scrollY = 0;
  quadros.splice(0).forEach((f) => f());
  assert.equal(window.scrollY, 0);

  // O ouvinte do voltar: devolve a rolagem ao navegador e, com outra aba do
  // painel na frente, so desfaz a conversa (nao rola nem muda o foco).
  assert.match(bloco, /window\.addEventListener\("popstate", \(\) => \{\s*const e = conversasEstado;\s*if \(!e\.noHistorico\) return;\s*e\.noHistorico = false;\s*if \("scrollRestoration" in history\) history\.scrollRestoration = "auto";\s*if \(!e\.aberta\) return;/);
  assert.match(bloco, /if \(vistaPainelAtual === "conversas"\) fecharConversaEVoltarALista\(\);\s*else \{\s*fecharConversaAberta\(\);\s*renderListaConversas\(\);\s*\}/);
  assert.match(extrairFuncao("limparTelaDeConversas"), /if \(e\.noHistorico && "scrollRestoration" in history\) history\.scrollRestoration = "auto";/);
});

test("no celular, a conversa aberta fica com a tela: a moldura mede a altura e a faixa de estado sai", () => {
  const secao = painelCss.slice(painelCss.indexOf("/* ---- 15. Conversas do WhatsApp"));
  assert.match(secao, /#vista-conversas\.com-conversa \.conversa \{ display: block; height: 100%; \}/);
  assert.match(secao, /#vista-conversas\.com-conversa \.conversas \{\s*overflow: hidden;\s*height: max\(400px, calc\(100vh - var\(--conversas-topo\) - var\(--conversas-rodape\)\)\);\s*height: max\(400px, calc\(100dvh - var\(--conversas-topo\) - var\(--conversas-rodape\)\)\);\s*\}/);
  assert.match(secao, /\.conteudo:has\(> #vista-conversas\.com-conversa:not\(\[hidden\]\)\) > \.faixa \{ display: none; \}/);
  // A faixa e filha direta do conteudo, como a aba: e disso que a regra acima depende.
  assert.match(painelHtml, /<main class="conteudo" id="conteudo"[^>]*>\s*(?:<!--[\s\S]*?-->\s*)*<div class="faixa" id="faixa-estado"><\/div>/);
  assert.match(painelHtml, /\n        <section id="vista-conversas" role="tabpanel"/);
});

test("depois de enviar a tela vai ao fim uma vez; a conferencia que chega depois nao puxa de volta quem subiu", () => {
  const enviar = extrairFuncao("enviarConversa");
  assert.match(enviar, /renderConversaAberta\("fim"\);\s*campo\.focus\(\{ preventScroll: true \}\);[\s\S]*?carregarConversaAberta\(\{ silencioso: true \}\);/);
  assert.doesNotMatch(enviar, /carregarConversaAberta\(\{[^}]*modo: "fim"/);

  // "manter": fica no fim so se a pessoa ja estava no fim; "topo": as antigas
  // entram por cima sem tirar do lugar o que estava na tela.
  const caixa = { scrollHeight: 1000, scrollTop: 0, clientHeight: 300, innerHTML: "", querySelector: () => null };
  const conversasEstado = { mensagens: [], temMaisAntigas: false, geracaoCarregando: -1, geracao: 1, erroConversa: "", novasForaDaVista: true };
  const { renderMensagensConversa } = montar(["renderMensagensConversa", "noFimDasMensagens"], [], {
    conversasEstado,
    document: { getElementById: () => caixa, activeElement: null },
    diaIsoConversa: () => "", diaNaConversa: () => "", mensagemConversaHtml: () => "", textoSeguro: (v) => v
  });
  // Pessoa lendo la em cima (600 px ate o fim): a tela fica onde esta e o botao continua.
  caixa.scrollTop = 100;
  renderMensagensConversa("manter");
  assert.equal(caixa.scrollTop, 100);
  assert.equal(conversasEstado.novasForaDaVista, true);
  assert.match(caixa.innerHTML, /class="[^"]*conversa-novas"/);
  // Pessoa no fim (ate 80 px): a tela acompanha e o botao some.
  caixa.scrollTop = 660;
  renderMensagensConversa("manter");
  assert.equal(caixa.scrollTop, 1000);
  assert.equal(conversasEstado.novasForaDaVista, false);
  assert.doesNotMatch(caixa.innerHTML, /conversa-novas/);
  // "fim" vai ao fim de qualquer lugar.
  caixa.scrollTop = 0;
  renderMensagensConversa("fim");
  assert.equal(caixa.scrollTop, 1000);
});
