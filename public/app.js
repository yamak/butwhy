import { lang, messages, setLang, tr } from '/i18n.js';
import { renderMarkdown } from '/markdown.js';
import { updateWidgetTheme } from '/widgets.js';
import { applyMark, rangeToOffsets, removeMarks, textBetween } from '/anchors.js';

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const svg = (d) => `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONS = {
  sidebar: svg('<rect x="3" y="4" width="14" height="12" rx="2.5"/><path d="M8 4v12"/>'),
  plus: svg('<path d="M10 4.5v11M4.5 10h11"/>'),
  search: svg('<circle cx="9" cy="9" r="4.8"/><path d="m12.7 12.7 3.3 3.3"/>'),
  theme: svg('<circle cx="10" cy="10" r="6.5"/><path d="M10 3.5v13a6.5 6.5 0 0 0 0-13Z" fill="currentColor"/>'),
  send: svg('<path d="M10 16V4.5M5 9.2l5-4.9 5 4.9"/>'),
  stop: svg('<rect x="6" y="6" width="8" height="8" rx="1.5" fill="currentColor"/>'),
  close: svg('<path d="m5.5 5.5 9 9m0-9-9 9"/>'),
  pencil: svg('<path d="M4.5 15.5 5.3 12l7.6-7.6a1.4 1.4 0 0 1 2 0l.7.7a1.4 1.4 0 0 1 0 2L8 14.7Z"/>'),
  more: svg('<path d="M5 10h.01M10 10h.01M15 10h.01" stroke-width="2.4"/>'),
  trash: svg('<path d="M4 6h12M8 6V4.2h4V6m-6.5 0 .7 9.8h7.6l.7-9.8"/>'),
  copy: svg('<rect x="7" y="7" width="9" height="9" rx="2"/><path d="M4.5 13V6A1.5 1.5 0 0 1 6 4.5h7"/>'),
  retry: svg('<path d="M15.5 10a5.5 5.5 0 1 1-1.7-4M14.5 3v3.3h-3.3"/>'),
  down: svg('<path d="m6.5 8.5 3.5 3.5 3.5-3.5"/>'),
  check: svg('<path d="m5 10.5 3.3 3.3L15 6.7"/>'),
  folder: svg('<path d="M3 6.2A1.7 1.7 0 0 1 4.7 4.5h3l1.8 2h5.8A1.7 1.7 0 0 1 17 8.2v5.6a1.7 1.7 0 0 1-1.7 1.7H4.7A1.7 1.7 0 0 1 3 13.8Z"/>'),
  web: svg('<circle cx="10" cy="10" r="6.5"/><path d="M3.5 10h13M10 3.5c4 4 4 9 0 13M10 3.5c-4 4-4 9 0 13"/>'),
  steps: svg('<path d="M5 5.5v9"/><circle cx="5" cy="4.5" r="1.6"/><circle cx="5" cy="15.5" r="1.6" fill="currentColor"/><path d="M10 4.5h6.5M10 10h6.5M10 15.5h6.5"/>'),
  terminal: svg('<rect x="3" y="4" width="14" height="12" rx="2.5"/><path d="m6.5 8 2.3 2-2.3 2M10.5 12.5h3"/>'),
  back: svg('<path d="M11.5 5 6.5 10l5 5"/>'),
};
document.querySelectorAll('[data-icon]').forEach((el) => { el.innerHTML = ICONS[el.dataset.icon]; });

const motion = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

const store = {
  get: (k, fallback) => { try { return JSON.parse(localStorage[k]) ?? fallback; } catch { return fallback; } },
  set: (k, v) => { localStorage[k] = JSON.stringify(v); },
};

const state = {
  sessions: [], providers: null, session: null,
  open: null,          // id of the open side thread, 'list' or null
  choice: store.get('choice', { provider: 'claude', model: '' }),
  sideChoice: null,    // null: same model and thinking level as the main thread
  limits: {},          // provider -> { windows, at }
  folder: null,        // attached folder of a chat that has not started yet
  terminal: 'off',     // the same for running commands
  stepsOpen: false,    // the names of the steps lie over the text
  progress: store.get('progress', true), // the outline of the topic, in a chat that has not started yet
  web: false,          // web search in a chat that has not started yet
  folderHint: null,    // { path, count }: older chats found for a folder that was just attached
  dragging: null,      // id of the chat being dragged in the list
  pending: null,       // the selection in the ask popup
};

/** Shows the running version, linked to its release notes. */
async function showVersion() {
  const { version } = await api('GET', '/app');
  const link = $('#version');
  link.textContent = `v${version}`;
  link.href = `https://github.com/yamak/butwhy/releases/tag/v${version}`;
  link.hidden = false;
}

async function api(method, path, body) {
  const res = await fetch(`/api${path}`, {
    method, headers: { 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
  }).catch(() => { throw new Error(tr('offline')); });
  const data = await res.json();
  if (!res.ok) throw new Error(messages.en[`err_${data.code}`] ? tr(`err_${data.code}`) : data.error);
  return data;
}

let toastTimer;
function toast(text) {
  $('#toast').textContent = text;
  $('#toast').classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').classList.remove('on'), 4500);
}
const attempt = (fn) => async (...args) => { try { return await fn(...args); } catch (err) { toast(err.message); } };

// ---------- Models ----------
const PROVIDER = { claude: 'Claude', codex: 'ChatGPT' };
const sideChoice = () => state.sideChoice ?? state.choice;

function modelLabel({ provider, model }) {
  const known = state.providers?.[provider]?.models ?? [];
  return labelOf(known.find((m) => m.id === model)) ?? (model || PROVIDER[provider]);
}
const modelOf = ({ provider, model }) => state.providers?.[provider]?.models.find((m) => m.id === model);
/** Drops a thinking level the chosen model does not have. */
const withEffort = (choice) => ({ ...choice, effort: modelOf(choice)?.efforts?.includes(choice.effort) ? choice.effort : '' });
const effortName = (effort) => (effort ? ` · ${effort}` : ''); // the tools' own names, in every language
const choiceLabel = (choice) => modelLabel(choice) + effortName(choice.effort);
const labelOf = (m) => m && (m.label ?? tr('claudeDefault'));

/** Why a provider can't be used, in words. */
function problem(id) {
  const reason = state.providers?.[id]?.reason;
  if (!state.providers) return tr('checking');
  if (reason === 'missing') return tr('missing', { cmd: id });
  if (reason === 'signed_out') return tr('signedOut', { cmd: id === 'claude' ? 'claude auth login' : 'codex login' });
  return reason;
}

/** Falls back to the first available model when the saved choice is gone. */
function normalizeChoice(choice) {
  const valid = (c) => state.providers?.[c.provider]?.models.some((m) => m.id === c.model);
  if (!state.providers) return choice;
  if (valid(choice)) return withEffort(choice);
  const provider = [choice.provider, ...Object.keys(PROVIDER)].find((p) => state.providers[p]?.ready);
  return provider ? { provider, model: state.providers[provider].models[0].id } : choice;
}

function modelMenu(button, current, onPick) {
  closeMenu();
  const menu = document.createElement('div');
  menu.className = 'menu model-menu';
  const draw = () => {
    const list = Object.entries(PROVIDER).map(([id, name]) => {
      const p = state.providers?.[id];
      const items = p?.ready
        ? p.models.map((m) => {
          const on = current.provider === id && current.model === m.id;
          return `<button aria-pressed="${on}" data-provider="${id}" data-model="${esc(m.id)}">${esc(labelOf(m))}${on ? ICONS.check : ''}</button>`;
        }).join('')
        : `<p>${esc(problem(id))}</p>`;
      return `<div class="menu-head">${name}</div>${items}`;
    }).join('');
    const efforts = modelOf(current)?.efforts ?? [];
    menu.innerHTML = list + (efforts.length > 1 ? `<div class="effort"><div class="effort-head"><span>${esc(tr('effort'))}</span><output></output></div>
      <div class="slider"><span>${'<i></i>'.repeat(efforts.length)}</span><input type="range" min="0" max="${efforts.length - 1}" step="1" aria-label="${esc(tr('effort'))}"></div>
      <div class="effort-ends"><span>${esc(tr('effortFast'))}</span><button data-act="default-effort">${esc(tr('effortReset'))}</button><span>${esc(tr('effortDeep'))}</span></div>
      <p>${esc(tr('effortHint'))}</p></div>` : '');
    showEffort();
  };
  /** Moves the slider without drawing it again, which would interrupt dragging. */
  const showEffort = () => {
    const slider = $('.effort input', menu);
    if (!slider) return;
    const { efforts, defaultEffort } = modelOf(current);
    const at = Math.max(0, efforts.indexOf(current.effort || defaultEffort));
    const level = efforts[at];
    const name = current.effort ? level : efforts.includes(defaultEffort) ? tr('effortDefaultIs', { level }) : tr('effortDefault');
    slider.value = at;
    slider.setAttribute('aria-valuetext', name);
    slider.parentElement.style.setProperty('--at', at / (efforts.length - 1));
    $('.effort output', menu).textContent = name;
    $('[data-act="default-effort"]', menu).style.visibility = current.effort ? '' : 'hidden';
  };
  const setEffort = (effort) => { current = { ...current, effort }; onPick(current); showEffort(); };
  draw();
  document.body.append(menu);
  placeMenu(menu, button);
  menu.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.act) { setEffort(''); $('.effort input', menu).focus(); return; }
    onPick(withEffort({ ...current, provider: b.dataset.provider, model: b.dataset.model }));
    closeMenu();
    button.focus();
  });
  menu.addEventListener('input', (e) => setEffort(modelOf(current).efforts[e.target.value]));
  menu.addEventListener('keydown', (e) => {
    if (e.target.matches('input')) return; // the arrows move the slider
    const all = [...menu.querySelectorAll('button')];
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step) { e.preventDefault(); all.at((all.indexOf(document.activeElement) + step) % all.length)?.focus(); }
  });
  ($('[aria-pressed="true"]', menu) ?? $('button', menu))?.focus();
}

const closeMenu = () => $('.menu')?.remove();

