// Comum a "Montar conversas" e "Montar mensagens" (montar-conversas.mjs junta este trecho aos dois).
// Formato conferido no WAHA da CIN (GOWS) em 29/12/2026: timestamp em segundos, o texto em
// body, source "api" no que saiu pelo sistema e "app" no resto, e o tipo de midia so em
// _data.Message (com downloadMedia=false o campo media vem vazio).
const TIPOS_DE_MIDIA = [
  ['imageMessage', 'foto'], ['videoMessage', 'vídeo'], ['ptvMessage', 'vídeo'],
  ['audioMessage', 'áudio'], ['documentMessage', 'documento'], ['documentWithCaptionMessage', 'documento'],
  ['stickerMessage', 'figurinha'], ['lottieStickerMessage', 'figurinha'],
  ['locationMessage', 'localização'], ['liveLocationMessage', 'localização'],
  ['contactMessage', 'contato'], ['contactsArrayMessage', 'contato'],
  ['pollCreationMessage', 'enquete'], ['pollCreationMessageV2', 'enquete'], ['pollCreationMessageV3', 'enquete'],
];
const tipoDaMensagem = (m) => {
  const bruto = ((m && m._data) || {}).Message || {};
  for (const [chave, nome] of TIPOS_DE_MIDIA) if (bruto[chave]) return nome;
  const mime = String(((m && m.media) || {}).mimetype || '').toLowerCase();
  if (mime === 'image/webp') return 'figurinha';
  if (mime.startsWith('image/')) return 'foto';
  if (mime.startsWith('video/')) return 'vídeo';
  if (mime.startsWith('audio/')) return 'áudio';
  if (mime) return 'documento';
  if (m && m.hasMedia === true) return 'mídia';
  return 'texto';
};
// Quem escreveu: a pessoa, o celular do proprio numero, ou o sistema (robo, avisos e painel).
const origemDaMensagem = (m) => (m && m.fromMe === true ? (m.source === 'app' ? 'celular' : 'sistema') : 'pessoa');
// Mesma regra de telefone.js (fluxo de entrada): 55 + DDD + nono digito, ou vazio.
const telefoneDoChat = (id) => {
  let d = String(id || '').split('@')[0].replace(/\D/g, '');
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
  if (d.length === 10 && /^[6-9]/.test(d.slice(2))) d = d.slice(0, 2) + '9' + d.slice(2);
  return /^[1-9]{2}9\d{8}$/.test(d) ? '55' + d : '';
};
const milissegundos = (t) => {
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n < 100000000000 ? Math.round(n * 1000) : Math.round(n);
};
// Uma linha so, para a lista: sem quebras e sem os asteriscos e sublinhados do WhatsApp.
const emUmaLinha = (texto, limite) => String(texto || '').replace(/\s+/g, ' ').replace(/[*_~`]/g, '').trim().slice(0, limite);
