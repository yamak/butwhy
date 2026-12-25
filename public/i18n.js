const en = {
  newChat: 'New chat', search: 'Search chats', chats: 'Chats', hideSidebar: 'Hide chat list', showSidebar: 'Show chat list',
  theme: 'Light or dark theme', language: 'Türkçeye geç', title: 'Chat title', panelWidth: 'Side panel width',
  helloTitle: 'What are you learning today?',
  helloText: 'While reading an answer, {mark} and ask right there. Side questions stay in the margin and the main chat stays intact.',
  helloMark: 'select what puzzles you',
  ask: 'Ask anything', continueMain: 'Continue the main chat', continueSide: 'Continue this side question',
  send: 'Send', stop: 'Stop the answer', model: 'Model: {name}', claudeDefault: 'Claude (default)',
  thinking: '{name} is thinking', failed: 'No answer: {error}', stopped: 'This answer was cut short.',
  copy: 'Copy', copied: 'Copied', copyAnswer: 'Copy answer', retry: 'Try again',
  side: 'Side question', sides: 'Side questions', sideNested: 'Inside a side question',
  sideCount: { one: '{n} side question', other: '{n} side questions' }, moreCount: { one: '+{n} question', other: '+{n} questions' },
  writing: 'writing', close: 'Close', closePanel: 'Close panel', closeEsc: 'Close (Esc)', back: 'Back to the question above', allSides: 'All side questions',
  delete: 'Delete', deleteSide: 'Delete side question', deleteChat: 'Delete chat: {title}', showAnchor: 'Show this in the text',
  askHere: 'Ask about this part', askLabel: 'Ask about the selected part', quick1: 'Explain it simply', quick2: 'Give an example', quick3: 'But why?',
  today: 'Today', yesterday: 'Yesterday', thisWeek: 'This week', older: 'Older',
  noMatch: 'No matching chats.', noChats: 'Your chats will collect here.',
  widget: 'Interactive example', widgetWait: 'Building an interactive example', restart: 'Restart',
  connected: 'Connected', checking: 'Checking',
  missing: 'The {cmd} command was not found', signedOut: 'Run "{cmd}" in a terminal',
  offline: 'Cannot reach ButWhy. Make sure it is still running in your terminal.',
  err_not_found: 'That no longer exists.', err_busy: 'The previous answer is still being written.', err_bad_selection: 'That selection cannot be used.',
  err_has_side_questions: 'This answer has side questions, so it cannot be replaced.', err_empty: 'Write something first.', err_too_long: 'That is too long.',
  err_bad_model: 'That model cannot be used.',
};
const tr_ = {
  newChat: 'Yeni sohbet', search: 'Sohbetlerde ara', chats: 'Sohbetler', hideSidebar: 'Sohbet listesini gizle', showSidebar: 'Sohbet listesini göster',
  theme: 'Açık veya koyu tema', language: 'Switch to English', title: 'Sohbet başlığı', panelWidth: 'Yan panel genişliği',
  helloTitle: 'Bugün ne öğreniyorsun?',
  helloText: 'Cevabı okurken {mark} ve orada sor. Yan sorular kenarda kalır, ana sohbet bölünmez.',
  helloMark: 'takıldığın yeri seç',
  ask: 'Bir şey sor', continueMain: 'Ana sohbete devam et', continueSide: 'Bu konuda devam et',
  send: 'Gönder', stop: 'Cevabı durdur', model: 'Model: {name}', claudeDefault: 'Claude (varsayılan)',
  thinking: '{name} düşünüyor', failed: 'Cevap alınamadı: {error}', stopped: 'Cevap yarım kaldı.',
  copy: 'Kopyala', copied: 'Kopyalandı', copyAnswer: 'Cevabı kopyala', retry: 'Yeniden oluştur',
  side: 'Yan soru', sides: 'Yan sorular', sideNested: 'Yan sorunun içinden',
  sideCount: { other: '{n} yan soru' }, moreCount: { other: '+{n} soru' },
  writing: 'yazıyor', close: 'Kapat', closePanel: 'Paneli kapat', closeEsc: 'Kapat (Esc)', back: 'Üst soruya dön', allSides: 'Tüm yan sorular',
  delete: 'Sil', deleteSide: 'Yan soruyu sil', deleteChat: 'Sohbeti sil: {title}', showAnchor: 'Metindeki yerini göster',
  askHere: 'Bu kısım hakkında sor', askLabel: 'Seçilen kısım hakkında sor', quick1: 'Daha basit anlat', quick2: 'Örnek ver', quick3: 'Ama neden?',
  today: 'Bugün', yesterday: 'Dün', thisWeek: 'Bu hafta', older: 'Daha eski',
  noMatch: 'Eşleşen sohbet yok.', noChats: 'Sohbetlerin burada birikecek.',
  widget: 'Etkileşimli örnek', widgetWait: 'Etkileşimli örnek hazırlanıyor', restart: 'Baştan başlat',
  connected: 'Bağlı', checking: 'Kontrol ediliyor',
  missing: '{cmd} komutu bulunamadı', signedOut: 'Terminalde "{cmd}" çalıştır',
  offline: 'ButWhy\'a ulaşılamıyor. Terminalde hâlâ çalıştığından emin ol.',
  err_not_found: 'Bu artık yok.', err_busy: 'Önceki cevap hâlâ yazılıyor.', err_bad_selection: 'Bu seçim kullanılamıyor.',
  err_has_side_questions: 'Bu cevaba bağlı yan sorular olduğu için yenilenemez.', err_empty: 'Önce bir şey yaz.', err_too_long: 'Bu çok uzun.',
  err_bad_model: 'Bu model kullanılamıyor.',
};
export const messages = { en, tr: tr_ };

const saved = globalThis.localStorage?.lang;
export let lang = Object.hasOwn(messages, saved ?? '') ? saved : globalThis.navigator?.language?.startsWith('tr') ? 'tr' : 'en';

export function setLang(next) {
  lang = next;
  localStorage.lang = next;
}

/** Translates a key. Values go in as plain text: escape the result before using it as HTML. */
export function tr(key, values = {}) {
  let text = messages[lang][key] ?? en[key];
  if (typeof text === 'object') text = text[new Intl.PluralRules(lang).select(values.n)] ?? text.other;
  return text.replace(/\{(\w+)\}/g, (_, name) => values[name]);
}