function placeMenu(menu, button) {
  const r = button.getBoundingClientRect();
  const h = menu.offsetHeight;
  menu.style.left = `${Math.max(8, Math.min(r.left, innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${Math.max(8, r.top - h - 6 > 8 ? r.top - h - 6 : Math.min(r.bottom + 6, innerHeight - h - 8))}px`;
}

// ---------- Web search ----------
const webOn = () => !!(state.session ? state.session.web : state.web);
const setWeb = attempt(async (on) => {
  const { session } = state;
  if (session) {
    const updated = await api('PATCH', `/sessions/${session.id}`, { web: on });
    if (state.session?.id === session.id) adopt(updated);
  } else state.web = on;
  refreshComposers();
});

// ---------- Progress ----------
// In a chat without steps the button offers to work them out, also when that found none or failed before
const progressOn = () => (state.session ? hasSteps() : state.progress);
const setProgress = attempt(async (on) => {
  const { session } = state;
  if (session) {
    const updated = await api('PATCH', `/sessions/${session.id}`, { progress: on });
    if (state.session?.id === session.id) { state.stepsOpen = false; keepReadingPlace(() => adopt(updated)); }
  } else { state.progress = on; store.set('progress', on); }
  refreshComposers();
});

const editSteps = async (change) => {
  const { session } = state;
  const updated = await api('PATCH', `/sessions/${session.id}`, { progress: { steps: change(session.progress.steps).map(({ id, title }) => ({ id, title })) } });
  if (state.session?.id === session.id) adopt(updated);
};

/** There is something to show: a chat about a single question has no steps. */
const hasSteps = () => !!(state.session?.progress?.on && (state.session.progress.steps.length || state.session.progress.working));

/** Where the learner is, readable without a click: the step, and how far along it is. */
function renderProgressButton() {
  const button = $('#progress-btn');
  button.hidden = !hasSteps();
  if (button.hidden) return;
  const { steps, current, working } = state.session.progress;
  const at = steps.findIndex((s) => s.id === current);
  const next = steps.slice(at + 1).find((s) => !s.seen);
  // Parts belong to the step above them, so the count is about the steps themselves
  const main = steps.filter((s) => !s.sub);
  const mainAt = main.indexOf(steps.slice(0, at + 1).findLast((s) => !s.sub));
  button.innerHTML = `<span class="progress-text">${steps.length && !working ? `${mainAt < 0 ? '' : `<b>${mainAt + 1}/${main.length}</b>`}<span>${esc(steps[at]?.title ?? tr('progress'))}</span>` : `<span>${esc(tr('progressWait'))}</span>`}</span>
    <span class="segments${steps.length && !working ? '' : ' working'}">${working ? '<i></i>' : main.map((s, i) => `<i class="${i === mainAt ? 'now' : s.seen ? 'seen' : ''}"></i>`).join('') || '<i></i>'}</span>`;
  button.title = [at < 0 ? tr('progress') : `${mainAt < 0 ? '' : `${tr('stepOf', { n: mainAt + 1, total: main.length })}: `}${steps[at].title}`, next && tr('next', { title: next.title })].filter(Boolean).join('\n');
}

/** The names stand in a column of their own next to the text, unless it is too narrow or the learner folded them. */
const stepsBeside = () => hasSteps() && !store.get('stepsFolded', false) && $('#main').clientWidth >= 820;
const stepsShown = () => stepsBeside() || state.stepsOpen;

/** The steps as a thin line of dots at the edge. It opens to show their names. */
function renderSteps() {
  const el = $('#steps');
  const { session } = state;
  el.hidden = !hasSteps();
  $('#main').classList.toggle('has-steps', !el.hidden);
  $('#main').classList.toggle('steps-beside', stepsBeside());
  if (el.hidden) { el.innerHTML = ''; return; }
  const open = stepsShown();
  if ($('.rename', el)) return; // a name is being typed
  const { steps, current, file, working } = session.progress;
  const plan = session.folder && !file ? 'preparePlan' : 'renewSteps';
  const typed = $('.add-step input', el), text = typed?.value ?? '', focused = typed && typed === document.activeElement;
  const scrolled = $('.steps', el)?.scrollTop ?? 0;
  const at = steps.findIndex((s) => s.id === current);
  const place = steps[at]?.title ?? tr('progress');
  const parent = steps[at]?.sub ? steps.slice(0, at).findLast((s) => !s.sub) : null;
  el.classList.toggle('open', open);
  el.classList.toggle('beside', stepsBeside());
  el.innerHTML = `<div class="steps-body"${open ? '' : ' inert'}>
    <header><h2>${esc(tr('progress'))}</h2><button class="icon-btn" data-act="progress" aria-label="${esc(tr('close'))}" title="${esc(tr('closeEsc'))}">${ICONS.back}</button></header>
    <div class="steps">${steps.length ? `<ol>${steps.map((s) => `<li class="step${s.id === current ? ' now' : s.seen ? ' seen' : ''}${s.sub ? ' sub' : ''}${s === parent ? ' inside' : ''}" data-step="${s.id}"${s.id === current ? ' aria-current="step"' : ''}>
      <button class="step-name" data-act="show-step"${s.messageId ? '' : ' disabled'}><span>${esc(s.title)}</span>${s.id === current ? `<small>${esc(tr('hereNow'))}</small>` : ''}</button>
      <button class="icon-btn" data-act="rename-step" aria-label="${esc(`${tr('rename')}: ${s.title}`)}" title="${esc(tr('rename'))}">${ICONS.pencil}</button>
      <button class="icon-btn confirm" data-act="delete-step" aria-label="${esc(`${tr('delete')}: ${s.title}`)}" title="${esc(tr('delete'))}">${ICONS.trash}</button></li>`).join('')}</ol>
      <form class="add-step">${ICONS.plus}<input placeholder="${esc(tr('addStep'))}" aria-label="${esc(tr('addStep'))}" maxlength="80"></form>
      <button class="renew-steps" data-act="renew-steps" title="${esc(tr(`${plan}Hint`))}"${working ? ' disabled' : ''}>${ICONS.retry}<span>${esc(tr(working ? 'progressWait' : plan))}</span></button>`
    : `<span class="steps-icon">${ICONS.steps}</span><p>${esc(tr('progressWait'))}</p>`}</div></div>
    ${open ? '' : `<button class="steps-open" data-act="progress" aria-expanded="false" aria-label="${esc(place)}" title="${esc(place)}"></button>`}`;
  const box = $('.steps', el), here = `${session.id} ${current} ${open}`;
  box.scrollTop = scrolled;
  // Bring the learner's place into view when it moved, and otherwise leave the list where they scrolled it
  if (el.dataset.here !== here) {
    el.dataset.here = here;
    const now = $('.step.now', box)?.getBoundingClientRect(), view = box.getBoundingClientRect();
    if (now && (now.top < view.top || now.bottom > view.bottom - 40)) box.scrollTop += now.top - view.top - view.height / 3;
  }
  const input = $('.add-step input', el);
  if (!input) return;
  input.value = text;
  if (focused) input.focus({ preventScroll: true });
  input.form.addEventListener('submit', attempt(async (e) => {
    e.preventDefault();
    const title = input.value.trim();
    if (!title) return;
    input.value = '';
    await editSteps((all) => [...all, { title }]);
  }));
}

/** Opens or folds the names. Without room for the column they lie over the text for a moment. */
function openSteps(open) {
  if ($('#main').clientWidth >= 820) { store.set('stepsFolded', !open); state.stepsOpen = false; } else state.stepsOpen = open;
  keepReadingPlace(() => { renderSteps(); renderMargin(); });
  if (state.stepsOpen) $('#steps header .icon-btn')?.focus({ preventScroll: true });
}
document.addEventListener('pointerdown', (e) => {
  if (state.stepsOpen && !e.target.closest('#steps, #progress-btn, .pick-progress')) openSteps(false);
});

// ---------- Running commands ----------
const terminalMode = () => (state.session ? state.session.terminal : state.terminal) ?? 'off';
const setTerminal = attempt(async (mode) => {
  const { session } = state;
  if (session) {
    const updated = await api('PATCH', `/sessions/${session.id}`, { terminal: mode });
    if (state.session?.id === session.id) adopt(updated);
  } else state.terminal = mode;
  refreshComposers();
});

function terminalMenu(button) {
  closeMenu();
  const menu = document.createElement('div');
  menu.className = 'menu terminal-menu';
  menu.setAttribute('role', 'menu');
  const current = terminalMode();
  const item = (mode, name, hint) => `<button role="menuitemradio" aria-checked="${mode === current}" data-mode="${mode}"><span>${esc(name)}<small>${esc(hint)}</small></span>${mode === current ? ICONS.check : ''}</button>`;
  menu.innerHTML = item('off', tr('terminalOff'), tr('terminalOffHint')) + item('ask', tr('terminalAsk'), tr('terminalAskHint')) + item('auto', tr('terminalAuto'), tr('terminalAutoHint'));
  document.body.append(menu);
  placeMenu(menu, button);
  menu.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) { closeMenu(); setTerminal(b.dataset.mode); button.focus(); }
  });
  $('[aria-checked="true"]', menu).focus();
}

/** The command waiting for permission stays above the question box, whichever thread it belongs to. */
function renderApproval() {
  const el = $('#approval');
  const waiting = Object.values(state.session?.threads ?? {}).flatMap((t) => t.messages).flatMap((m) => m.commands ?? []).find((c) => c.status === 'waiting');
  el.hidden = !waiting;
  if (el.dataset.id === (waiting?.id ?? '')) return;
  el.dataset.id = waiting?.id ?? '';
  el.innerHTML = waiting ? `<p><strong>${esc(tr('approve'))}</strong> ${esc(waiting.reason)}</p><pre>${esc(waiting.command)}</pre>
    <div><button data-act="decline-command">${esc(tr('decline'))}</button><button class="allow" data-act="allow-command">${esc(tr('allow'))}</button></div>` : '';
}
const decide = (allow) => async () => {
  const { id } = $('#approval').dataset;
  if (id) await api('POST', `/sessions/${state.session.id}/commands/${id}`, { allow });
};

