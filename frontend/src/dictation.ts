import { voiceWave } from './voice-wave';
import { EventsOn } from '../wailsjs/runtime/runtime';
import { CancelDictation, FinishDictation, StartDictation } from '../wailsjs/go/main/App';

type Insert = (text: string) => string | void;

export function setupDictation(button: HTMLButtonElement, target: () => Insert | undefined) {
  if (navigator.userAgent.includes('Windows')) return;
  button.title = 'Dictate locally with Whisper (Ctrl+Shift+D)';
  button.setAttribute('aria-keyshortcuts', 'Control+Shift+D');
  button.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="2" aria-hidden="true"><rect x="9" y="2" width="6" height="13" rx="3"/>
    <path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8"/></svg> Dictate`;
  button.onclick = () => {
    const insert = target();
    if (insert) void dictate(insert);
  };
  window.addEventListener('keydown', e => {
    if (!e.ctrlKey || !e.shiftKey || e.altKey || e.metaKey || e.code !== 'KeyD') return;
    if (!button.getClientRects().length || button.disabled || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!e.repeat) button.click();
  }, true);
}

async function dictate(insert: Insert) {
  const dialog = document.createElement('dialog');
  dialog.className = 'dialog compact-dialog dictation';
  dialog.setAttribute('aria-label', 'Local dictation');
  dialog.innerHTML = `<h2>Local dictation</h2>
    <div role="status">Starting microphone…</div>
    <svg class="voice-wave" viewBox="0 0 320 56" preserveAspectRatio="none" aria-hidden="true">
      <line x1="0" x2="320" y1="28" y2="28" opacity=".3"/>
      <path stroke-width="3" stroke-linecap="round"/>
    </svg>
    <textarea hidden rows="5" aria-label="Edit transcript"></textarea>
    <div class="dialog-foot"><button class="btn">Cancel</button>
    <button class="btn pri" disabled>Stop</button></div>`;
  document.body.append(dialog);
  const status = dialog.querySelector('div')!;
  const input = dialog.querySelector('textarea')!;
  const [cancel, action] = Array.from(dialog.querySelectorAll('button'));
  const wave = dialog.querySelector('svg')!;
  const bars = wave.querySelector('path')!;
  const updateWave = voiceWave();
  const unsubscribe = EventsOn('dictation-peak', (peak: number) => {
    const heights = updateWave(peak);
    const start = 64 - heights.length;
    bars.setAttribute('d', heights.map((height, i) =>
      height ? `M${(start + i) * 5 + 2.5} ${28 - height}v${height * 2}` : '').join(''));
  });
  function stopWave() {
    if (wave.hasAttribute('hidden')) return;
    unsubscribe();
    wave.setAttribute('hidden', '');
  }
  let timer = 0;
  let closing = false;
  let pending = true;
  function fail(error: unknown) {
    stopWave();
    status.textContent = String(error);
    action.hidden = true;
    cancel.textContent = 'Close';
    cancel.disabled = false;
    cancel.focus();
  }
  async function close() {
    if (closing) return;
    closing = true;
    stopWave();
    window.clearTimeout(timer);
    action.disabled = cancel.disabled = true;
    try {
      await started;
      if (pending) await CancelDictation();
    } catch (error) {
      closing = false;
      fail(error);
      return;
    }
    dialog.close();
    dialog.remove();
  }
  cancel.onclick = close;
  dialog.oncancel = e => { e.preventDefault(); void close(); };
  dialog.onkeydown = e => {
    if (e.ctrlKey && e.shiftKey && e.code === 'KeyD') {
      e.preventDefault();
      if (!e.repeat && input.hidden) action.click();
    }
  };
  dialog.showModal();
  const started = StartDictation().then(() => {
    if (closing) return;
    status.textContent = 'Recording… Press Ctrl+Shift+D or Stop to finish. Two-minute limit.';
    action.disabled = false;
    action.focus();
    timer = window.setTimeout(() => action.click(), 120000);
  }, error => { pending = false; fail(error); });
  action.onclick = async () => {
    stopWave();
    window.clearTimeout(timer);
    action.disabled = true;
    status.textContent = 'Transcribing on this computer…';
    try {
      const text = await FinishDictation();
      if (closing) return;
      pending = false;
      status.textContent = 'Review the text. Insert adds it without sending.';
      input.hidden = false;
      input.value = text;
      input.focus();
      action.textContent = 'Insert';
      action.disabled = false;
      input.oninput = () => { action.disabled = !input.value.trim(); };
      action.onclick = () => {
        // A newline or control key could execute a terminal command.
        const clean = input.value.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]+/g, ' ').trim();
        if (!clean) return;
        const error = insert(clean);
        if (error) { status.textContent = error; return; }
        void close();
      };
    } catch (error) {
      if (!closing) fail(error);
    }
  };
}
