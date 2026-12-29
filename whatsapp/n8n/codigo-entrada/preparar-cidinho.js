// Why Code: decide se esta execucao responde (e a ultima mensagem da rajada?), para a
// conversa com outro robo (conta de empresa, texto repetido, teto do dia) e escolhe o
// caminho: silencio, resposta fixa (menu, opcoes, midia), agendamento (ver e cancelar o
// horario marcado com o celular de quem escreve) ou IA, com a conversa e o contexto
// (ultimo aviso do WhatsApp e mensagem citada). Nao ha repasse: quem pede atendente conta
// o problema e o robo resolve.
// Constantes (montar-entrada.mjs): TETO, TEXTO_TETO, MENU_APRESENTACAO, MENU_OPCOES,
// OPCAO_1_PERGUNTA, OPCOES_FIXAS, TEXTO_PESSOA, CONTEXTO_PESSOA, TEXTO_MIDIA, TEXTO_AUDIO,
// BOTAO, CUMPRIMENTO. Funcoes: empresa.js
const minha = $('Fala da pessoa').first().json.msgid;
const agora = Date.now();
// A tabela pode devolver a data como ISO ou sem fuso (UTC, com espaco no lugar do T).
const ms = (q) => {
  if (q && typeof q.getTime === 'function') return q.getTime();
  const t = String(q || '');
  return new Date(/[zZ]$|[+-]\d\d:?\d\d$/.test(t) ? t : t.replace(' ', 'T') + 'Z').getTime();
};
const limite = agora - 24 * 3600 * 1000;
const falas = $('Conversa recente').all().map((i) => i.json)
  .filter((r) => r && r.telefone && (r.papel === 'user' || r.papel === 'assistant') && ms(r.quando) >= limite)
  .sort((a, b) => (ms(a.quando) - ms(b.quando)) || ((a.id || 0) - (b.id || 0)));
const daPessoa = falas.filter((r) => r.papel === 'user');
const ultima = daPessoa[daPessoa.length - 1];
// Chegou outra mensagem depois desta: quem responde e a execucao da mais nova.
if (!ultima || ultima.msgid !== minha) return [{ json: { minhaVez: false } }];

const respostas = falas.filter((r) => r.papel === 'assistant');
let fim = -1;
falas.forEach((f, i) => { if (f.papel === 'assistant') fim = i; });
const jaRespondidas = falas.slice(0, fim + 1);
const anteriores = jaRespondidas.slice(-12);
const rajada = falas.slice(fim + 1);
const primeira = respostas.length === 0;
const ultimaResposta = respostas[respostas.length - 1] || null;
const simples = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const emPalavras = (t) => simples(t).split(/[^a-z0-9]+/).filter(Boolean);
const textos = rajada.map((f) => String(f.texto || '').trim());
const juntas = textos.join(' ');
const normal = simples(juntas);
const palavras = emPalavras(juntas);
const frase = palavras.join(' ');

const eventos = [];
const saida = (caminho, extra) => [{ json: { minhaVez: true, caminho, eventos, ...extra } }];
const calar = (...motivos) => { eventos.push(...motivos); return saida('silencio', {}); };
const fixa = (resposta, evento, extra) => { if (evento) eventos.push(evento); return saida('fixa', { resposta, ...extra }); };
// A function acha o horario pelo celular de quem escreve. O cancelamento leva o dia e a
// hora (e o nome) que a pessoa viu na conversa: so esse horario e cancelado.
const agendamento = (acao, alvo) => {
  eventos.push(acao === 'cancelar' ? 'pedido_cancelar' : 'pedido_consulta');
  return saida('agendamento', { acao, quando: (alvo && alvo.quando) || '', nome: (alvo && alvo.nome) || '' });
};

// O que o WhatsApp guarda desta conversa: quem escreve e os avisos que este numero mandou.
const doWhats = $('Últimas do WhatsApp').isExecuted
  ? $('Últimas do WhatsApp').all().map((i) => i.json).filter((m) => m && m.timestamp)
  : [];

// 1) Trava contra outro robo do outro lado da conversa.
// 1a) Conta de empresa que o webhook nao marcou: nada sai.
if (doWhats.some((m) => m.fromMe !== true && deEmpresa(m))) {
  return linhaEmRisco(juntas) ? calar('empresa', 'linha_em_risco') : calar('empresa');
}
// 1b) O mesmo texto, ja respondido 3 vezes na ultima hora: do outro lado ha um robo.
const vezes = (t) => jaRespondidas.filter((f) => f.papel === 'user' && agora - ms(f.quando) < 3600 * 1000
  && String(f.texto || '').trim() === t).length;