function commandsHtml(commands) {
  const label = (c) => (c.status === 'done' ? (c.exitCode === 0 ? '' : tr('exitCode', { n: c.exitCode ?? '?' })) : tr(`command_${c.status}`));
  return commands.filter((c) => c.status !== 'waiting').map((c) => `<details class="command ${c.status === 'done' && c.exitCode === 0 ? 'ok' : c.status}"><summary><code>${esc(c.command.split('\n')[0])}</code> <span>${esc(label(c))}</span></summary><pre>${esc(`$ ${c.command}\n${c.output}`)}</pre></details>`).join('');
}

// ---------- Attached folder ----------
const currentFolder = () => (state.session ? state.session.folder ?? null : state.folder);
const inFolder = (item, path) => item.folder === path || !!item.folder?.startsWith(`${path}/`);
const baseName = (path) => path.split('/').filter(Boolean).at(-1) ?? path;

const setFolder = attempt(async (path) => {
  const { session } = state;
  if (session) {
    const updated = await api('PATCH', `/sessions/${session.id}`, { folder: path });
    if (state.session?.id === session.id) adopt(updated);
  } else Object.assign(state, { folder: path, terminal: path === state.folder ? state.terminal : 'off' });
  closeMenu();
  state.folderHint = null;
  refreshComposers();
  const attached = currentFolder();
  if (!path || !attached) return;
  const items = await api('GET', '/imports').catch(() => []); // only a suggestion
  const count = items.filter((i) => !i.imported && inFolder(i, attached)).length;
  if (count && currentFolder() === attached) state.folderHint = { path: attached, count };
  renderFolderHint();
});

function renderFolderHint() {
  const el = $('#folder-hint'), hint = state.folderHint;
  el.hidden = !hint || hint.path !== currentFolder();
  if (el.hidden) return;
  el.innerHTML = `<span>${esc(tr('folderChats', { n: hint.count }))}</span><button data-act="folder-imports">${esc(tr('folderChatsShow'))}</button>
    <button class="icon-btn" data-act="close-hint" aria-label="${esc(tr('close'))}">${ICONS.close}</button>`;
}

/** Browsers don't reveal where a chosen folder is, so the server lists them. */
const folderMenu = attempt(async (button, path = currentFolder()) => {
  const open = await api('GET', `/folders?path=${encodeURIComponent(path ?? '')}`).catch((err) => {
    if (!path) throw err;
    toast(err.message);
    return api('GET', '/folders?path=');
  });
  const attached = currentFolder();
  const recent = [...new Set(state.sessions.map((s) => s.folder).filter(Boolean))].filter((f) => f !== attached).slice(0, 4);
  closeMenu();
  const menu = document.createElement('div');
  menu.className = 'menu folder-menu';
  menu.setAttribute('role', 'dialog');
  menu.setAttribute('aria-label', tr('attachFolder'));
  const row = (kind, value, label) => `<button data-${kind}="${esc(value)}" title="${esc(value)}">${ICONS.folder}<span>${esc(label)}</span></button>`;
  const join = (name) => `${open.path === '/' ? '' : open.path}/${name}`;
  menu.innerHTML = `<p>${esc(tr('folderHint'))}</p>
    ${attached ? `<div class="attached"><span title="${esc(attached)}">${esc(attached)}</span><button data-detach>${esc(tr('detach'))}</button></div>` : ''}
    ${recent.length ? `<div class="menu-head">${esc(tr('recentFolders'))}</div>${recent.map((f) => row('attach', f, baseName(f))).join('')}` : ''}
    <div class="menu-head">${esc(tr('browse'))}</div>
    <form><input value="${esc(open.path)}" aria-label="${esc(tr('folderPath'))}" spellcheck="false"></form>
    <div class="folders">${open.parent ? row('go', open.parent, '..') : ''}${open.folders.map((name) => row('go', join(name), name)).join('')}</div>
    ${open.path === attached ? '' : `<button class="attach" data-attach="${esc(open.path)}" ${open.attachable ? '' : 'disabled'}>${esc(open.attachable ? tr('attachThis', { name: baseName(open.path) }) : tr('tooBroad'))}</button>`}`;
  document.body.append(menu);
  placeMenu(menu, button);
  menu.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.go) folderMenu(button, b.dataset.go);
    else setFolder(b.dataset.attach ?? null);
  });
  $('form', menu).addEventListener('submit', (e) => { e.preventDefault(); folderMenu(button, $('input', menu).value); });
  $('input', menu).focus();
  $('input', menu).scrollLeft = 1e5; // the end of a long path says the most
});

