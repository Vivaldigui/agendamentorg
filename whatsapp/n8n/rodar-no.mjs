// Roda, sem n8n, o codigo e as expressoes dos nos de um fluxo gerado, com $ e $input
// falsos. Usado por testar-entrada.mjs e testar-vigia.mjs.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = dirname(fileURLToPath(import.meta.url));

// Relogio fixo para os testes que dependem da hora (abertura de segunda, 8h).
const DateReal = Date;
export function relogio(iso) {
  const fixo = new DateReal(iso).getTime();
  globalThis.Date = class extends DateReal {
    constructor(...a) { super(...(a.length ? a : [fixo])); }
    static now() { return fixo; }
  };
}
export function relogioReal() { globalThis.Date = DateReal; }

const cifrao = (nos) => (n) => {
  const itens = nos[n];
  return {
    isExecuted: Array.isArray(itens),
    first: () => ({ json: (itens || [])[0] }),
    all: () => (itens || []).map((json) => ({ json })),
    item: { json: (itens || [])[0] },
  };
};

export function abrirFluxo(arquivo) {
  const fluxo = JSON.parse(readFileSync(join(aqui, arquivo), 'utf8'));
  const no = (nome) => {
    const n = fluxo.nodes.find((x) => x.name === nome);
    if (!n) throw new Error('nó não existe: ' + nome);
    return n;
  };
  const codigoDe = (nome) => no(nome).parameters.jsCode;
  async function rodar(nome, { nos = {}, input = [], estatico = {} } = {}) {
    const $input = { first: () => ({ json: input[0] }), all: () => input.map((json) => ({ json })) };
    const fn = new Function('$', '$input', '$getWorkflowStaticData', `return (async () => {\n${codigoDe(nome)}\n})();`);
    const r = await fn(cifrao(nos), $input, () => estatico);
    return (r || []).map((i) => i.json);
  }
  // Valor da primeira condicao de um IF, com o $json e os outros nos dados.
  function condicao(nome, { nos = {}, json = {} } = {}) {
    const expr = no(nome).parameters.conditions.conditions[0].leftValue.replace(/^=\{\{\s*/, '').replace(/\s*\}\}$/, '');
    return new Function('$', '$json', `return (${expr});`)(cifrao(nos), json);
  }
  const destinos = (nome, saida = 0) => ((fluxo.connections[nome] || { main: [] }).main[saida] || []).map((c) => c.node);
  return { fluxo, no, codigoDe, rodar, condicao, destinos };
}

let ok = 0;
let falhas = 0;
export async function caso(nome, f) {
  try { await f(); ok++; console.log('ok    ' + nome); } catch (e) { falhas++; console.log('FALHA ' + nome + '\n      ' + String(e.message).split('\n').slice(0, 6).join('\n      ')); } finally { relogioReal(); }
}
export function fim() {
  console.log(`\n${ok} ok, ${falhas} falha(s)`);
  process.exit(falhas ? 1 : 0);
}