if (textos.length && textos.every((t) => t && vezes(t) >= 3)) return calar('silencio_repetido');
// 1c) Teto do dia: avisa uma vez e a conversa entra em pausa por 24 h (tabela da pausa).
if (respostas.length >= TETO) return fixa(TEXTO_TETO, 'teto', { pausar: true });

const AVISO = /(RG (está |foi )?agendado|Agendamento do RG confirmado|Agendamento confirmado|seu RG é hoje|Hoje é o seu RG|atendimento do RG é hoje|foi \*cancelado\*|\*cancelou\*|RG chegou|RG está pronto|identidade chegou|Como foi o seu atendimento)/i;
// A confirmacao: quem a recebeu ha pouco tem horario marcado com este celular.
const CONFIRMACAO = /(RG (está |foi )?agendado|Agendamento do RG confirmado|Agendamento confirmado)/i;
// Resposta do robo que fala do agendamento ("o RG esta marcado...") nao e aviso.
const doRobo = new Set(respostas.map((r) => String(r.texto || '').trim()));
const avisos = doWhats
  .filter((m) => m.fromMe === true && m.source !== 'app' && AVISO.test(String(m.body || ''))
    && !doRobo.has(String(m.body || '').trim())
    && agora / 1000 - Number(m.timestamp) < 8 * 86400)
  .sort((a, b) => b.timestamp - a.timestamp);
// Ate 28/12/2026 a consulta era pelo codigo CIN- da confirmacao. O codigo saiu; quem ainda
// manda um quer ver o horario, e a consulta e pelo celular. CIN- e mais 8 letras ou
// numeros. Sem o hifen, so com numero no meio: "cin primeira via" e "cin gratuita" tambem
// tem 8 letras depois do "cin".
const RE_COD = /\bcin(\s*[-\u2013\u2014]\s*|\s*)([a-z0-9]{8})\b/i;
const temCodigo = (t) => {
  const m = RE_COD.exec(String(t || ''));
  return Boolean(m && (/\S/.test(m[1]) || /\d/.test(m[2])));
};
const citado = String($('Tipo da mensagem').first().json.citado || '');