// ---------- Composer ----------
function createComposer({ placeholder, choice, setChoice, onSend, onStop, withTools }) {
  const el = document.createElement('form');
  el.className = 'composer';
  el.innerHTML = `<textarea rows="1"></textarea>
    <div class="composer-bar"><div class="composer-options">${withTools ? '<button type="button" class="model-btn pick-folder"></button><button type="button" class="model-btn pick-web"></button><button type="button" class="model-btn pick-progress"></button><button type="button" class="model-btn pick-terminal"></button>' : ''}</div><button type="button" class="model-btn pick-model"></button><button class="send"></button></div>`;
  const input = $('textarea', el), model = $('.pick-model', el), folder = $('.pick-folder', el), web = $('.pick-web', el), progress = $('.pick-progress', el), terminal = $('.pick-terminal', el), send = $('.send', el);
  let busy = false;
  const fit = () => { input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 260)}px`; };
  const refresh = () => {
    input.placeholder = placeholder();
    input.setAttribute('aria-label', placeholder());
    model.innerHTML = `<span class="dot ${choice().provider}"></span>${esc(choiceLabel(choice()))}${ICONS.down}`;
    model.setAttribute('aria-label', tr('model', { name: choiceLabel(choice()) }));
    if (folder) {
      const path = currentFolder();
      folder.innerHTML = `${ICONS.folder}<span>${esc(path ? baseName(path) : tr('attachFolder'))}</span>`;
      folder.classList.toggle('on', !!path);
      folder.title = path ?? tr('folderHint');
      folder.setAttribute('aria-label', path ? tr('folderIs', { path }) : tr('attachFolder'));
    }
    if (web) {
      web.innerHTML = `${ICONS.web}<span>${esc(tr('web'))}</span>`;
      web.classList.toggle('on', webOn());
      web.setAttribute('aria-pressed', webOn());
      web.title = tr('webHint');
      web.ariaLabel = tr('web');
      progress.innerHTML = `${ICONS.steps}<span>${esc(tr('progress'))}</span>`;
      progress.classList.toggle('on', progressOn());
      progress.setAttribute('aria-pressed', progressOn());
      progress.title = tr('progressHint');
      progress.ariaLabel = tr('progress');
      const mode = terminalMode();
      terminal.hidden = !currentFolder();
      terminal.ariaLabel = tr(mode === 'off' ? 'terminal' : mode === 'ask' ? 'terminalAsks' : 'terminalAuto');
      terminal.innerHTML = `${ICONS.terminal}<span>${esc(tr(mode === 'off' ? 'terminal' : mode === 'ask' ? 'terminalAsks' : 'terminalAuto'))}</span>`;
      terminal.classList.toggle('on', mode !== 'off');
      terminal.classList.toggle('auto', mode === 'auto');
    }
    send.innerHTML = busy ? ICONS.stop : ICONS.send;
    send.setAttribute('aria-label', busy ? tr('stop') : tr('send'));
    send.disabled = !busy && !input.value.trim();
  };
  const submit = async () => {
    if (busy) return;
    const text = input.value.trim();
    if (!text) return;
    input.value = ''; fit(); refresh();
    try { await onSend(text); } catch (err) {
      if (!input.value) input.value = text; // don't lose the question
      fit(); refresh(); toast(err.message);
    }
  };
  input.addEventListener('input', () => { fit(); refresh(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
  });
  el.addEventListener('submit', (e) => { e.preventDefault(); if (busy) onStop(); else submit(); });
  model.addEventListener('click', (e) => { e.stopPropagation(); modelMenu(model, choice(), (c) => { setChoice(c); refresh(); }); });
  terminal?.addEventListener('click', (e) => { e.stopPropagation(); if ($('.terminal-menu')) closeMenu(); else terminalMenu(terminal); });
  web?.addEventListener('click', () => setWeb(!webOn()));
  progress?.addEventListener('click', () => setProgress(!progressOn()));
  folder?.addEventListener('click', (e) => { e.stopPropagation(); if ($('.folder-menu')) closeMenu(); else folderMenu(folder); });
  refresh();
  return { el, input, refresh, setBusy(b) { busy = b; refresh(); } };
}

const setMainChoice = (c) => { state.choice = c; store.set('choice', c); refreshComposers(); };
const setSideChoice = (c) => { state.sideChoice = c; refreshComposers(); };

const mainComposer = createComposer({
  placeholder: () => (state.session ? tr('continueMain') : tr('ask')), choice: () => state.choice, setChoice: setMainChoice, withTools: true,
  onStop: () => stopThread('main'),
  onSend: async (text) => {
    if (!state.session) {
      const session = await api('POST', '/sessions', { text, folder: state.folder, web: state.web, terminal: state.terminal, progress: state.progress, ...state.choice });
      adopt(session);
      location.hash = session.id;
    } else {
      adopt(await api('POST', `/sessions/${state.session.id}/threads/main/messages`, { text, ...state.choice }));
    }
    state.folderHint = null;
    renderFolderHint();
    scrollToLastQuestion($('#scroll'), $('#thread'));
  },
});
$('#main-composer').append(mainComposer.el);

const sideComposer = createComposer({
  placeholder: () => tr('continueSide'), choice: sideChoice, setChoice: setSideChoice,
  onStop: () => stopThread(state.open),
  onSend: async (text) => {
    adopt(await api('POST', `/sessions/${state.session.id}/threads/${state.open}/messages`, { text, ...sideChoice() }));
    scrollToLastQuestion($('.panel-scroll'), $('.panel-scroll'));
  },
});
function refreshComposers() { mainComposer.refresh(); sideComposer.refresh(); renderFolderHint(); renderLimitHint(); }

const stopThread = attempt(async (threadId) => {
  const m = state.session?.threads[threadId]?.messages.at(-1);
  if (m?.status === 'streaming') await api('POST', `/sessions/${state.session.id}/messages/${m.id}/stop`);
});

// ---------- Messages ----------
const threadsOn = (messageId) => Object.values(state.session.threads).filter((t) => t.anchor?.messageId === messageId);
const highlightsOn = (messageId) => (state.session.highlights ?? []).filter((h) => h.messageId === messageId);
const isBusy = (thread) => thread?.messages.at(-1)?.status === 'streaming';

function renderThread(container, thread) {
  const have = new Map([...container.children].map((el) => [el.dataset.id, el]));
  thread.messages.forEach((m, i) => {
    let el = have.get(m.id);
    have.delete(m.id);
    if (!el) {
      el = document.createElement('article');
      el.className = `msg ${m.role}`;
      el.dataset.id = m.id;
      el.innerHTML = m.role === 'user' ? '<div class="q"></div>' : '<div class="body"></div><div class="foot"></div>';
    }
    if (container.children[i] !== el) container.insertBefore(el, container.children[i] ?? null);
    if (m.role === 'user') $('.q', el).textContent = m.text;
    else renderAnswer(el, m, m === thread.messages.at(-1));
  });
  have.forEach((el) => el.remove());
}

function renderAnswer(el, m, isLast) {
  const body = $('.body', el);
  const threads = threadsOn(m.id);
  const anchors = [
    ...threads.map((t) => ({ id: t.id, color: t.color, ...t.anchor })),
    ...highlightsOn(m.id).map((h) => ({ ...h, kind: 'highlight', color: 'highlight' })),
  ];
  removeMarks(body, new Set(anchors.map((a) => a.id)));
  const { id: sessionId } = state.session;
  renderMarkdown(body, m.text, {
    imageUrl: (href) => folderImage(sessionId, m, href),
    streaming: m.status === 'streaming',
    onBlock: (block) => anchors.forEach((a) => applyMark(body, a, block)),
  });
  anchors.forEach((a) => applyMark(body, a));
  el.classList.toggle('streaming', m.status === 'streaming');

  const foot = $('.foot', el);
  const key = [m.status, isLast, m.modelName, m.error, !!m.text, threads.length, JSON.stringify([m.files, m.searches, m.commands])].join('|');
  if (foot._key === key) return;
  foot._key = key;
  const files = commandsHtml(m.commands ?? []) + filesHtml(m.files ?? [], m.searches ?? []);
  if (m.status === 'streaming') {
    foot.innerHTML = files + (m.text ? '' : `<span class="thinking">${esc(tr('thinking', { name: PROVIDER[m.provider] }))}</span>`);
    return;
  }
  const note = m.status === 'error' ? `<p class="error">${esc(tr('failed', { error: m.error }))}</p>`
    : m.status === 'stopped' ? `<p class="stopped">${esc(tr('stopped'))}</p>` : '';
  foot.innerHTML = `${note}${files}<div class="tools"><span class="by"><span class="dot ${m.provider}"></span>${esc((m.modelName ?? PROVIDER[m.provider]) + effortName(m.effort))}</span>
    ${m.text ? `<button class="icon-btn" data-act="copy" aria-label="${esc(tr('copyAnswer'))}" title="${esc(tr('copy'))}">${ICONS.copy}</button>` : ''}
    ${isLast && !threads.length ? `<button class="icon-btn" data-act="retry" aria-label="${esc(tr('retry'))}" title="${esc(tr('retry'))}">${ICONS.retry}</button>` : ''}</div>`;
}

/** The address of an image in the attached folder; null when it is somewhere else. */
function folderImage(sessionId, m, href) {
  let path = href.replace(/^file:\/\//, '');
  if (!m.folder || /^([a-z][\w+.-]*:|\/\/)/i.test(path)) return null;
  try { path = decodeURIComponent(path); } catch { /* a plain % in the name */ }
  return `/api/sessions/${sessionId}/messages/${m.id}/image?path=${encodeURIComponent(path)}`;
}
// These events don't bubble, so they are caught on the way down
$('#app').addEventListener('load', (e) => { if (e.target.closest?.('.figure')) renderMargin(); }, true);
$('#app').addEventListener('error', (e) => {
  const figure = e.target.closest?.('.figure');
  if (!figure) return;
  const note = document.createElement('span');
  note.className = 'no-image';
  note.dataset.skip = ''; // not part of the answer's text
  note.textContent = tr('noImage', { path: figure.dataset.path });
  figure.replaceWith(note);
}, true);

/** Which files the answer read or changed, and what it searched for. */
function filesHtml(files, searches) {
  const names = (list) => list.map((f) => `<code>${esc(f.path)}</code>`).join(' ');
  const line = (action, label) => {
    const list = files.filter((f) => f.action === action);
    return list.length ? `<p class="files">${esc(label)} ${names(list)}</p>` : '';
  };
  const read = files.filter((f) => f.action === 'read');
  return line('create', tr('created')) + line('edit', tr('changed'))
    + (read.length ? `<details class="files"><summary>${esc(tr('filesRead', { n: read.length }))}</summary>${names(read)}</details>` : '')
    + (searches.length ? `<details class="files"><summary>${esc(tr('searched', { n: searches.length }))}</summary>${searches.map((q) => `<code>${esc(q)}</code>`).join(' ')}</details>` : '');
}

/** Moves the new question to the top. The page then stays still while the answer streams below. */
function scrollToLastQuestion(scroller, container) {
  const q = [...container.querySelectorAll('.msg.user')].at(-1);
  if (!q) return;
  const top = q.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 24;
  scroller.scrollTo({ top, behavior: motion() });
}

/** A button above the composer that appears while the end of the thread is out of sight below. */
function createEndButton(host) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'icon-btn to-end';
  button.dataset.i18nLabel = 'toEnd';
  button.innerHTML = ICONS.down;
  host.append(button);
  let scroller, content;
  // The page has empty room below the last answer, so measure the text and not the page
  const below = () => content.getBoundingClientRect().bottom - scroller.getBoundingClientRect().bottom;
  const update = () => { button.classList.toggle('on', !!content?.isConnected && below() > 80); };
  const resized = new ResizeObserver(update);
  button.addEventListener('click', () => {
    scroller.scrollBy({ top: below() + 16, behavior: motion() });
  });
  return function watch(nextScroller, nextContent) {
    button.title = button.ariaLabel = tr('toEnd'); // the panel's button is not in the page when labels are written
    scroller?.removeEventListener('scroll', update);
    resized.disconnect();
    [scroller, content] = [nextScroller, nextContent];
    scroller.addEventListener('scroll', update, { passive: true });
    resized.observe(scroller);
    resized.observe(content);
  };
}
createEndButton($('#main-composer'))($('#scroll'), $('#thread'));
const watchPanelEnd = createEndButton(sideComposer.el);

/** Colored ticks over the scrollbar, one for every marked passage. A click goes there. */
function createRail(host) {
  const rail = document.createElement('nav');
  rail.className = 'rail';
  rail.dataset.i18nLabel = 'places';
  let scroller, content;
  const draw = () => {
    if (!scroller?.isConnected) return;
    const height = scroller.clientHeight, full = scroller.scrollHeight;
    const have = new Map([...rail.children].map((el) => [el.dataset.for, el]));
    const places = new Map();
    if (full > height) {
      const base = scroller.getBoundingClientRect().top - scroller.scrollTop;
      for (const mark of content.querySelectorAll('mark[data-thread], mark[data-highlight]')) {
        const id = mark.dataset.thread ?? mark.dataset.highlight;
        const { top, bottom } = mark.getBoundingClientRect();
        const place = places.get(id) ?? { mark, top: top - base };
        places.set(id, { ...place, bottom: bottom - base });
      }
    }
    Object.assign(rail.style, { top: `${scroller.offsetTop}px`, height: `${height}px` });
    const ticks = [...places].map(([id, { mark, top, bottom }]) => {
      let el = have.get(id);
      have.delete(id);
      if (!el) {
        el = document.createElement('button');
        el.type = 'button';
        el.dataset.for = id;
        el.dataset.color = mark.dataset.color;
        const thread = state.session.threads[id];
        const text = thread ? thread.messages[0].text : state.session.highlights?.find((h) => h.id === id)?.quote ?? '';
        el.title = el.ariaLabel = text.length > 120 ? `${text.slice(0, 118)}…` : text;
        el.addEventListener('click', () => goTo(content, id));
        rail.append(el);
      }
      const size = Math.max(5, (bottom - top) / full * height);
      return { el, size, y: top / full * height };
    }).sort((a, b) => a.y - b.y);
    have.forEach((el) => el.remove());
    // Neighbours stay apart so each can be clicked, as long as there is room
    let floor = 0;
    for (const t of ticks) { t.y = Math.max(t.y, floor); floor = t.y + t.size + 2; }
    let ceiling = height;
    for (const t of ticks.reverse()) {
      t.y = Math.max(0, Math.min(t.y, ceiling - t.size));
      ceiling = t.y - 2;
      Object.assign(t.el.style, { top: `${t.y}px`, height: `${t.size}px` });
    }
  };
  const resized = new ResizeObserver(draw);
  return {
    draw,
    watch(nextScroller, nextContent) {
      rail.ariaLabel = tr('places');
      host.append(rail);
      resized.disconnect();
      [scroller, content] = [nextScroller, nextContent];
      resized.observe(scroller);
      resized.observe(content);
    },
  };
}
const mainRail = createRail($('#main'));
mainRail.watch($('#scroll'), $('#thread'));
const panelRail = createRail($('#panel'));

/** Scrolls to a marked passage and makes it light up for a moment. */
function goTo(root, id) {
  const marks = root.querySelectorAll(`mark[data-thread="${id}"], mark[data-highlight="${id}"]`);
  marks[0]?.scrollIntoView({ block: 'center', behavior: motion() });
  for (const mark of marks) {
    mark.classList.add('found');
    setTimeout(() => mark.classList.remove('found'), 1600);
  }
}

// ---------- Main view ----------
function renderMain() {
  const { session } = state;
  renderApproval();
  document.body.classList.toggle('empty', !session);
  document.title = session ? `${session.title} · ButWhy` : 'ButWhy';
  renderProgressButton();
  renderSteps();
  if (document.activeElement !== $('#title')) $('#title').value = session?.title ?? '';
  mainComposer.setBusy(isBusy(session?.threads.main));
  if (!session) {
    $('#thread').innerHTML = `<div class="hello"><h1>${esc(tr('helloTitle'))}</h1>
      <p>${tr('helloText', { mark: `<mark data-color="0">${esc(tr('helloMark'))}</mark>` })}</p></div>`;
    $('#margin').innerHTML = '';
    mainRail.draw();
    return;
  }
  $('.hello')?.remove();
  renderThread($('#thread'), session.threads.main);
  const count = Object.keys(session.threads).length - 1;
  $('#notes-btn').hidden = !count;
  $('#notes-btn').textContent = tr('sideCount', { n: count });
  renderMargin();
  mainRail.draw();
}

function renderMargin() {
  const margin = $('#margin');
  if (!state.session) return;
  const notes = Object.values(state.session.threads).filter((t) => t.parent === 'main');
  const wide = $('#main').clientWidth >= 1040;
  $('#page').classList.toggle('wide', wide && notes.length > 0);
  if (!wide || !notes.length) { margin.innerHTML = ''; markActive(); return; }
  const have = new Map([...margin.children].map((el) => [el.dataset.thread, el]));
  const base = $('#page').getBoundingClientRect().top;
  const placed = notes.map((t) => {
    const mark = $(`#thread mark[data-thread="${t.id}"]`);
    let el = have.get(t.id);
    have.delete(t.id);
    if (!el) {
      el = document.createElement('button');
      el.className = 'note';
      el.dataset.thread = t.id;
      el.dataset.color = t.color;
      margin.append(el);
    }
    const follow = t.messages.filter((m) => m.role === 'user').length - 1;
    const html = `<span class="note-q">${esc(t.messages[0].text)}</span>${isBusy(t) ? `<span class="note-meta">${esc(tr('writing'))}</span>` : follow ? `<span class="note-meta">${esc(tr('moreCount', { n: follow }))}</span>` : ''}`;
    if (el._html !== html) { el.innerHTML = html; el._html = html; }
    return { el, top: mark ? mark.getBoundingClientRect().top - base - 6 : Infinity };
  }).filter((n) => { n.el.hidden = n.top === Infinity; return !n.el.hidden; }).sort((a, b) => a.top - b.top);
  have.forEach((el) => el.remove());
  let floor = 0;
  for (const { el, top } of placed) {
    const y = Math.max(top, floor);
    el.style.top = `${y}px`;
    floor = y + el.offsetHeight + 8;
  }
  markActive();
}

