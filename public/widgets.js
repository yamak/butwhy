import { tr } from '/i18n.js';

const frames = new Map(); // iframe -> html
const theme = () => document.documentElement.dataset.theme;

addEventListener('message', (e) => {
  for (const [frame, html] of frames) {
    if (!frame.isConnected) { frames.delete(frame); continue; }
    if (frame.contentWindow !== e.source) continue;
    // The sandboxed page has no origin of its own, so '*' is the only possible target
    if (e.data.ready) frame.contentWindow.postMessage({ html, theme: theme() }, '*');
    if (Number.isFinite(e.data.height)) frame.style.height = `${Math.min(Math.max(e.data.height, 60), 900)}px`;
  }
});

export function updateWidgetTheme() {
  for (const frame of frames.keys()) frame.contentWindow?.postMessage({ theme: theme() }, '*');
}

/** Fills el with the running widget, or with a placeholder while its code is still arriving. */
export function mountWidget(el, html, ready) {
  el.innerHTML = '<div class="widget" data-skip></div>';
  const box = el.firstChild;
  if (!ready) {
    box.innerHTML = '<p class="widget-wait"><span class="thinking"></span></p>';
    box.querySelector('span').textContent = tr('widgetWait');
    return;
  }
  const frame = document.createElement('iframe');
  frame.sandbox = 'allow-scripts';
  frame.src = '/widget.html';
  frame.title = tr('widget');
  const restart = document.createElement('button');
  restart.className = 'widget-restart';
  restart.dataset.i18n = 'restart';
  restart.textContent = tr('restart');
  restart.addEventListener('click', () => { frame.src = '/widget.html'; });
  frames.set(frame, html);
  box.append(frame, restart);
}
