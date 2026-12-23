"use strict";

// O Sair do painel parou em novembro de 2026: antes de encerrar a sessao ele
// chamava uma funcao apagada, e a conta continuava aberta no computador da
// recepcao. Aqui a funcao real roda com uma sessao de mentira.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const painel = fs.readFileSync(path.resolve(__dirname, "..", "public", "recepcao.js"), "utf8");

function montarSair({ falha = null } = {}) {
  const codigo = /async function fazerLogout\(\) \{[\s\S]*?\n\}/.exec(painel);
  assert.ok(codigo, "fazerLogout nao encontrada.");
  const passos = [];
  const anota = (nome) => () => { passos.push(nome); };
  const sair = new Function(
    "auth", "window", "clearTimeout", "clearInterval", "timerAviso", "timerLogout", "timerAtualizacaoAutomatica",
    "removerAvisoSessao", "avisoPainel", "console",
    `${codigo[0]}; return fazerLogout;`
  )(
    { signOut: async () => { passos.push("signOut"); if (falha) throw falha; passos.push("saiu"); } },
    { location: { reload: anota("reload") } },
    () => {}, () => {}, 1, 2, 3,
    anota("tira o aviso da sessao"),
    (mensagem) => { passos.push(`aviso: ${mensagem}`); },
    { warn() {} }
  );
  return { sair, passos };
}

test("Sair encerra a sessao e so depois recarrega, para limpar os dados da pagina", async () => {
  const { sair, passos } = montarSair();
  await sair();
  assert.deepEqual(passos, ["tira o aviso da sessao", "signOut", "saiu", "reload"]);
});

test("se nao der para sair, a recepcao fica sabendo e a pagina nao recarrega", async () => {
  const { sair, passos } = montarSair({ falha: new Error("sem rede") });
  await sair();
  assert.deepEqual(passos.slice(1), ["signOut", "aviso: Não foi possível sair agora. Tente de novo."]);
});

test("o botao Sair, a troca de conta e as 8 horas sem uso passam pela mesma funcao", () => {
  const html = fs.readFileSync(path.resolve(__dirname, "..", "public", "recepcao.html"), "utf8");
  assert.equal(html.split('data-acao="fazerLogout"').length - 1, 2);
  assert.match(painel, /setTimeout\(fazerLogout, INATIVIDADE_LOGOUT_MS\)/);
});