function markActive() {
  document.querySelectorAll('mark[data-thread], .note').forEach((el) => el.classList.toggle('active', el.dataset.thread === state.open));
}

// ---------- Side panel ----------
function renderPanel() {
  const panel = $('#panel');
  const { session } = state;
  if (state.open && state.open !== 'list' && !session?.threads[state.open]) state.open = null;
  document.body.classList.toggle('panel-open', !!state.open && !!session);
  if (!state.open || !session) { panel.innerHTML = ''; delete panel.dataset.view; markActive(); return; }

  if (state.open === 'list') {
    delete panel.dataset.color;
    panel.dataset.view = 'list';
    const item = (t, depth) => `<button class="list-note" data-thread="${t.id}" data-color="${t.color}" style="--depth:${depth}">
      <span class="quote-line">${esc(t.anchor.quote)}</span><span>${esc(t.messages[0].text)}</span></button>${children(t.id, depth + 1)}`;
    const order = session.threads.main.messages.map((m) => m.id);
    const children = (parent, depth) => Object.values(session.threads).filter((t) => t.parent === parent)
      .sort((a, b) => (order.indexOf(a.anchor.messageId) - order.indexOf(b.anchor.messageId)) || a.anchor.start - b.anchor.start)
      .map((t) => item(t, depth)).join('');
    panel.innerHTML = `<header><h2>${esc(tr('sides'))}</h2><button class="icon-btn" data-act="close-panel" aria-label="${esc(tr('closePanel'))}">${ICONS.close}</button></header>
      <div class="panel-scroll list">${children('main', 0)}</div>`;
    markActive();
    return;
  }

  const thread = session.threads[state.open];
  if (panel.dataset.view !== thread.id) {
    panel.dataset.view = thread.id;
    panel.dataset.color = thread.color;
    const nested = thread.parent !== 'main';
    const back = esc(nested ? tr('back') : tr('allSides'));
    panel.innerHTML = `<header>
        <button class="icon-btn" data-act="panel-back" aria-label="${back}" title="${back}">${ICONS.back}</button>
        <h2>${esc(nested ? tr('sideNested') : tr('side'))}</h2>
        <button class="icon-btn confirm" data-act="delete-thread" aria-label="${esc(tr('deleteSide'))}" title="${esc(tr('delete'))}">${ICONS.trash}</button>
        <button class="icon-btn" data-act="close-panel" aria-label="${esc(tr('closePanel'))}" title="${esc(tr('closeEsc'))}">${ICONS.close}</button></header>
      <div class="panel-scroll"><button class="quote" data-act="show-anchor" title="${esc(tr('showAnchor'))}"></button><div class="panel-thread"></div></div>`;
    $('.quote', panel).textContent = thread.anchor.quote;
    panel.append(sideComposer.el);
    watchPanelEnd($('.panel-scroll', panel), $('.panel-thread', panel));
    panelRail.watch($('.panel-scroll', panel), $('.panel-thread', panel));
  }
  renderThread($('.panel-thread', panel), thread);
  sideComposer.setBusy(isBusy(thread));
  panelRail.draw();
  markActive();
}

function openThread(id) {
  state.open = id;
  if (state.session) store.set(`open:${state.session.id}`, id);
  keepReadingPlace(() => { renderPanel(); });
  renderMargin();
}

/** Opening the panel rewraps the lines; keep the paragraph being read where it is on screen. */
function keepReadingPlace(change) {
  const scroller = $('#scroll');
  const top = scroller.getBoundingClientRect().top;
  const el = [...document.querySelectorAll('#thread .blk, #thread .q')].find((b) => b.getBoundingClientRect().bottom > top + 40);
  const before = el?.getBoundingClientRect().top;
  change();
  if (el) scroller.scrollTop += el.getBoundingClientRect().top - before;
}

function showAnchor(id) {
  goTo(document, id);
}

// ---------- Asking about a selection ----------
const asker = $('#asker');
asker.innerHTML = `<form><textarea rows="1" data-i18n-placeholder="askHere" data-i18n-label="askLabel"></textarea><button class="send" data-i18n-label="send">${ICONS.send}</button></form>
  <div class="quick"><button class="mark-btn" data-color="highlight"></button><button data-i18n="quick1"></button><button data-i18n="quick2"></button><button data-i18n="quick3"></button><button class="model-btn"></button></div>`;
const askInput = $('textarea', asker);

function showAsker() {
  const sel = getSelection();
  if (!sel.rangeCount || sel.isCollapsed) return;
  const range = sel.getRangeAt(0);
  const elementOf = (n) => (n.nodeType === Node.ELEMENT_NODE ? n : n.parentElement);
  const body = elementOf(range.startContainer)?.closest('.msg.assistant .body');
  // A triple click can spill into the next element; keep to the answer it started in
  if (!body) return;
  const clipped = range.cloneRange();
  if (!body.contains(range.endContainer)) clipped.setEnd(body, body.childNodes.length);
  const offsets = rangeToOffsets(body, clipped);
  if (!offsets) return;
  const messageId = body.closest('.msg').dataset.id;
  const parent = Object.values(state.session.threads).find((t) => t.messages.some((m) => m.id === messageId));
  state.pending = { parent: parent.id, messageId, ...offsets };
  $('.mark-btn', asker).textContent = tr(highlightAround(state.pending) ? 'unhighlight' : 'highlight');

  asker.hidden = false;
  refreshAskerModel();
  askInput.value = '';
  askInput.style.height = 'auto';
  const r = clipped.getBoundingClientRect();
  const w = asker.offsetWidth, h = asker.offsetHeight;
  asker.style.left = `${Math.max(12, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 12))}px`;
  const below = r.bottom + 10;
  asker.style.top = `${below + h < innerHeight - 12 ? below : Math.max(12, r.top - h - 10)}px`;
}
function hideAsker() { asker.hidden = true; state.pending = null; CSS.highlights?.delete('pending'); }
function refreshAskerModel() {
  $('.model-btn', asker).innerHTML = `<span class="dot ${sideChoice().provider}"></span>${esc(choiceLabel(sideChoice()))}${ICONS.down}`;
}

const askSide = attempt(async (text) => {
  if (!state.pending || !text.trim()) return;
  const pending = state.pending;
  const { session, threadId } = await api('POST', `/sessions/${state.session.id}/threads`, { ...pending, text, ...sideChoice() });
  hideAsker();
  getSelection().removeAllRanges();
  adopt(session);
  openThread(threadId);
  if (matchMedia('(hover: hover)').matches) sideComposer.input.focus({ preventScroll: true });
});

const highlightAround = ({ messageId, start, end }) => highlightsOn(messageId).find((h) => h.start <= start && h.end >= end);

/** Highlights the selection, or removes the highlight it is in. */
const toggleHighlight = attempt(async () => {
  const { messageId, ...selection } = state.pending;
  const path = `/sessions/${state.session.id}/highlights`;
  const old = highlightAround(state.pending);
  let session;
  if (old) session = await api('DELETE', `${path}/${old.id}`);
  else {
    // One that is partly selected grows instead of getting a second one on top
    const touched = [selection, ...highlightsOn(messageId).filter((h) => h.start <= selection.end && h.end >= selection.start)];
    const start = Math.min(...touched.map((h) => h.start)), end = Math.max(...touched.map((h) => h.end));
    const body = $(`.msg[data-id="${messageId}"] .body`);
    session = await api('POST', path, { messageId, start, end, quote: textBetween(body, start, end) });
  }
  hideAsker();
  getSelection().removeAllRanges();
  adopt(session);
});

/** Opens the popup for a highlight that is already there. */
function selectHighlight(mark) {
  const marks = mark.closest('.body').querySelectorAll(`mark[data-highlight="${mark.dataset.highlight}"]`);
  const range = document.createRange();
  range.setStartBefore(marks[0]);
  range.setEndAfter(marks[marks.length - 1]);
  getSelection().removeAllRanges();
  getSelection().addRange(range);
  showAsker();
}

