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
  writing: 'writing', close: 'Close', closePanel: 'Close panel', closeEsc: 'Close (Esc)', toEnd: 'Go to the end', back: 'Back to the question above', allSides: 'All side questions',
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
  attachFolder: 'Attach a folder', folderHint: 'The AI can read, create and edit files in the folder you attach. It cannot run commands unless you turn on the terminal.',
  folderIs: 'Attached folder: {path}', folderPath: 'Folder path', recentFolders: 'Recent', browse: 'Choose a folder', detach: 'Detach',
  attachThis: 'Attach "{name}"', tooBroad: 'Open a subfolder to attach it',
  created: 'Created:', changed: 'Changed:', filesRead: { one: 'Read {n} file', other: 'Read {n} files' },
  noImage: 'Image not found: {path}',
  terminal: 'Terminal', terminalAsks: 'Terminal: asks', terminalOff: 'Off', terminalAsk: 'Ask before every command', terminalAuto: 'Run without asking',
  terminalOffHint: 'You run the commands yourself.', terminalAskHint: 'You see each command and allow or decline it.',
  terminalAutoHint: 'Commands have all of your own permissions, also outside the folder. Mistakes may not be undoable.',
  approve: 'Run this command?', allow: 'Run', decline: 'Decline', approveElsewhere: 'A command is waiting for your permission in "{title}"',
  exitCode: 'exit code {n}', command_running: 'running', command_declined: 'declined', command_stopped: 'stopped', command_timeout: 'took too long, stopped',
  err_bad_request: 'That cannot be done now.',
  web: 'Search the web', webHint: 'Lets the AI search the web in this chat when it needs to. Searches are sent to Anthropic or OpenAI and use more of your limits.',
  searched: { one: 'Searched the web {n} time', other: 'Searched the web {n} times' },
  folderChats: { one: '{n} older chat from this folder', other: '{n} older chats from this folder' }, folderChatsShow: 'Show',
  importOpen: 'Import from Claude Code or Codex', importTitle: 'Import a chat', importSearch: 'Search by title or folder',
  importHint: 'Copies the questions and final answers from a chat on this computer. The original is not changed, and nothing is sent until you ask something.',
  importLoading: 'Looking for chats', importNone: 'No Claude Code or Codex chats on this computer.', importDone: 'already here',
  err_empty_import: 'That chat has no messages to import.',
  err_bad_folder: 'That folder cannot be opened.', err_broad_folder: 'That is too much to share. Pick a folder inside your home folder.',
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
  writing: 'yazıyor', close: 'Kapat', closePanel: 'Paneli kapat', closeEsc: 'Kapat (Esc)', toEnd: 'En alta in', back: 'Üst soruya dön', allSides: 'Tüm yan sorular',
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
  attachFolder: 'Klasör bağla', folderHint: 'Yapay zekâ bağladığın klasördeki dosyaları okuyabilir, düzenleyebilir ve yeni dosya oluşturabilir. Terminali açmadıkça komut çalıştıramaz.',
  folderIs: 'Bağlı klasör: {path}', folderPath: 'Klasör yolu', recentFolders: 'Son kullanılanlar', browse: 'Klasör seç', detach: 'Ayır',
  attachThis: '"{name}" klasörünü bağla', tooBroad: 'Bağlamak için bir alt klasör aç',
  created: 'Oluşturuldu:', changed: 'Değiştirildi:', filesRead: { other: '{n} dosya okundu' },
  noImage: 'Görsel bulunamadı: {path}',
  terminal: 'Terminal', terminalAsks: 'Terminal: sorar', terminalOff: 'Kapalı', terminalAsk: 'Her komutta sor', terminalAuto: 'Sormadan çalıştır',
  terminalOffHint: 'Komutları sen çalıştırırsın.', terminalAskHint: 'Her komutu görür, izin verir veya reddedersin.',
  terminalAutoHint: 'Komutlar senin tüm yetkilerinle çalışır, klasörün dışında da. Hatalar geri alınamayabilir.',
  approve: 'Bu komut çalışsın mı?', allow: 'Çalıştır', decline: 'Reddet', approveElsewhere: '"{title}" sohbetinde bir komut iznini bekliyor',
  exitCode: 'çıkış kodu {n}', command_running: 'çalışıyor', command_declined: 'reddedildi', command_stopped: 'durduruldu', command_timeout: 'çok uzun sürdü, durduruldu',
  err_bad_request: 'Bu şu an yapılamıyor.',
  web: 'Web\'de ara', webHint: 'Yapay zekâ bu sohbette gerektiğinde web\'de arama yapabilir. Aramalar Anthropic veya OpenAI üzerinden yapılır ve limitinden daha çok yer.',
  searched: { other: 'Web\'de {n} arama yapıldı' },
  folderChats: { other: 'Bu klasörde {n} eski sohbet var' }, folderChatsShow: 'Göster',
  importOpen: 'Claude Code veya Codex\'ten taşı', importTitle: 'Sohbet taşı', importSearch: 'Başlık veya klasörde ara',
  importHint: 'Bu bilgisayardaki bir sohbetin sorularını ve son cevaplarını kopyalar. Asıl sohbet değişmez, sen bir şey sorana kadar hiçbir şey gönderilmez.',
  importLoading: 'Sohbetler aranıyor', importNone: 'Bu bilgisayarda Claude Code veya Codex sohbeti yok.', importDone: 'zaten burada',
  err_empty_import: 'Bu sohbette taşınacak mesaj yok.',
  err_bad_folder: 'Bu klasör açılamıyor.', err_broad_folder: 'Bu çok geniş bir alan. Ev klasörünün içinden bir klasör seç.',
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
