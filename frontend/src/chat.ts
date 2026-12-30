import { setupDictation } from './dictation';
import { parseProposal } from './chat-edits';
import { AskChat, CancelChat, ChatAgents, OllamaModels } from '../wailsjs/go/main/App';
import { mountClippy } from './clippy';
import './chat.css';

type Page = { tab: object; title: string; kind: 'markdown' | 'html' | 'sql'; text(): string;
  review?(source: string, next: string): Promise<'stale' | 'cancel' | 'applied'>;
};
type Turn = { model: string; question: string; answer: string };
type Thread = { turns: Turn[]; draft: string; request: string; error: string; proposal?: ReturnType<typeof parseProposal> };

export function createChat(host: HTMLElement) {
  const button = document.createElement('button');
  button.className = 'btn chat-launch';
  button.textContent = 'AI chat';
  mountClippy(button);
  button.title = 'Ask about this page';
  button.hidden = true;
  button.setAttribute('aria-controls', 'page-chat');
  button.setAttribute('aria-expanded', 'false');
  const panel = document.createElement('section');
  panel.id = 'page-chat';
  panel.hidden = true;
  panel.setAttribute('aria-label', 'Page chat');
  panel.innerHTML = `
    <header><strong>Page chat</strong><select aria-label="AI agent"></select>
      <button class="btn clear">Clear</button><button class="btn close" aria-label="Close chat">×</button>
      <select class="model" aria-label="Ollama model" hidden></select>
    </header>
    <div class="chat-page"></div>
    <div class="chat-log" role="log" aria-label="Conversation"></div>
    <div class="chat-status" role="status"></div>
    <small></small>
    <footer><textarea rows="2" maxlength="4000" placeholder="Ask about this page…" aria-label="Question"></textarea>
      <button class="btn dictate"></button><button class="btn pri send">Send</button></footer>`;
  host.append(button, panel);
  const agent = panel.querySelector('select')!;
  const model = panel.querySelector<HTMLSelectElement>('.model')!;
  const selectedModels = new WeakMap<object, string>();
  let defaultModel = '';
  let modelStatus = '';
  let opening = 0;
  const input = panel.querySelector('textarea')!;
  const send = panel.querySelector<HTMLButtonElement>('.send')!;
  const clear = panel.querySelector<HTMLButtonElement>('.clear')!;
  const log = panel.querySelector<HTMLElement>('.chat-log')!;
  const status = panel.querySelector<HTMLElement>('.chat-status')!;
  const threads = new WeakMap<object, Map<string, Thread>>();
  let page: Page | undefined;
  let thread: Thread | undefined;
  let nextRequest = 0;
  const preferred = new WeakMap<object, string>();
  let loadError = '';

  const mic = panel.querySelector<HTMLButtonElement>('.dictate')!;
  mic.hidden = !navigator.userAgent.includes('Linux');
  setupDictation(mic, () => {
    const draft = thread;
    const start = input.selectionStart;
    const end = input.selectionEnd;
    return text => {
      if (panel.hidden || !draft || thread !== draft || input.disabled) return 'The chat is no longer available.';
      if (input.value.length + text.length - (end - start) > input.maxLength) return 'Shorten the text to fit the 4,000 character limit.';
      input.setRangeText(text, start, end, 'end');
      input.dispatchEvent(new Event('input'));
      requestAnimationFrame(() => input.focus());
      return undefined;
    };
  });

  function message(label: string, body: string) {
    const name = document.createElement('strong');
    name.textContent = label;
    const text = document.createElement('div');
    text.textContent = body;
    log.append(name, text);
  }

  function render() {
    if (!page || panel.hidden) return;
    panel.querySelector('.chat-page')!.textContent = page.title;
    const content = page.kind === 'sql' ? 'the query (without results)' : 'this page including unsaved edits';
    const destination = agent.value === 'Ollama' ? 'Ollama on your LAN'
      : agent.value === 'Codex' ? 'OpenAI using your ChatGPT plan' : 'Anthropic';
    panel.querySelector('small')!.textContent = agent.value
      ? `Sends ${content} and recent chat to ${destination}.` : '';
    log.replaceChildren();
    for (const turn of thread?.turns ?? []) {
      message('You', turn.question);
      message(turn.model || agent.value, turn.answer);
    }
    const busy = !!thread?.request;
    if (thread?.proposal && page.kind === 'markdown' && page.review) {
      const chat = thread;
      const proposal = thread.proposal;
      const review = page.review;
      const button = document.createElement('button');
      button.className = 'btn pri';
      button.textContent = 'Review changes';
      button.onclick = async () => {
        button.disabled = true;
        try {
          const result = await review(proposal.source, proposal.next);
          if (result === 'cancel') return;
          chat.proposal = undefined;
          chat.turns[chat.turns.length - 1].answer += result === 'applied'
            ? '\nChanges applied.' : '\nChanges skipped. Check the page and ask again.';
        } catch (error) {
          chat.error = String(error);
        } finally {
          if (thread === chat) render();
        }
      };
      log.append(button);
    }
    input.value = thread?.draft ?? '';
    if (busy) message('You', input.value);
    if (!log.childElementCount && thread) log.textContent = page.kind === 'markdown' ? 'Ask a question or request an edit. Review changes before applying them.' : 'Ask a question to start a conversation about this page.';
    model.hidden = agent.value !== 'Ollama';
    model.disabled = busy || !defaultModel;
    const needsModel = !model.hidden && !model.value;
    status.textContent = busy ? (model.value && !model.hidden ? model.value : agent.value) + ' is thinking…'
      : needsModel ? modelStatus : thread?.error || loadError;
    log.scrollTop = log.scrollHeight;
    mic.disabled = input.disabled = !thread || busy;
    if (busy) input.value = '';
    send.textContent = busy ? 'Stop' : 'Send';
    send.disabled = !thread || (!busy && (needsModel || !input.value.trim()));
    agent.disabled = !thread || busy;
    clear.disabled = !thread || busy;
  }

  function selectThread() {
    thread = undefined;
    if (page && agent.options.length) {
      agent.value = preferred.get(page.tab) ?? 'Ollama';
      if (!agent.value) agent.selectedIndex = 0;
      model.value = selectedModels.get(page.tab) ?? defaultModel;
      if (!model.value) model.selectedIndex = 0;
      let chats = threads.get(page.tab);
      if (!chats) threads.set(page.tab, chats = new Map());
      thread = chats.get(agent.value);
      if (!thread) {
        thread = { turns: [], draft: '', request: '', error: '' };
        chats.set(agent.value, thread);
      }
    }
    render();
  }

  function close() {
    panel.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    if (!button.hidden) button.focus();
  }
  button.onclick = async () => {
    if (!panel.hidden) return close();
    panel.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    const current = ++opening;
    defaultModel = '';
    modelStatus = 'Checking installed models…';
    model.replaceChildren(new Option('Loading models…', ''));
    loadError = 'Checking installed agents…';
    agent.replaceChildren();
    selectThread();
    try {
      const names = await ChatAgents();
      if (current !== opening) return;
      agent.replaceChildren(...names.map(name => new Option(name === 'Codex' ? 'OpenAI (Codex)' : name, name)));
      loadError = '';
    } catch {
      if (current !== opening) return;
      loadError = 'Could not check installed agents. Reopen chat to try again.';
    }
    selectThread();
    if (!panel.hidden) input.focus();
    if (!agent.options.length) return;
    try {
      const list = await OllamaModels();
      if (current !== opening) return;
      defaultModel = list.default;
      model.replaceChildren(new Option('Choose an installed model', ''), ...list.names.map(name => new Option(name, name)));
      model.options[0].disabled = true;
      modelStatus = 'Choose an installed model to send your message.';
    } catch (error) {
      if (current !== opening) return;
      model.replaceChildren(new Option('Models unavailable', ''));
      modelStatus = String(error);
    }
    selectThread();
  };
  model.onchange = () => {
    if (page) selectedModels.set(page.tab, model.value);
    if (thread) thread.error = '';
    render();
  };
  agent.onchange = () => { if (page) preferred.set(page.tab, agent.value); selectThread(); input.focus(); };
  panel.querySelector<HTMLButtonElement>('.close')!.onclick = close;
  panel.onkeydown = e => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
  };
  clear.onclick = () => {
    if (!thread) return;
    thread.proposal = undefined;
    thread.turns = [];
    thread.draft = thread.error = '';
    render();
    input.focus();
  };
  input.oninput = () => {
    if (thread) thread.draft = input.value;
    send.disabled = !input.value.trim() || (!model.hidden && !model.value);
  };
  input.onkeydown = e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send.click();
    }
  };
  send.onclick = async () => {
    if (!page || !thread) return;
    const chat = thread;
    if (chat.request) {
      await CancelChat(chat.request);
      return;
    }
    const question = chat.draft.trim();
    const chosenModel = agent.value === 'Ollama' ? model.value : '';
    if (!question || (agent.value === 'Ollama' && !chosenModel)) return;
    const history = chat.turns.slice(-6)
      .map(turn => 'User: ' + turn.question + '\nAssistant: ' + turn.answer).join('\n').slice(-15000);
    const source = page.text();
    const kind = page.kind;
    chat.proposal = undefined;
    chat.request = String(++nextRequest);
    chat.error = '';
    render();
    try {
      const answer = await AskChat(chat.request, agent.value, chosenModel, kind, source, history, question);
      if (kind === 'markdown') chat.proposal = parseProposal(source, answer);
      chat.turns.push({ model: chosenModel, question, answer: chat.proposal?.summary ?? answer });
      chat.draft = '';
    } catch (error) {
      chat.error = String(error);
    } finally {
      chat.request = '';
      if (thread === chat && !panel.hidden) {
        render();
        if (panel.contains(document.activeElement) || document.activeElement === document.body) input.focus();
      }
    }
  };

  return {
    show(next?: Page) {
      const changed = next?.tab !== page?.tab || next?.title !== page?.title;
      page = next;
      button.hidden = !next;
      if (!next) close();
      if (changed) selectThread();
    },
    discard(tab: object) {
      for (const chat of threads.get(tab)?.values() ?? []) {
        if (chat.request) void CancelChat(chat.request);
      }
      threads.delete(tab);
    },
  };
}
