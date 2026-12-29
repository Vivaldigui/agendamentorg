"use strict";

// Conversas do WhatsApp do RG no painel da recepcao.
// Pedido do responsavel em 29/12/2026: ver no painel as conversas do numero do
// RG, "como se fosse um zap web".
//
// Caminho: painel -> callable conversasWhatsappAdmin (so admin ativo) -> fluxo
// CinWhatsConversa do n8n da Camara (cabecalho X-Cin-Token, o mesmo segredo da
// fila de avisos) -> WAHA da CIN. O historico fica no WhatsApp: nada das
// conversas e gravado no Firestore. A resposta enviada pelo painel deixa em
// logs_admin so quem enviou, quando, o final do telefone e o tamanho.
//
// So texto. Foto, audio e documento chegam como marca ([foto], [áudio]).
// Responder pelo painel pausa o robo naquela conversa por 24 h (o fluxo grava a
// pausa, a mesma de quando o responsavel escreve pelo celular do numero);
// "retomar" apaga a pausa. Daqui nao se abre conversa nova.
//
// O que vem do fluxo e conferido campo a campo antes de ir ao navegador: o
// painel recebe so texto curto e numeros, nunca o objeto do WAHA.

const ACOES = new Set(["conversas", "mensagens", "enviar", "retomar"]);
const CHAT_VALIDO = /^\d{8,20}@(c\.us|lid)$/;
const TELEFONE_VALIDO = /^55[1-9]{2}9\d{8}$/;
const TEXTO_MAXIMO = 1500;
const ORIGENS = new Set(["pessoa", "sistema", "celular"]);
const TIPOS = new Set(["texto", "foto", "vídeo", "áudio", "documento", "figurinha", "localização", "contato", "enquete", "mídia"]);
const SITUACOES = new Set(["", "error", "pending", "server", "device", "read", "played"]);
const SITUACOES_AGENDA = new Set(["agendado", "passou", "atendido", "faltou", "cancelado"]);

// codigo: o codigo de HttpsError que a callable devolve. motivo: o que o painel
// usa para escolher a frase (a mensagem daqui e so para o log).
function falha(codigo, mensagem, motivo) {
  const erro = new Error(mensagem);
  erro.codigo = codigo;
  erro.motivo = motivo;
  return erro;
}

function inteiro(valor, minimo, maximo, padrao) {
  const n = Math.trunc(Number(valor));
  return Number.isFinite(n) ? Math.min(maximo, Math.max(minimo, n)) : padrao;
}

function curto(valor, limite) {
  return (typeof valor === "string" ? valor : "").slice(0, limite);
}

function instante(valor) {
  const n = Number(valor);
  return Number.isFinite(n) && n > 0 && n < 4102444800000 ? Math.round(n) : 0;
}

function dataISO(valor) {
  const texto = typeof valor === "string" ? valor : "";
  const t = texto ? new Date(texto).getTime() : NaN;
  return Number.isFinite(t) ? new Date(t).toISOString() : "";
}

// O pedido do painel, conferido. Devolve so os campos de cada acao.
function lerPedido(dados) {
  const d = dados && typeof dados === "object" ? dados : {};
  const acao = String(d.acao || "");
  if (!ACOES.has(acao)) throw falha("invalid-argument", "Acao invalida.", "pedido");
  if (acao === "conversas") {
    return { acao, limite: inteiro(d.limite, 1, 50, 30), pulo: inteiro(d.pulo, 0, 5000, 0) };
  }
  const chatId = typeof d.chatId === "string" ? d.chatId : "";
  if (!CHAT_VALIDO.test(chatId)) throw falha("invalid-argument", "Conversa invalida.", "pedido");
  if (acao === "mensagens") {
    return { acao, chatId, limite: inteiro(d.limite, 1, 100, 50), pulo: inteiro(d.pulo, 0, 5000, 0), comAgenda: d.comAgenda === true };
  }
  if (acao === "enviar") {
    const texto = typeof d.texto === "string" ? d.texto.replace(/\r\n?/g, "\n").trim() : "";
    if (!texto) throw falha("invalid-argument", "Mensagem vazia.", "texto_vazio");
    if (texto.length > TEXTO_MAXIMO) throw falha("invalid-argument", "Mensagem longa demais.", "texto_longo");
    return { acao, chatId, texto };
  }
  return { acao, chatId };
}