$('form', asker).addEventListener('submit', (e) => { e.preventDefault(); askSide(askInput.value); });
askInput.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); askSide(askInput.value); } });
askInput.addEventListener('input', () => { askInput.style.height = 'auto'; askInput.style.height = `${Math.min(askInput.scrollHeight, 160)}px`; });
// Focusing the input drops the browser selection; keep the passage painted
askInput.addEventListener('focus', () => {
  const sel = getSelection();
  if (window.Highlight && sel.rangeCount && !sel.isCollapsed) CSS.highlights.set('pending', new Highlight(sel.getRangeAt(0).cloneRange()));
});
$('.quick', asker).addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.classList.contains('model-btn')) {
    e.stopPropagation();
    modelMenu(b, sideChoice(), (c) => { setSideChoice(c); refreshAskerModel(); });
  } else if (b.classList.contains('mark-btn')) toggleHighlight();
  else askSide(b.textContent);
});

document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('.menu, .model-btn')) closeMenu();
  if (!e.target.closest('#asker, .menu')) hideAsker();
});
document.addEventListener('pointerup', (e) => { if (!e.target.closest?.('#asker, .menu')) setTimeout(showAsker); });
document.addEventListener('keyup', (e) => { if (e.shiftKey && e.key.startsWith('Arrow') && !e.target.matches('textarea, input')) showAsker(); });
// With text selected, typing goes straight into the question
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if ($('dialog[open]')) return; // the browser closes it
    if ($('.menu')) closeMenu();
    else if (!asker.hidden) hideAsker();
    else if (state.stepsOpen) openSteps(false);
    else if (state.open) openThread(null);
    return;
  }
  if (!asker.hidden && !e.target.closest('textarea, input, .menu') && e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) askInput.focus();
});

// ---------- Chat list ----------
const sameName = (a, b) => a.toLocaleLowerCase(lang) === b.toLocaleLowerCase(lang);
const groupNames = () => [...new Set(state.sessions.map((s) => s.group).filter(Boolean))].sort((a, b) => a.localeCompare(b, lang, { numeric: true }));

function renderSessions() {
  // A name is being typed or a chat is being dragged; the list is drawn again afterwards
  if (state.dragging || $('#sessions .rename')) return;
  const q = $('#filter').value.trim().toLocaleLowerCase(lang);
  const list = state.sessions.filter((s) => `${s.title}\n${s.group ?? ''}`.toLocaleLowerCase(lang).includes(q));
  const row = (s) => {
    const on = s.id === state.session?.id;
    return `<div class="session${on ? ' on' : ''}"><a href="#${s.id}"${on ? ' aria-current="page"' : ''}>
      <span>${esc(s.title)}</span>${s.sideCount ? `<small title="${esc(tr('sideCount', { n: s.sideCount }))}">${s.sideCount}</small>` : ''}</a>
      <button class="icon-btn" data-act="session-menu" data-id="${s.id}" aria-haspopup="menu" aria-label="${esc(tr('chatMenu', { title: s.title }))}">${ICONS.more}</button></div>`;
  };
  const closed = store.get('closedGroups', []);
  const groups = groupNames().map((name) => {
    const inside = list.filter((s) => s.group === name);
    if (!inside.length) return '';
    const open = !!q || !closed.includes(name);
    return `<section class="group${open ? ' open' : ''}" data-group="${esc(name)}"><div class="group-head">
      <button class="group-name" data-act="toggle-group" aria-expanded="${open}">${ICONS.down}<span>${esc(name)}</span><small>${inside.length}</small></button>
      <button class="icon-btn" data-act="rename-group" aria-label="${esc(`${tr('rename')}: ${name}`)}" title="${esc(tr('rename'))}">${ICONS.pencil}</button>
      <button class="icon-btn confirm" data-act="delete-group" aria-label="${esc(`${tr('deleteGroup')}: ${name}`)}" title="${esc(tr('deleteGroup'))}">${ICONS.trash}</button></div>
      ${open ? inside.map(row).join('') : ''}</section>`;
  }).join('');

  const day = new Date().setHours(0, 0, 0, 0);
  const age = (t) => (t >= day ? tr('today') : t >= day - 864e5 ? tr('yesterday') : t >= day - 6 * 864e5 ? tr('thisWeek') : tr('older'));
  let last = '';
  const rest = list.filter((s) => !s.group).map((s) => {
    const head = age(s.updatedAt) === last ? '' : `<h3>${last = age(s.updatedAt)}</h3>`;
    return head + row(s);
  }).join('');
  $('#sessions').innerHTML = list.length ? `${groups}<div class="ungrouped" data-group="">${rest}</div>` : `<p class="none">${esc(q ? tr('noMatch') : tr('noChats'))}</p>`;
}

const moveToGroup = attempt(async (id, name) => {
  const typed = name?.trim().replace(/\s+/g, ' ');
  const group = typed ? groupNames().find((g) => sameName(g, typed)) ?? typed : null;
  const item = state.sessions.find((s) => s.id === id);
  if (!item || item.group === group) return;
  item.group = (await api('PATCH', `/sessions/${id}`, { group })).group;
  if (group) store.set('closedGroups', store.get('closedGroups', []).filter((g) => g !== item.group)); // show where it went
  renderSessions();
});

function sessionMenu(button) {
  closeMenu();
  const item = state.sessions.find((s) => s.id === button.dataset.id);
  const menu = document.createElement('div');
  menu.className = 'menu session-menu';
  const option = (name, label) => {
    const on = (item.group ?? '') === name;
    return `<button data-to="${esc(name)}" aria-pressed="${on}"><span>${esc(label)}</span>${on ? ICONS.check : ''}</button>`;
  };
  const names = groupNames();
  menu.innerHTML = `<button data-do="rename"><span>${esc(tr('rename'))}</span></button>
    <div class="menu-head">${esc(tr('moveTo'))}</div>
    ${names.map((name) => option(name, name)).join('')}${names.length ? option('', tr('noGroup')) : ''}
    <form><input placeholder="${esc(tr('newGroup'))}" aria-label="${esc(tr('newGroup'))}" maxlength="60" spellcheck="false"></form>
    <button class="danger" data-do="delete"><span>${esc(tr('delete'))}</span></button>`;
  document.body.append(menu);
  placeMenu(menu, button);
  menu.addEventListener('click', attempt(async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.do === 'delete' && !b.classList.contains('sure')) {
      b.classList.add('sure');
      b.firstElementChild.textContent = tr('deleteSure');
      return;
    }
    closeMenu();
    if (b.dataset.do === 'delete') await deleteSession(item.id);
    else if (b.dataset.do === 'rename') {
      // The list may have been drawn again since the menu opened
      const row = $(`#sessions [data-id="${item.id}"]`)?.closest('.session');
      if (row) renameInList(row, item.title, tr('title'), 120, (title) => renameSession(item.id, title));
    } else moveToGroup(item.id, b.dataset.to || null);
  }));
  $('form', menu).addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('input', menu).value;
    if (!name.trim()) return;
    closeMenu();
    moveToGroup(item.id, name);
  });
  $('button', menu).focus();
}

async function renameSession(id, title) {
  const renamed = await api('PATCH', `/sessions/${id}`, { title });
  const listed = state.sessions.find((s) => s.id === id);
  if (listed) listed.title = renamed.title;
  if (state.session?.id === id) { state.session.title = renamed.title; renderMain(); }
}

async function deleteSession(id) {
  await api('DELETE', `/sessions/${id}`);
  localStorage.removeItem(`scroll:${id}`);
  localStorage.removeItem(`open:${id}`);
  if (state.session?.id === id) actions.new();
}

/** Renames a group, or takes it apart when `to` is null. */
async function changeGroup(from, to) {
  const target = to && (groupNames().find((g) => g !== from && sameName(g, to)) ?? to);
  const { group } = await api('POST', '/groups', { from, to: target });
  for (const s of state.sessions) if (s.group === from) s.group = group;
  const closed = store.get('closedGroups', []);
  if (closed.includes(from)) store.set('closedGroups', [...closed.filter((g) => g !== from), ...(group ? [group] : [])]);
}

/** Turns a row of the list into a text field. Enter or leaving it saves, Escape does not. */
function renameInList(row, value, label, maxLength, save, redraw = renderSessions) {
  const input = document.createElement('input');
  Object.assign(input, { className: 'rename', value, maxLength, spellcheck: false, ariaLabel: label });
  row.replaceChildren(input);
  input.focus();
  input.select();
  let done = false;
  const finish = attempt(async (keep) => {
    if (done) return;
    done = true;
    const next = input.value.trim();
    input.remove();
    try { if (keep && next && next !== value) await save(next); } finally { redraw(); }
  });
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter' && !e.isComposing) finish(true);
    if (e.key === 'Escape') finish(false);
  });
}

// Chats can also be dragged into a group, or out of one
const chatList = $('#sessions');
const dropZone = (e) => (state.dragging ? e.target.closest?.('[data-group]') : null);
const markDrop = (zone) => chatList.querySelectorAll('[data-group]').forEach((el) => el.classList.toggle('drop', el === zone));
chatList.addEventListener('dragstart', (e) => {
  const link = e.target.closest?.('.session a');
  if (!link) return;
  state.dragging = link.hash.slice(1);
  e.dataTransfer.effectAllowed = 'move';
});
chatList.addEventListener('dragover', (e) => {
  const zone = dropZone(e);
  markDrop(zone);
  if (zone) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }
});
chatList.addEventListener('dragleave', (e) => { if (!chatList.contains(e.relatedTarget)) markDrop(null); });
chatList.addEventListener('drop', (e) => {
  const zone = dropZone(e);
  if (!zone) return;
  e.preventDefault();
  const id = state.dragging;
  state.dragging = null;
  moveToGroup(id, zone.dataset.group || null);
});
chatList.addEventListener('dragend', () => { state.dragging = null; markDrop(null); renderSessions(); });