// Abertura das vagas (segunda, 8h-10h59): foto ou queixa de erro pode ser falha do site.
// So vira evento; o vigia (montar-vigia.mjs) avisa se varias pessoas relatarem na mesma manha.
const sp = new Date(new Date(agora).toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
const abertura = sp.getDay() === 1 && sp.getHours() >= 8 && sp.getHours() < 11;
const temFoto = /\[foto\]/i.test(juntas);
const problemaSite = /\b(nao|n)\s+(consigo|consegui|to conseguindo|estou conseguindo|da pra|deu pra)\s+(finalizar|concluir|terminar|confirmar|entrar)|\berro\b|\btravou\b|\btravando\b|nao carrega|site (caiu|fora do ar)/.test(normal);
if (abertura && (temFoto || problemaSite)) eventos.push('problema_site');

// 2) So emoji ou pontuacao: nao responde.
if (textos.length && textos.every((t) => t && !/[\p{L}\p{N}]/u.test(t))) return calar('silencio');

// 3) Confirmacao do cancelamento: a ultima resposta mostrou o horario (ou a lista deles)
//    e pediu CANCELAR ha menos de 30 min. Vale a frase feita so destas palavras, com pelo
//    menos uma que confirma. Com a lista na tela, o numero (ou o nome) diz qual.
const CONFIRMA = new Set(['sim', 's', 'pode', 'cancela', 'cancelar', 'cancele', 'cancelo', 'cancelado', 'confirmo', 'confirmar', 'isso']);
const ACOMPANHA = new Set(['quero', 'queria', 'por', 'favor', 'pfv', 'pf', 'ser', 'e', 'eu', 'o', 'a', 'do', 'da', 'de', 'meu', 'minha', 'agendamento', 'horario', 'vaga', 'numero', 'mesmo', 'ja', 'agora', 'ok', 'ta', 'bom', 'obrigado', 'obrigada']);
const ORDEM = { primeiro: 1, segundo: 2, terceiro: 3 };
const numeroDe = (w) => (/^[1-9]$/.test(w) ? Number(w) : ORDEM[w] || 0);
const pendente = ultimaResposta && agora - ms(ultimaResposta.quando) < 30 * 60 * 1000
  && /responda \*CANCELAR/i.test(String(ultimaResposta.texto || '')) ? String(ultimaResposta.texto) : '';
// Os horarios que a resposta mostrou (resposta-do-agendamento.js): a lista numerada, ou um so.
const mostrados = [];
if (pendente) {
  for (const m of pendente.matchAll(/^\*(\d)\.\* (?:([^:*\n]+): )?\*([^*\n]+)\*[ \t]*$/gm)) {
    mostrados.push({ n: Number(m[1]), nome: String(m[2] || '').trim(), quando: m[3].trim() });
  }
  if (!mostrados.length) {
    const comNome = /O RG de \*([^*\n]+)\* está marcado para \*([^*\n]+)\*/.exec(pendente)
      || /o horário de \*([^*\n]+)\*, \*([^*\n]+)\*, responda \*CANCELAR\*/.exec(pendente);
    const semNome = comNome ? null : (/Seu RG está marcado para \*([^*\n]+)\*/.exec(pendente)
      || /o horário de \*([^*\n]+)\*, responda \*CANCELAR\*/.exec(pendente));
    if (comNome) mostrados.push({ n: 1, nome: comNome[1].trim(), quando: comNome[2].trim() });
    else if (semNome) mostrados.push({ n: 1, nome: '', quando: semNome[1].trim() });
  }
}
if (mostrados.length) {
  const nomes = new Map(mostrados.filter((h) => h.nome).map((h) => [simples(h.nome), h]));
  const soConfirma = palavras.every((w) => CONFIRMA.has(w) || ACOMPANHA.has(w) || numeroDe(w) || nomes.has(w));
  const confirmou = palavras.some((w) => CONFIRMA.has(w));
  const numeros = [...new Set(palavras.map(numeroDe).filter(Boolean))];
  const citados = [...new Set(palavras.filter((w) => nomes.has(w)))];
  // Dois com o mesmo primeiro nome: o nome nao diz qual.
  const doNome = citados.length === 1 && mostrados.filter((h) => simples(h.nome) === citados[0]).length === 1 ? nomes.get(citados[0]) : null;
  if (soConfirma && numeros.length <= 1 && citados.length <= 1) {
    const doNumero = numeros.length ? mostrados.find((h) => h.n === numeros[0]) || null : null;
    const disse = numeros.length > 0 || citados.length > 0;
    // Qual horario: o unico mostrado, ou o que o numero e o nome apontam, sem discordar.
    let alvo = null;
    if (!disse) alvo = mostrados.length === 1 ? mostrados[0] : null;
    else if ((numeros.length && !doNumero) || (citados.length && !doNome)) alvo = null;
    else if (doNumero && doNome && doNumero !== doNome) alvo = null;
    else alvo = doNumero || doNome;
    if (alvo && confirmou) return agendamento('cancelar', alvo);
    // So o numero ou o nome, com a lista na tela: pergunta antes de cancelar.
    if (alvo && disse && mostrados.length > 1) {
      return fixa('Para cancelar o horário de ' + (alvo.nome ? '*' + alvo.nome + '*, ' : '') + '*' + alvo.quando + '*, responda *CANCELAR*.', 'pedido_cancelar_qual');
    }
    // "Cancelar" sem dizer qual, com a lista na tela: a lista de novo.
    if (confirmou && !disse && mostrados.length > 1) return agendamento('consultar');
  }
}

// 4) Mandou o codigo antigo (CIN-): quer ver o horario.
if (temCodigo(juntas)) return agendamento('consultar');

// 5) Quer cancelar ou ver o horario: a consulta e pelo celular de quem escreve (a resposta
//    mostra o horario e pede CANCELAR para cancelar). Pedido direto consulta sempre. Frase
//    que so cita "meu horario" ou "meu RG" consulta se este numero mandou a confirmacao ha
//    pouco (ou se a pessoa responde a ela). Sem isso vai para a IA: "perdi meu RG" e
//    "quando chega meu RG" nao sao consulta.
const querCancelar = /\b(cancel\w*|desmarc\w*|desagend\w*)\b/.test(normal)
  || /\b(nao|n|nn|num) (vou|posso|consigo|poderei|vou poder|vou conseguir|tenho como|da pra|da para) (mais )?(ir|comparecer)\b/.test(frase);
const citaOHorario = /\b(meu|minha) (agendamento|horario|hora|rg|vaga)\b|\bque (dia|hora|horas) (e|fica|ficou) (o )?meu\b|\bconsult\w*\b|\b(estou|to|fui|ta|esta) agendad/.test(normal);
const NUCLEO = '((o |a )?(meu|minha) (agendamento|horario|hora)( marcad[oa]| agendad[oa])?|consultar( (o |a )?(meu |minha )?(agendamento|horario))?)';
const PEDE_HORARIO = new RegExp('^((eu )?(quero|queria|gostaria de|preciso|posso) )?((ver|saber|conferir) )?((qual|qual e|que dia e|que horas e|quando e) )?' + NUCLEO + '( por favor| pfv| pf)?$|^(eu )?(estou|to|fui) agendad[oa]$');
const opcaoTres = /^\s*3\s*(️)?\s*(⃣)?\s*[.)]?\s*$/.test(juntas);
const confirmacaoRecente = avisos.some((a) => CONFIRMACAO.test(String(a.body || ''))) || CONFIRMACAO.test(citado);
if (querCancelar || opcaoTres || PEDE_HORARIO.test(frase) || (citaOHorario && confirmacaoRecente)) return agendamento('consultar');