function limparConversas(corpo) {
  const lista = Array.isArray(corpo && corpo.conversas) ? corpo.conversas : [];
  return {
    conversas: lista
      .filter((c) => c && typeof c === "object" && CHAT_VALIDO.test(String(c.id || "")))
      .slice(0, 50)
      .map((c) => {
        const ultima = c.ultima && typeof c.ultima === "object" ? c.ultima : null;
        return {
          id: String(c.id),
          nome: curto(c.nome, 80),
          telefone: TELEFONE_VALIDO.test(String(c.telefone || "")) ? String(c.telefone) : "",
          quando: instante(c.quando),
          ultima: ultima ? { texto: curto(ultima.texto, 160), origem: ORIGENS.has(ultima.origem) ? ultima.origem : "pessoa" } : null
        };
      }),
    temMais: Boolean(corpo && corpo.temMais === true)
  };
}

function limparMensagens(corpo) {
  const lista = Array.isArray(corpo && corpo.mensagens) ? corpo.mensagens : [];
  return {
    mensagens: lista
      .filter((m) => m && typeof m === "object" && instante(m.quando))
      .slice(-100)
      .map((m) => ({
        id: curto(m.id, 160),
        quando: instante(m.quando),
        origem: ORIGENS.has(m.origem) ? m.origem : "pessoa",
        tipo: TIPOS.has(m.tipo) ? m.tipo : "mídia",
        texto: curto(m.texto, 4000),
        situacao: SITUACOES.has(m.situacao) ? m.situacao : ""
      })),
    temMais: Boolean(corpo && corpo.temMais === true),
    telefone: TELEFONE_VALIDO.test(String((corpo && corpo.telefone) || "")) ? String(corpo.telefone) : "",
    pausadoAte: dataISO(corpo && corpo.pausadoAte),
    saiu: Boolean(corpo && corpo.saiu === true)
  };
}

// aceitarLocal: so no emulador (scripts/painel-local.js), onde o fluxo e um
// servidor de mentira em 127.0.0.1. Em producao o endereco tem de ser https.
function conferirConfig(config, { aceitarLocal = false } = {}) {
  const webhookUrl = String((config && config.webhookUrl) || "").trim();
  const token = String((config && config.token) || "").trim();
  const enderecoValido = /^https:\/\/[^\s]+$/.test(webhookUrl)
    || (aceitarLocal === true && /^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}\/[^\s]*$/.test(webhookUrl));
  if (!enderecoValido) throw falha("internal", "WHATSAPP_CIN_CONVERSAS_URL invalida.", "configuracao");
  if (token.length < 32 || /[\r\n]/.test(token)) throw falha("internal", "WHATSAPP_CIN_N8N_TOKEN invalido.", "configuracao");
  return { webhookUrl, token };
}