// ---------- Status and limits ----------
const HIGH = 80, NEARLY_FULL = 95;
/** The limits of a provider as they are now; one whose time has passed has started over. */
const windowsOf = (id) => (state.limits[id]?.windows ?? []).map((w) => (w.resetsAt && w.resetsAt <= Date.now() ? { ...w, used: 0, resetsAt: null } : w))
  .sort((a, b) => a.minutes - b.minutes);
const limitName = ({ minutes, scope }) => (minutes === 10080 ? tr('limitWeek') : minutes % 1440 ? tr('limitHours', { n: Math.round(minutes / 60) }) : tr('limitDays', { n: minutes / 1440 })) + (scope ? ` (${scope})` : '');
const meter = (used) => `<span class="meter${used >= NEARLY_FULL ? ' full' : used >= HIGH ? ' high' : ''}"><i style="width:${used}%"></i></span>`;
const clock = (t) => new Intl.DateTimeFormat(lang, {
  ...(new Date(t).toDateString() !== new Date().toDateString() && { weekday: 'long', day: 'numeric', month: 'long' }), hour: 'numeric', minute: '2-digit',
}).format(t);

function renderAccounts() {
  $('#accounts').innerHTML = Object.entries(PROVIDER).map(([id, name]) => {
    const p = state.providers?.[id];
    const windows = windowsOf(id);
    const fullest = Math.max(...windows.map((w) => w.used));
    const title = [p?.ready ? tr('connected') : problem(id), ...windows.map((w) => `${limitName(w)}: ${tr('limitUsed', { n: w.used })}`)].join('\n');
    return `<span class="account${p && !p.ready ? ' off' : ''}" title="${esc(title)}"><span class="dot ${p?.ready ? id : ''}"></span>${name}${p?.ready && windows.length ? meter(fullest) : ''}</span>`;
  }).join('');
  $('#accounts').ariaLabel = `${tr('status')}: ${Object.values(PROVIDER).join(', ')}`;
}

/** A line above the question box when a limit of a model in use is nearly reached. */
function renderLimitHint() {
  const el = $('#limit-hint');
  const seen = store.get('limitSeen', {});
  const [warning] = [...new Set([state.choice.provider, sideChoice().provider])].flatMap((id) => windowsOf(id).map((w) => {
    const window = `${id} ${w.minutes} ${w.scope ?? ''}`;
    // Said again at the next step, and after the limit has started over
    return { ...w, id, window, key: `${w.used >= 100 ? 100 : w.used >= NEARLY_FULL ? NEARLY_FULL : HIGH} ${Math.round((w.resetsAt ?? 0) / 36e5)}` };
  })).filter((w) => w.used >= HIGH && seen[w.window] !== w.key).sort((a, b) => b.used - a.used);
  el.hidden = !warning;
  if (!warning) return;
  Object.assign(el.dataset, { window: warning.window, key: warning.key });
  const text = tr(warning.used >= 100 ? 'limitFull' : 'limitWarn', { name: PROVIDER[warning.id], limit: limitName(warning), n: warning.used });
  el.innerHTML = `<span>${esc(text)}${warning.resetsAt ? ` ${esc(tr('resets', { time: clock(warning.resetsAt) }))}` : ''}</span><button data-act="status">${esc(tr('limits'))}</button>
    <button class="icon-btn" data-act="close-limit-hint" aria-label="${esc(tr('close'))}">${ICONS.close}</button>`;
}

function renderStatus() {
  const dialog = $('#status');
  if (!dialog.open) return;
  const refreshing = $('[data-act="refresh-limits"]', dialog) === document.activeElement;
  const updated = Math.max(...Object.values(state.limits).map((l) => l.at));
  dialog.innerHTML = `<header><h2>${esc(tr('status'))}</h2><button class="icon-btn" data-act="close-status" aria-label="${esc(tr('close'))}">${ICONS.close}</button></header>
    <div>${Object.entries(PROVIDER).map(([id, name]) => {
    const p = state.providers?.[id];
    const windows = windowsOf(id);
    return `<section class="provider"><h3><span class="dot ${p?.ready ? id : ''}"></span>${name}<small>${esc(p?.ready ? tr('connected') : problem(id))}</small></h3>
      ${!p?.ready ? '' : windows.map((w) => `<div class="limit"><span><b>${esc(limitName(w))}</b><span>${esc(tr('limitUsed', { n: w.used }))}</span></span>${meter(w.used)}
        ${w.resetsAt ? `<small>${esc(tr('resets', { time: clock(w.resetsAt) }))}</small>` : ''}</div>`).join('') || `<p>${esc(tr('noLimits'))}</p>`}</section>`;
  }).join('')}</div>
    <div class="status-foot"><span>${updated > 0 ? esc(tr('updated', { time: clock(updated) })) : ''}</span><button class="text-btn" data-act="refresh-limits">${esc(tr('refresh'))}</button></div>`;
  if (refreshing) $('[data-act="refresh-limits"]', dialog).focus();
}

function showLimits(limits) {
  state.limits = limits;
  renderAccounts(); renderLimitHint(); renderStatus();
}
async function loadLimits() { showLimits(await api('GET', '/limits')); }
async function showStatus() {
  $('#status').showModal();
  renderStatus();
  await loadLimits();
}
// Claude Code or Codex may have been used elsewhere in the meantime
document.addEventListener('visibilitychange', () => {
  const oldest = Math.min(...Object.values(state.limits).map((l) => l.at));
  if (!document.hidden && Date.now() - oldest > 3e5) loadLimits().catch(() => {});
});

// ---------- Bringing chats over from Claude Code and Codex ----------
/** With a folder, the list starts with the chats from there. */
async function showImports(folder = '') {
  const dialog = $('#imports');
  dialog.innerHTML = `<header><h2>${esc(tr('importTitle'))}</h2><button class="icon-btn" data-act="close-imports" aria-label="${esc(tr('close'))}">${ICONS.close}</button></header>
    <p>${esc(tr('importHint'))}</p>
    <label class="search">${ICONS.search}<input type="search" placeholder="${esc(tr('importSearch'))}" aria-label="${esc(tr('importSearch'))}"></label>
    <div class="import-list"><p class="none">${esc(tr('importLoading'))}</p></div>`;
  $('input', dialog).value = folder;
  dialog.showModal();
  let items;
  try { items = await api('GET', '/imports'); } catch (err) { dialog.close(); throw err; }
  const input = $('input', dialog);
  const draw = () => {
    const q = input.value.trim().toLocaleLowerCase(lang);
    const date = new Intl.DateTimeFormat(lang, { dateStyle: 'medium' });
    $('.import-list', dialog).innerHTML = items
      .filter((i) => (folder && input.value === folder ? inFolder(i, folder) : `${i.title} ${i.folder ?? ''} ${PROVIDER[i.provider]}`.toLocaleLowerCase(lang).includes(q)))
      .map((i) => `<button data-act="import" data-id="${i.id}"><span class="dot ${i.provider}"></span><span class="import-title">${esc(i.title)}</span>
        <small title="${esc(i.folder ?? '')}">${esc([i.folder && baseName(i.folder), date.format(i.updatedAt), i.imported && tr('importDone')].filter(Boolean).join(' · '))}</small></button>`)
      .join('') || `<p class="none">${esc(items.length ? tr('noMatch') : tr('importNone'))}</p>`;
  };
  input.addEventListener('input', draw);
  draw();
}

// ---------- State ----------
function adopt(session) {
  state.session = session;
  renderMain();
  renderPanel();
  renderSessions();
}

const loadSession = attempt(async (id) => {
  hideAsker();
  if (!id) {
    Object.assign(state, { session: null, open: null, folder: null, web: false, progress: store.get('progress', true), terminal: 'off', folderHint: null });
    refreshComposers();
    renderMain(); renderPanel(); renderSessions();
    if (matchMedia('(hover: hover)').matches) mainComposer.input.focus();
    return;
  }
  let session;
  try { session = await api('GET', `/sessions/${id}`); } catch (err) { history.replaceState(null, '', '/'); loadSession(null); throw err; }
  if (location.hash.slice(1) !== id) return;
  const fresh = state.session?.id !== id;
  if (fresh) {
    $('#thread').innerHTML = '';
    state.open = store.get(`open:${id}`, null);
    state.sideChoice = null;
    state.stepsOpen = false;
    state.folderHint = null;
    state.choice = normalizeChoice({ provider: session.provider, model: session.model, effort: session.effort ?? '' });
  }
  store.set('last', id);
  adopt(session);
  if (fresh) refreshComposers();
  document.body.classList.remove('drawer');
  if (fresh) {
    await document.fonts.ready;
    $('#scroll').scrollTop = store.get(`scroll:${id}`, 0);
    renderMargin();
  }
});

const refreshSessions = attempt(async () => { state.sessions = await api('GET', '/sessions'); renderSessions(); });

let frame = 0;
const dirty = new Set();
function scheduleAnswer(messageId) {
  dirty.add(messageId);
  frame ||= requestAnimationFrame(() => {
    frame = 0;
    for (const id of dirty) {
      const el = $(`.msg[data-id="${id}"]`);
      const thread = Object.values(state.session?.threads ?? {}).find((t) => t.messages.some((m) => m.id === id));
      if (el && thread) renderAnswer(el, thread.messages.find((m) => m.id === id), thread.messages.at(-1).id === id);
    }
    dirty.clear();
    renderMargin();
    mainRail.draw();
    panelRail.draw();
  });
}

