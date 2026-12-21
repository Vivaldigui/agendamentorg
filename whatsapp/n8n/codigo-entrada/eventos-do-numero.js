// Why Code: uma linha por evento que nao e de uma conversa: mudanca de estado da sessao do
// WhatsApp (sessao_*) e mensagem de conta de empresa (empresa, linha_em_risco). Nada e
// enviado daqui: o vigia (montar-vigia.mjs) le esta tabela e avisa so o que for grave.
const dia = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const tipos = $('Ler mensagem').first().json.tipos || [];
return tipos.map((tipo) => ({ json: { dia, tipo, pessoa: '' } }));