function criarServicoConversas({ fetchImpl = fetch, tempoMs = 25000, aceitarLocal = false } = {}) {
  // Um pedido ao fluxo. Qualquer resposta que nao seja 200 com JSON vira falha
  // com motivo; o conteudo da resposta de erro nao segue adiante.
  async function chamar(config, pedido) {
    const { webhookUrl, token } = conferirConfig(config, { aceitarLocal });
    const controle = new AbortController();
    const relogio = setTimeout(() => controle.abort(), tempoMs);
    let resposta;
    let corpo = null;
    try {
      resposta = await fetchImpl(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Cin-Token": token },
        body: JSON.stringify(pedido),
        signal: controle.signal
      });
      corpo = await resposta.json().catch(() => null);
    } catch (erro) {
      throw falha("unavailable", `n8n nao respondeu: ${String(erro && erro.name || erro).slice(0, 60)}`, "sem_resposta");
    } finally {
      clearTimeout(relogio);
    }
    const status = Number(resposta && resposta.status) || 0;
    if (status === 200 && corpo && typeof corpo === "object" && !Array.isArray(corpo)) return corpo;
    if (status === 409) throw falha("failed-precondition", "Numero sem conversa.", "sem_conversa");
    if (status === 400) throw falha("invalid-argument", `Pedido recusado pelo fluxo: ${curto(corpo && corpo.erro, 40)}`, "pedido");
    if (status === 401) throw falha("internal", "O token do Firebase nao confere com o do fluxo.", "configuracao");
    if (status === 502) throw falha("unavailable", `WAHA: ${curto(corpo && corpo.detalhe, 160)}`, "whatsapp");
    throw falha("unavailable", `n8n respondeu ${status}.`, "sem_resposta");
  }

  async function atender(config, pedido) {
    if (pedido.acao === "conversas") {
      return limparConversas(await chamar(config, { acao: "conversas", limite: pedido.limite, pulo: pedido.pulo }));
    }
    if (pedido.acao === "mensagens") {
      return limparMensagens(await chamar(config, { acao: "mensagens", chatId: pedido.chatId, limite: pedido.limite, pulo: pedido.pulo }));
    }
    if (pedido.acao === "enviar") {
      const corpo = await chamar(config, { acao: "enviar", chatId: pedido.chatId, texto: pedido.texto });
      if (corpo.enviado !== true) throw falha("unavailable", "O fluxo nao confirmou o envio.", "whatsapp");
      return { enviado: true, mensagemId: curto(corpo.mensagemId, 160), pausadoAte: dataISO(corpo.pausadoAte) };
    }
    const corpo = await chamar(config, { acao: "retomar", chatId: pedido.chatId });
    if (corpo.ok !== true) throw falha("unavailable", "O fluxo nao confirmou.", "whatsapp");
    return { ok: true };
  }

  return { atender };
}

// O horario ligado ao celular da conversa, a partir do que a consulta do robo
// devolve (whatsapp-cin-robo.js, consultar). Vai ao painel so o que a tela
// mostra. "nenhum": a consulta rodou e nao ha horario com este celular.
// null: nao deu para saber (a tela nao afirma nada).
function agendaDaConversa(consulta) {
  if (!consulta || typeof consulta !== "object") return null;
  if (consulta.ok === false) return consulta.motivo === "nao_encontrado" ? { situacao: "nenhum" } : null;
  if (consulta.ok !== true || !SITUACOES_AGENDA.has(consulta.situacao)) return null;
  return {
    situacao: consulta.situacao,
    quando: curto(consulta.quando, 80),
    primeiroNome: curto(consulta.primeiroNome, 40),
    quantos: inteiro(consulta.quantos, 0, 9, 0)
  };
}

// Teto de pedidos por pessoa na memoria da instancia. Serve para a leitura:
// segura uma aba esquecida ou um laco sem gastar escrita no Firestore a cada
// atualizacao da tela. O teto de quem envia mensagem fica no Firestore.
function criarTetoEmMemoria({ limite, janelaMs, agora = () => Date.now(), maximoDeChaves = 500 }) {
  const marcas = new Map();
  return function passa(chave) {
    const instanteAtual = agora();
    const recentes = (marcas.get(chave) || []).filter((marca) => instanteAtual - marca < janelaMs);
    const dentro = recentes.length < limite;
    if (dentro) recentes.push(instanteAtual);
    marcas.delete(chave);
    marcas.set(chave, recentes);
    if (marcas.size > maximoDeChaves) marcas.delete(marcas.keys().next().value);
    return dentro;
  };
}

// Como a conversa aparece no registro do painel: so o final do numero.
function conversaNoRegistro(chatId) {
  const digitos = String(chatId || "").split("@")[0].replace(/\D/g, "");
  return digitos ? `WhatsApp final ${digitos.slice(-4)}` : "WhatsApp";
}

module.exports = {
  TEXTO_MAXIMO,
  lerPedido,
  limparConversas,
  limparMensagens,
  criarServicoConversas,
  agendaDaConversa,
  criarTetoEmMemoria,
  conversaNoRegistro
};