function connect() {
  const events = new EventSource('/api/events');
  let opened = false;
  events.onopen = () => {
    // After a reconnect, fetch whatever was missed
    if (opened) { refreshSessions(); if (state.session) loadSession(state.session.id); }
    opened = true;
  };
  events.onmessage = ({ data }) => {
    const e = JSON.parse(data);
    if (e.type === 'sessions') return refreshSessions();
    if (e.type === 'limits') return showLimits(e.limits);
    if (e.sessionId !== state.session?.id) {
      if (e.commands?.at(-1)?.status === 'waiting') toast(tr('approveElsewhere', { title: state.sessions.find((s) => s.id === e.sessionId)?.title ?? '' }));
      return;
    }
    if (e.type === 'progress') {
      if (state.session.progress?.working && !e.progress.working && (e.failed || !e.progress.steps.length)) toast(tr(e.failed ? 'stepsFailed' : 'noSteps'));
      state.session.progress = e.progress;
      keepReadingPlace(() => { renderProgressButton(); renderSteps(); renderMargin(); });
      refreshComposers();
      return;
    }
    const thread = state.session.threads[e.threadId];
    const i = thread?.messages.findIndex((m) => m.id === e.messageId) ?? -1;
    if (i < 0) return;
    const m = thread.messages[i];
    if (e.type === 'delta') {
      if (e.at > m.text.length) return loadSession(state.session.id);
      if (e.at < m.text.length) return; // already included in what we fetched
      m.text += e.text;
      return scheduleAnswer(m.id);
    }
    if (e.type === 'activity') { Object.assign(m, { files: e.files, searches: e.searches, commands: e.commands }); renderApproval(); return scheduleAnswer(m.id); }
    thread.messages[i] = e.message;
    if (e.progress) { state.session.progress = e.progress; refreshComposers(); }
    renderMain();
    renderPanel();
  };
}

// ---------- Actions ----------
function confirmed(button) {
  if (button.classList.contains('sure')) return true;
  button.classList.add('sure');
  button.textContent = tr('delete');
  setTimeout(() => { if (button.isConnected) { button.classList.remove('sure'); button.innerHTML = ICONS.trash; } }, 3000);
  return false;
}

const findMessage = (el) => {
  const id = el.closest('.msg').dataset.id;
  return Object.values(state.session.threads).flatMap((t) => t.messages).find((m) => m.id === id);
};

const actions = {
  new() { history.pushState(null, '', '/'); loadSession(null); document.body.classList.remove('drawer'); },
  sidebar() {
    if (innerWidth <= 860) return document.body.classList.toggle('drawer');
    keepReadingPlace(() => document.body.classList.toggle('no-sidebar'));
    store.set('noSidebar', document.body.classList.contains('no-sidebar'));
    renderMargin();
  },
  theme() {
    const root = document.documentElement;
    root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
    localStorage.theme = root.dataset.theme;
    updateWidgetTheme();
  },
  language() { setLang(lang === 'tr' ? 'en' : 'tr'); relabel(); },
  'allow-command': decide(true),
  'decline-command': decide(false),
  imports: () => showImports(),
  'folder-imports': () => showImports(state.folderHint.path),
  'close-hint'() { state.folderHint = null; renderFolderHint(); },
  status: () => showStatus(),
  'close-status'() { $('#status').close(); },
  'refresh-limits': () => loadLimits(),
  'close-limit-hint'() { store.set('limitSeen', { ...store.get('limitSeen', {}), [$('#limit-hint').dataset.window]: $('#limit-hint').dataset.key }); renderLimitHint(); },
  'close-imports'() { $('#imports').close(); },
  async import(b) {
    const list = b.closest('.import-list');
    if (list.inert) return;
    list.inert = true;
    try {
      const { id } = await api('POST', '/imports', { id: b.dataset.id });
      $('#imports').close();
      location.hash = id;
    } finally { list.inert = false; }
  },
  progress() { openSteps(!stepsShown()); },
  'renew-steps': () => setProgress('renew'),
  'show-step'(b) {
    const step = state.session.progress.steps.find((s) => s.id === b.closest('.step').dataset.step);
    if (state.stepsOpen) openSteps(false);
    $(`#thread .msg[data-id="${step.messageId}"]`)?.scrollIntoView({ block: 'start', behavior: motion() });
  },
  'rename-step'(b) {
    const row = b.closest('.step'), id = row.dataset.step;
    renameInList(row, state.session.progress.steps.find((s) => s.id === id).title, tr('stepName'), 80,
      (title) => editSteps((all) => all.map((s) => (s.id === id ? { ...s, title } : s))), renderSteps);
  },
  async 'delete-step'(b) {
    if (!confirmed(b)) return;
    const id = b.closest('.step').dataset.step;
    await editSteps((all) => all.filter((s) => s.id !== id));
  },
  notes() { openThread(state.open === 'list' ? null : 'list'); },
  'close-panel'() { openThread(null); },
  'panel-back'() { const { parent } = state.session.threads[state.open]; openThread(parent === 'main' ? 'list' : parent); },
  'show-anchor'() {
    const id = state.open, { parent } = state.session.threads[id];
    if (parent !== 'main') openThread(parent);
    showAnchor(id);
  },
  async 'delete-thread'(b) {
    if (!confirmed(b)) return;
    const { parent } = state.session.threads[state.open];
    const session = await api('DELETE', `/sessions/${state.session.id}/threads/${state.open}`);
    openThread(parent === 'main' ? null : parent);
    adopt(session);
  },
  'session-menu': (b) => sessionMenu(b),
  'toggle-group'(b) {
    const { group } = b.closest('.group').dataset;
    const closed = store.get('closedGroups', []);
    store.set('closedGroups', closed.includes(group) ? closed.filter((g) => g !== group) : [...closed, group]);
    renderSessions();
    $(`#sessions [data-group="${CSS.escape(group)}"] .group-name`)?.focus();
  },
  'rename-group'(b) {
    const { group } = b.closest('.group').dataset;
    renameInList(b.closest('.group-head'), group, tr('groupName'), 60, (name) => changeGroup(group, name));
  },
  async 'delete-group'(b) {
    if (!confirmed(b)) return;
    await changeGroup(b.closest('.group').dataset.group, null);
    renderSessions();
  },
  async retry(b) { adopt(await api('POST', `/sessions/${state.session.id}/messages/${findMessage(b).id}/retry`)); },
  async copy(b) { await navigator.clipboard.writeText(findMessage(b).text); flash(b); },
  async 'copy-code'(b) { await navigator.clipboard.writeText($('code', b.closest('.code')).textContent.trimEnd()); b.textContent = tr('copied'); setTimeout(() => { b.textContent = tr('copy'); }, 1500); },
};
function flash(b) { b.innerHTML = ICONS.check; setTimeout(() => { b.innerHTML = ICONS.copy; }, 1500); }

document.addEventListener('click', attempt(async (e) => {
  const b = e.target.closest('[data-act]');
  if (b) return actions[b.dataset.act]?.(b);
  const note = e.target.closest('.note, .list-note, mark[data-thread]');
  if (!getSelection().isCollapsed) return;
  const highlight = !note && !e.target.closest('a') && e.target.closest('mark[data-highlight]');
  if (highlight) return selectHighlight(highlight);
  if (!note) return;
  openThread(note.dataset.thread);
  if (note.matches('.list-note')) showAnchor(note.dataset.thread);
}));

$('#filter').addEventListener('input', renderSessions);
$('#title').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') e.target.blur();
  if (e.key === 'Escape') { e.target.value = state.session.title; e.target.blur(); e.stopPropagation(); }
});
$('#title').addEventListener('blur', attempt(async (e) => {
  const title = e.target.value.trim();
  if (!state.session || !title || title === state.session.title) { e.target.value = state.session?.title ?? ''; return; }
  state.session.title = (await api('PATCH', `/sessions/${state.session.id}`, { title })).title;
  document.title = `${state.session.title} · ButWhy`;
}));

let scrollTimer;
$('#scroll').addEventListener('scroll', () => {
  if (asker.contains(document.activeElement) === false) hideAsker();
  const id = state.session?.id;
  clearTimeout(scrollTimer);
  scrollTimer = setTimeout(() => { if (id && id === state.session?.id) store.set(`scroll:${id}`, $('#scroll').scrollTop); }, 200);
}, { passive: true });
new ResizeObserver(() => { syncSteps(); renderMargin(); }).observe($('#main'));
/** Shows or folds the names when the room beside the text has changed. */
function syncSteps() {
  if (!hasSteps() || stepsBeside() === $('#steps').classList.contains('beside')) return;
  state.stepsOpen = false;
  renderSteps();
}

const setPanelWidth = (w) => {
  const width = Math.round(Math.max(340, Math.min(w, innerWidth * 0.6)));
  document.documentElement.style.setProperty('--panel', `${width}px`);
  store.set('panel', width);
};
setPanelWidth(store.get('panel', 460));
const resizer = $('#resizer');
resizer.addEventListener('pointerdown', (e) => {
  resizer.setPointerCapture(e.pointerId);
  const move = (ev) => setPanelWidth(innerWidth - ev.clientX);
  resizer.addEventListener('pointermove', move);
  resizer.addEventListener('lostpointercapture', () => resizer.removeEventListener('pointermove', move), { once: true });
});
resizer.addEventListener('keydown', (e) => {
  const step = { ArrowLeft: 24, ArrowRight: -24 }[e.key];
  if (step) { e.preventDefault(); setPanelWidth($('#panel').offsetWidth + step); }
});

addEventListener('hashchange', () => loadSession(location.hash.slice(1) || null));
addEventListener('popstate', () => { if (!location.hash) loadSession(null); });
document.body.classList.toggle('no-sidebar', store.get('noSidebar', false));

/** Writes every label in the current language; also runs when the language changes. */
function relabel() {
  document.documentElement.lang = lang;
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = tr(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-label]')) { el.ariaLabel = tr(el.dataset.i18nLabel); if (el.matches('.icon-btn')) el.title = el.ariaLabel; }
  for (const el of document.querySelectorAll('[data-i18n-placeholder]')) el.placeholder = tr(el.dataset.i18nPlaceholder);
  for (const el of document.querySelectorAll('[data-act="copy-code"]')) el.textContent = tr('copy');
  document.querySelectorAll('.foot').forEach((el) => { delete el._key; });
  $('[data-act="language"]').textContent = lang === 'tr' ? 'EN' : 'TR';
  delete $('#panel').dataset.view;
  renderMain(); renderPanel(); renderSessions(); renderAccounts(); refreshComposers(); renderStatus();
}

// ---------- Start ----------
relabel();
connect();
attempt(showVersion)();
await refreshSessions();
const last = store.get('last', null);
if (!location.hash && state.sessions.some((s) => s.id === last)) history.replaceState(null, '', `#${last}`);
await loadSession(location.hash.slice(1) || null);
state.providers = await api('GET', '/providers').catch((err) => { toast(err.message); return null; });
state.choice = normalizeChoice(state.choice);
renderAccounts();
refreshComposers();
loadLimits().catch(() => {}); // only for show