// 6) So midia, ou audio que nao deu para entender.
const MARCA = /^\[(foto|vídeo|video|documento|mídia|midia|áudio não entendido|audio nao entendido)\]$/i;
if (textos.length && textos.every((t) => MARCA.test(t))) {
  return fixa(textos.some((t) => /udio/i.test(t)) ? TEXTO_AUDIO : TEXTO_MIDIA, 'midia');
}

// 7) Menu: so cumprimento (ou MENU) ou o texto pronto do botao do site; um numero de 1 a 6
//    escolhe. A 3 (ver ou cancelar) ja saiu pelo passo 5.
const CUMPRIMENTOS = new Set(CUMPRIMENTO);
const soCumprimento = (lista) => {
  const f = ' ' + lista.join(' ') + ' ';
  const resto = f.includes(' ' + BOTAO + ' ') ? f.split(' ' + BOTAO + ' ').join(' ').split(' ').filter(Boolean) : lista;
  return resto.every((w) => CUMPRIMENTOS.has(w));
};
const soNumero = /^\s*([1-6])\s*(️)?\s*(⃣)?\s*[.)]?\s*$/.exec(juntas);
const opcao = soNumero ? Number(soNumero[1]) : 0;
const doBotao = (' ' + frase + ' ').includes(' ' + BOTAO + ' ');
if (!opcao && !juntas.includes('?') && palavras.length > 0 && (doBotao || juntas.length <= 40) && soCumprimento(palavras)) {
  return fixa(primeira ? MENU_APRESENTACAO : MENU_OPCOES, 'menu');
}
if (opcao >= 2 && OPCOES_FIXAS[opcao]) return fixa(OPCOES_FIXAS[opcao], 'opcao_' + opcao);

// 8) Pediu uma pessoa: sem nada contado ainda, convida a contar o problema; com o problema
//    na conversa (ou pedindo de novo), a IA resolve com o que ja foi dito.
const PEDE_PESSOA = /^((eu )?(quero|queria|preciso|gostaria de|posso|tem como|da pra) )?(falar |conversar |ser atendid[oa] )?(com |por )?(um |uma |o |a |algum |alguma )?(atendente|atendimento|atendimento humano|atendente humano|humano|pessoa|pessoa de verdade|pessoa real|alguem|alguem de verdade|funcionari[oa])( por favor| pfv| pf)?$/;
const pedePessoa = PEDE_PESSOA.test(frase);
if (pedePessoa) {
  eventos.push('pediu_pessoa');
  const contou = daPessoa.some((f) => {
    const p = emPalavras(f.texto);
    return !rajada.includes(f) && p.length > 1 && !soCumprimento(p) && !PEDE_PESSOA.test(p.join(' '));
  });
  if (!contou && !respostas.some((f) => String(f.texto || '') === TEXTO_PESSOA)) return fixa(TEXTO_PESSOA);
}

// 9) IA, com o contexto do WhatsApp (sem nome nem o codigo dos avisos antigos).
const mensagens = [];
for (const f of [...anteriores, ...rajada]) {
  const ult = mensagens[mensagens.length - 1];
  if (ult && ult.role === f.papel) ult.content += '\n' + f.texto;
  else mensagens.push({ role: f.papel, content: String(f.texto || '') });
}
while (mensagens.length && mensagens[0].role !== 'user') mensagens.shift();
if (opcao === 1 && mensagens.length) mensagens[mensagens.length - 1].content = OPCAO_1_PERGUNTA;
const limpar = (t) => String(t || '').replace(/\*/g, '').replace(/\bcin[\s\u2013\u2014-]*[a-z0-9]{8}\b/gi, (x) => (temCodigo(x) ? 'CIN-…' : x))
  .replace(/^([^\p{L}]*)\p{Lu}\p{Ll}+, /u, '$1').replace(/\s+/g, ' ').trim();
const hora = (ts) => new Date(Number(ts) * 1000).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const contexto = [];
if (pedePessoa) contexto.push(CONTEXTO_PESSOA);
if (avisos[0]) contexto.push('Último aviso que este número mandou à pessoa (' + hora(avisos[0].timestamp) + '): «' + limpar(String(avisos[0].body || '').split('\n')[0]).slice(0, 160) + '».');
if (citado) contexto.push('A pessoa está respondendo a esta mensagem: «' + limpar(citado).slice(0, 200) + '».');
eventos.push(opcao === 1 ? 'opcao_1' : 'ia');
return saida('ia', { mensagens, primeira, contexto: contexto.join('\n') });
