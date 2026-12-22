// DOM controller owned by the React assessment page.
export function installAssistant(ctx) {
  const {
    window,
    document,
    fetch,
    URL
  } = ctx;
  /* Floating assistant, explicit preview/apply, no model-generated HTML or code. */
  (() => {
    'use strict';

    const root = document.createElement('div');
    root.className = 'assistant-root';
    root.innerHTML = `<button class="assistant-launcher" type="button" aria-label="Mở trợ lý GIS" title="Trợ lý GIS · Kéo để di chuyển" aria-expanded="false" aria-controls="assistant-window"><img src="/static/image/assistant.svg" alt="" draggable="false"></button>
      <section id="assistant-window" class="assistant-window" role="dialog" aria-label="Trợ lý GIS" hidden>
        <header class="assistant-header"><div><strong>Trợ lý GIS</strong><small>DXF và tiêu chí đánh giá</small></div><button type="button" class="assistant-close" aria-label="Thu nhỏ trợ lý">×</button></header>
        <div class="assistant-messages" role="log" aria-live="polite"></div>
        <details class="assistant-model-picker"><summary><span class="assistant-picker-summary">Nhanh - Mặc định</span></summary>
          <div class="assistant-model-card">
            <strong class="assistant-effort-heading">Mặc định</strong>
            <div class="assistant-model-label"><button type="button" class="assistant-model-trigger" aria-label="Chọn chế độ trả lời" aria-haspopup="listbox" aria-expanded="false" aria-controls="assistant-model-options"><span class="assistant-model-name">Nhanh</span></button>
              <div id="assistant-model-options" class="assistant-model-options" role="listbox" aria-label="Chế độ trả lời" hidden><button type="button" role="option" data-mode="fast" aria-selected="true">Nhanh</button><button type="button" role="option" data-mode="smart" aria-selected="false">Thông minh</button></div>
              <select class="assistant-mode" aria-label="Model" hidden><option value="fast">Nhanh</option><option value="smart">Thông minh</option></select>
            </div>
            <div class="assistant-effort-track"><div class="assistant-effort-ticks" aria-hidden="true"></div><input class="assistant-effort-slider" type="range" min="0" max="3" step="1" value="0" aria-label="Nỗ lực suy nghĩ"></div>
            <select class="assistant-effort" aria-label="Nỗ lực" hidden><option value="auto">Mặc định</option><option value="low">Thấp</option><option value="medium">Trung bình</option><option value="high">Cao</option></select>
          </div>
        </details>
        <form class="assistant-passcode-label" hidden><label for="assistant-passcode">Passcode Thông minh</label><input id="assistant-passcode" class="assistant-passcode" type="password" maxlength="128" autocomplete="off" placeholder="Passcode do quản trị cấp" required><button type="submit" class="assistant-passcode-submit">Xác nhận</button></form>
        <div class="assistant-preview" hidden></div>
        <div class="assistant-notice" role="status"></div>
        <form class="assistant-form"><label class="sr-only" for="assistant-question">Yêu cầu với trợ lý</label><textarea id="assistant-question" rows="2" maxlength="4000" placeholder="Đọc DXF, chỉnh layer hoặc đề xuất điểm cho ô đất" required></textarea><div class="assistant-actions"><div class="assistant-history-slot"></div><button type="submit">Gửi</button><button class="assistant-stop" type="button" hidden>Dừng chờ</button><button class="assistant-clear" type="button">Xóa hội thoại</button></div></form>
      </section>`;
    document.body.append(root);
    const get = selector => root.querySelector('.assistant-' + selector);
    const modelPicker = get('model-picker');
    function closeModelMenu() {
      get('model-options').hidden = true;
      get('model-trigger').setAttribute('aria-expanded', 'false');
    }
    get('actions').insertBefore(modelPicker, get('form').querySelector('[type="submit"]'));
    window.addEventListener('pointerdown', event => {
      if (!modelPicker.contains(event.target)) { modelPicker.open = false; closeModelMenu(); }
      else if (!get('model-label').contains(event.target)) closeModelMenu();
    });
    get('model-trigger').addEventListener('click', () => {
      const opening = get('model-options').hidden;
      get('model-options').hidden = !opening;
      get('model-trigger').setAttribute('aria-expanded', String(opening));
      if (opening) get('model-options').querySelector('[aria-selected="true"]').focus();
    });
    const modelOptions = [...get('model-options').querySelectorAll('[data-mode]')];
    for (const option of modelOptions) option.addEventListener('click', () => {
      get('mode').value = option.dataset.mode;
      get('mode').dispatchEvent(new Event('change'));
      closeModelMenu();
      get('model-trigger').focus();
    });
    get('model-label').addEventListener('keydown', event => {
      if (get('mode').disabled) return;
      if (event.key === 'Tab') { closeModelMenu(); return; }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const current = modelOptions.indexOf(document.activeElement);
      get('model-options').hidden = false;
      get('model-trigger').setAttribute('aria-expanded', 'true');
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? modelOptions.length - 1 : current < 0 ? Math.max(0, modelOptions.findIndex(option => option.dataset.mode === get('mode').value)) : (current + (event.key === 'ArrowDown' ? 1 : -1) + modelOptions.length) % modelOptions.length;
      modelOptions[index].focus();
    });
    modelPicker.addEventListener('toggle', () => { if (!modelPicker.open) closeModelMenu(); });
    const launcher = get('launcher'),
      panel = get('window');
    const positionKey = 'mapPredict.assistant.position.v1';
    let launcherPosition = 1,
      drag = null,
      suppressClick = false;
    try {
      const saved = localStorage.getItem(positionKey);
      if (saved !== null && Number.isFinite(Number(saved))) launcherPosition = Math.max(0, Math.min(1, Number(saved)));
    } catch {/* Position persistence is optional. */}
    function positionLauncher() {
      const margin = 12;
      const available = Math.max(0, window.innerWidth - launcher.offsetWidth - margin * 2);
      root.style.left = `${margin + available * launcherPosition}px`;
      root.style.right = 'auto';
    }
    positionLauncher();
    window.addEventListener('resize', positionLauncher);
    launcher.addEventListener('pointerdown', event => {
      if (event.button !== 0 || drag) return;
      drag = {
        id: event.pointerId,
        startX: event.clientX,
        left: root.getBoundingClientRect().left,
        moved: false
      };
      launcher.setPointerCapture(event.pointerId);
    });
    launcher.addEventListener('pointermove', event => {
      if (!drag || drag.id !== event.pointerId) return;
      const delta = event.clientX - drag.startX;
      if (Math.abs(delta) > 4) drag.moved = true;
      if (!drag.moved) return;
      const available = Math.max(0, window.innerWidth - launcher.offsetWidth - 24);
      launcherPosition = available ? Math.max(0, Math.min(1, (drag.left + delta - 12) / available)) : 0;
      positionLauncher();
    });
    function finishDrag(event) {
      if (!drag || drag.id !== event.pointerId) return;
      suppressClick = event.type === 'pointerup' && drag.moved;
      if (drag.moved) {
        try {
          localStorage.setItem(positionKey, String(launcherPosition));
        } catch {/* Optional preference. */}
      }
      drag = null;
    }
    launcher.addEventListener('pointerup', finishDrag);
    launcher.addEventListener('pointercancel', finishDrag);
    const messages = get('messages'),
      notice = get('notice'),
      preview = get('preview');
    const historyKey = 'mapPredict.assistant.history.v1';
    const conversationKey = 'mapPredict.assistant.conversation.v1';
    const revisionKey = 'mapPredict.assistant.modelRevision.v1';
    let conversation = crypto.randomUUID();
    let activeRevision = '';
    const modelRevisions = new Map();
    let startupStatus;
    let statusAvailable = false;
    try {
      conversation = localStorage.getItem(conversationKey) || conversation;
      localStorage.setItem(conversationKey, conversation);
      activeRevision = localStorage.getItem(revisionKey) || '';
    } catch {/* Storage can be disabled. */}
    const effortKey = 'mapPredict.assistant.effort.v1';
    try {
      const saved = localStorage.getItem(effortKey);
      if (['auto', 'low', 'medium', 'high'].includes(saved)) get('effort').value = saved;
    } catch {/* Chat still works without persistence. */}
    get('effort').addEventListener('change', () => {
      preferredEffort = get('effort').value;
      renderEffortPicker();
      try {
        localStorage.setItem(effortKey, get('effort').value);
      } catch {/* Optional preference. */}
    });
    let history = [],
      pending = null,
      controller = null,
      busy = false;
    let lastContext = null;
    function rotateConversation() {
      conversation = crypto.randomUUID();
      lastContext = null;
      try { localStorage.setItem(conversationKey, conversation); } catch {/* Optional persistence. */}
    }
    function bindModelRevision() {
      const revision = modelRevisions.get(get('mode').value);
      if (!revision || revision === activeRevision) return;
      rotateConversation();
      activeRevision = revision;
      try { localStorage.setItem(revisionKey, revision); } catch {/* Optional persistence. */}
    }
    const contextButton = element('button', '0%', 'assistant-context');
    contextButton.type = 'button';
    contextButton.setAttribute('aria-label', 'Ngữ cảnh, bấm để thu gọn hội thoại');
    get('actions').insertBefore(contextButton, get('history-slot'));
    function updateContext() {
      const files = snapshot();
      get('header').querySelector('small').textContent = files.scope === 'map'
        ? files.layerContext ? `Layer: ${files.layerContext.name}${files.layerContext.component ? ' / ' + files.layerContext.component : ''}` : 'Chưa chọn layer, chỉ trò chuyện'
        : 'Bảng dữ liệu đang hiển thị';
      const text = JSON.stringify(history) + JSON.stringify(files.layerContext || {}) + get('form').querySelector('textarea').value;
      const local = Math.ceil((new TextEncoder().encode(text).length + (files.csv?.size || 0)) / 3) + 1200;
      const used = lastContext?.used ?? local;
      const limit = lastContext?.limit || 30000;
      const percent = Math.min(100, Math.round(used / limit * 100));
      contextButton.textContent = percent + '%';
      contextButton.style.setProperty('--context-percent', percent + '%');
      contextButton.title = `Ngữ cảnh ước tính ${used.toLocaleString('vi-VN')}/${limit.toLocaleString('vi-VN')} token. Bấm để thu gọn hội thoại`;
      contextButton.disabled = busy || !history.length || window.assistantWorkspace.hasDraft();
    }
    let protectedModes = new Set(['smart']);
    let unavailableModes = new Map();
    let preferredEffort = get('effort').value;
    let effortModes = new Map([['fast', ['auto', 'low']], ['smart', ['auto', 'low', 'medium', 'high']]]);
    function renderEffortPicker() {
      const options = [...get('effort').options].filter(option => !option.disabled);
      const index = Math.max(0, options.findIndex(option => option.value === get('effort').value));
      const slider = get('effort-slider');
      slider.max = String(Math.max(0, options.length - 1));
      slider.value = String(index);
      slider.disabled = busy || options.length < 2;
      const label = options[index]?.textContent || 'Mặc định';
      slider.setAttribute('aria-valuetext', label);
      get('effort-heading').textContent = label;
      get('picker-summary').textContent = get('mode').selectedOptions[0].textContent + ' · ' + label;
      get('model-name').textContent = get('mode').selectedOptions[0].textContent;
      for (const option of modelOptions) option.setAttribute('aria-selected', String(option.dataset.mode === get('mode').value));
      get('effort-ticks').replaceChildren(...options.map(() => element('span', '')));
    }
    get('effort-slider').addEventListener('input', () => {
      const options = [...get('effort').options].filter(option => !option.disabled);
      get('effort').value = options[Number(get('effort-slider').value)]?.value || 'auto';
      get('effort').dispatchEvent(new Event('change'));
    });
    function updateEfforts() {
      const allowed = effortModes.get(get('mode').value) || ['auto', 'low'];
      for (const option of get('effort').options) option.disabled = !allowed.includes(option.value);
      get('effort').value = allowed.includes(preferredEffort) ? preferredEffort : allowed[0] || 'auto';
      get('effort').title = allowed.includes('high') ? 'Mức độ suy nghĩ của model' : 'Model đã chọn hiện chỉ hỗ trợ Mặc định và Thấp';
      renderEffortPicker();
    }
    updateEfforts();
    let verifiedPasscode = '',
      authorizing = false;
    function updatePasscode() {
      get('passcode-label').hidden = !!verifiedPasscode || !protectedModes.has(get('mode').value) || unavailableModes.has(get('mode').value);
    }
    get('mode').addEventListener('change', () => {
      if (busy) { get('mode').value = lockedMode; return; }
      rotateConversation();
      activeRevision = modelRevisions.get(get('mode').value) || '';
      try { localStorage.setItem(revisionKey, activeRevision); } catch {/* Optional persistence. */}
      updateEfforts();
      updatePasscode();
      get('passcode').value = '';
      notice.textContent = unavailableModes.get(get('mode').value) || '';
    });
    get('passcode-label').addEventListener('submit', async event => {
      event.preventDefault();
      if (authorizing) return;
      const value = get('passcode').value;
      if (!value) {
        get('passcode').focus();
        return;
      }
      authorizing = true;
      get('passcode-submit').disabled = true;
      const form = new FormData();
      form.append('mode', get('mode').value);
      form.append('passcode', value);
      try {
        const result = await request('authorize', form);
        if (!result.authorized) throw new Error('Chưa xác thực được passcode');
        verifiedPasscode = value;
        get('passcode').value = '';
        updatePasscode();
        notice.textContent = 'Đã xác thực Thông minh';
        if (get('mode').value === 'smart') questionInput.focus();
      } catch (error) {
        notice.textContent = error.message;
      } finally {
        authorizing = false;
        get('passcode-submit').disabled = false;
      }
    });
    get('passcode').addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      if (!event.repeat && !authorizing) get('passcode-label').requestSubmit();
    });
    try {
      history = JSON.parse(localStorage.getItem(historyKey) || '[]').filter(item => item && ['user', 'assistant'].includes(item.role) && typeof item.content === 'string').slice(-20);
    } catch {
      history = [];
    }
    function element(tag, text, className) {
      const node = document.createElement(tag);
      node.textContent = text;
      if (className) node.className = className;
      return node;
    }
    function message(role, text, save = true, sources = []) {
      const item = element('div', '', 'assistant-message ' + role);
      item.append(element('strong', role === 'user' ? 'Bạn' : 'Trợ lý'), element('p', text));
      messages.append(item);
      while (messages.children.length > 20) messages.firstElementChild.remove();
      messages.scrollTop = messages.scrollHeight;
      if (save) {
        history = [...history, {
          role,
          content: text,
          sources
        }].slice(-20);
        try {
          localStorage.setItem(historyKey, JSON.stringify(history));
        } catch {/* Chat still works without persistence. */}
      }
      updateContext();
      return item;
    }
    history.forEach(item => showSources(message(item.role, item.content, false), Array.isArray(item.sources) ? item.sources : []));
    if (!history.length) message('assistant', 'Tôi làm việc với dữ liệu của tab đang mở\nTab dự đoán dùng CSV hoặc tạo bảng mới, tab bản đồ dùng DXF đã nạp và đang bật hiển thị', false);
    const historyBar = document.querySelector('.assistant-history-bar');
    if (historyBar) get('history-slot').append(historyBar);
    launcher.addEventListener('click', () => {
      if (suppressClick) {
        suppressClick = false;
        return;
      }
      panel.hidden = !panel.hidden;
      launcher.setAttribute('aria-expanded', String(!panel.hidden));
      if (!panel.hidden) {
        get('form').querySelector('textarea').focus();
      }
    });
    get('close').addEventListener('click', () => {
      panel.hidden = true;
      launcher.setAttribute('aria-expanded', 'false');
      launcher.focus();
    });
    window.addEventListener('assistant-open', () => {
      panel.hidden = false;
      launcher.setAttribute('aria-expanded', 'true');
      lastContext = null;
      updateContext();
      get('form').querySelector('textarea').focus();
    });
    panel.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      if (!get('model-options').hidden) {
        closeModelMenu();
        get('model-trigger').focus();
      } else if (modelPicker.open) {
        modelPicker.open = false;
        modelPicker.querySelector('summary').focus();
      } else get('close').click();
    });
    const questionInput = get('form').querySelector('textarea');
    questionInput.title = 'Enter để gửi, Shift + Enter để xuống dòng';
    questionInput.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      if (!event.repeat && !busy && !window.assistantWorkspace.hasDraft()) get('form').requestSubmit();
    });
    document.addEventListener('fullscreenchange', () => (document.fullscreenElement || document.body).append(root));
    function snapshot() {
      return window.assistantWorkspace.context();
    }
    function sameFiles(before) {
      const current = snapshot();
      return current.scope === before.scope && current.csv === before.csv && current.version === before.version && current.resources.length === before.resources.length && current.resources.every((item, index) => item.id === before.resources[index].id && item.file === before.resources[index].file);
    }
    const resourceCache = new WeakMap(),
      formSources = new WeakMap(),
      compressedFiles = new WeakMap();
    let gzipSupported = false;
    async function uploadFile(file) {
      if (!gzipSupported || typeof CompressionStream !== 'function' || !file.stream || file.size < 512 * 1024 || file.size > 12 * 1024 * 1024) return {
        file,
        encoding: 'identity'
      };
      if (!compressedFiles.has(file)) compressedFiles.set(file, (async () => {
        try {
          const compressed = await new Response(file.stream().pipeThrough(new CompressionStream('gzip'))).blob();
          if (compressed.size < file.size * 0.9) return {
            file: compressed,
            encoding: 'gzip'
          };
        } catch {/* Raw upload remains compatible when compression is unavailable. */}
        return {
          file,
          encoding: 'identity'
        };
      })());
      return compressedFiles.get(file);
    }
    async function formData(files, signal) {
      const form = new FormData();
      const references = [],
        encodings = [];
      for (const item of files.resources) {
        const cached = resourceCache.get(item.file);
        if (cached?.source_id === item.id && cached.until > Date.now() + 30000) {
          references.push(cached.token);
          encodings.push('identity');
          continue;
        }
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const upload = await uploadFile(item.file);
        form.append('dxf', upload.file, item.file.name);
        references.push(null);
        encodings.push(upload.encoding);
      }
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      form.append('scope', files.scope);
      if (files.inspector) {
        form.append('inspector', 'true');
        if (files.layerContext) form.append('layer_context', JSON.stringify(files.layerContext));
      }
      if (files.scope === 'map') {
        form.append('resource_ids', JSON.stringify(files.resources.map(item => item.id)));
        form.append('resource_tokens', JSON.stringify(references));
        form.append('resource_encodings', JSON.stringify(encodings));
      }
      if (files.csv) form.append('csv', files.csv);
      formSources.set(form, files);
      return form;
    }
    async function request(action, form, signal, retry = true) {
      if (!form.has('conversation')) form.set('conversation', conversation);
      const revision = modelRevisions.get(form.get('mode'));
      if (action === 'preview' && revision && !form.has('model_revision')) form.set('model_revision', revision);
      let result = await fetch('/api/v1/assistant/' + action, {
        method: 'POST',
        headers: action === 'preview' ? { Prefer: 'respond-async' } : {},
        body: form,
        signal
      });
      let payload;
      try { payload = await result.json(); }
      catch (error) {
        if (error.name === 'AbortError') throw error;
        throw new Error(`Máy chủ AI chưa trả lời được hoặc đã quá thời gian chờ (HTTP ${result.status || 0}). Hãy thử lại sau, dữ liệu chưa thay đổi`);
      }
      const pollDeadline = Date.now() + 350000;
      while (result.status === 202 && payload.data?.state === 'pending') {
        const identifier = payload.data.job_id;
        if (typeof identifier !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(identifier)) throw new Error('Mã yêu cầu AI không hợp lệ');
        if (Date.now() >= pollDeadline) throw new Error('Đã hết thời gian chờ AI, dữ liệu chưa thay đổi');
        await new Promise((resolve, reject) => {
          if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
          const abort = () => { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')); };
          const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, 1500);
          signal?.addEventListener('abort', abort, { once: true });
        });
        result = await fetch('/api/v1/assistant/jobs/' + identifier, { signal, cache: 'no-store' });
        try { payload = await result.json(); }
        catch (error) {
          if (error.name === 'AbortError') throw error;
          throw new Error(`Máy chủ AI chưa trả lời được (HTTP ${result.status || 0}), dữ liệu chưa thay đổi`);
        }
      }
      const files = formSources.get(form);
      for (const cached of payload.data?.resource_cache || payload.resource_cache || []) {
        const item = files?.resources.find(item => item.id === cached.source_id);
        if (item && typeof cached.token === 'string' && cached.token.length <= 4096 && Number.isFinite(cached.expires_in) && cached.expires_in > 0) {
          resourceCache.set(item.file, {
            ...cached,
            until: Date.now() + Math.min(900, cached.expires_in) * 1000
          });
        }
      }
      if (!result.ok) {
        if (retry && payload.error?.code === 'ASSISTANT_RESOURCE_EXPIRED') {
          const files = formSources.get(form);
          if (files && sameFiles(files) && !signal?.aborted) {
            for (const item of files.resources) resourceCache.delete(item.file);
            const fresh = await formData(files, signal);
            for (const [name, value] of form.entries()) {
              if (!['dxf', 'csv', 'scope', 'resource_ids', 'resource_tokens', 'resource_encodings'].includes(name)) fresh.append(name, value);
            }
            return request(action, fresh, signal, false);
          }
        }
        if (payload.error?.code === 'ARGON_PASSCODE_REQUIRED') {
          verifiedPasscode = '';
          updatePasscode();
        }
        throw new Error(payload.error?.message || 'Không thể xử lý yêu cầu');
      }
      return payload.data;
    }
    function clearPreview() {
      pending = null;
      preview.hidden = true;
      preview.replaceChildren();
      delete preview.dataset.restored;
    }
    function restoreDraftReview() {
      if (pending) {
        const locked = !pending.staged || !!window.assistantWorkspace.historyState?.().busy;
        for (const button of preview.querySelectorAll('button')) button.disabled = locked;
        return;
      }
      if (!window.assistantWorkspace.hasDraft()) {
        if (preview.dataset.restored) clearPreview();
        return;
      }
      if (!preview.dataset.restored) {
        preview.dataset.restored = 'true';
        preview.hidden = false;
        preview.append(element('strong', 'Bản nháp đã khôi phục'), element('p', 'Dữ liệu đã sửa đang hiển thị, hãy xác nhận hoặc bỏ bản nháp'));
        for (const [action, label] of [['confirm', 'Xác nhận thay đổi'], ['discard', 'Bỏ bản nháp']]) {
          const button = element('button', label);
          button.type = 'button';
          button.dataset.review = action;
          button.addEventListener('click', async () => {
            try {
              await window.assistantWorkspace[action]();
              notice.textContent = action === 'confirm' ? 'Đã xác nhận và tự lưu' : 'Đã khôi phục dữ liệu trước bản nháp';
            } catch (error) {
              notice.textContent = error.message;
            }
          });
          preview.append(button);
        }
      }
      for (const button of preview.querySelectorAll('button')) button.disabled = !!window.assistantWorkspace.historyState?.().busy;
    }
    let lockedMode = null;
    modelPicker.querySelector('summary').addEventListener('click', event => { if (busy) event.preventDefault(); });
    function setBusy(value) {
      if (value && !busy) lockedMode = get('mode').value;
      busy = value;
      if (!value) lockedMode = null;
      get('mode').disabled = value;
      get('effort').disabled = value;
      get('model-trigger').disabled = value;
      for (const option of modelOptions) option.disabled = value;
      modelPicker.querySelector('summary').setAttribute('aria-disabled', String(value));
      if (value) { modelPicker.open = false; closeModelMenu(); }
      renderEffortPicker();
      get('form').querySelector('[type="submit"]').disabled = value || window.assistantWorkspace.hasDraft();
      get('stop').hidden = !value || !controller;
      panel.setAttribute('aria-busy', String(value));
      updateContext();
    }
    function showSources(item, sources) {
      for (const cited of sources) {
        try {
          const url = new URL(cited.url);
          if (url.protocol !== 'https:') continue;
          const link = element('a', cited.title || url.hostname);
          link.href = url.href;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          item.append(link, element('small', cited.status), element('blockquote', cited.quote));
        } catch {/* Invalid model URLs are never rendered as links. */}
      }
    }
    function showPreview(result, files) {
      clearPreview();
      if (!result.token && !result.layer_patch) return;
      pending = {
        token: result.token,
        layerPatch: result.layer_patch,
        layerComponent: result.layer_component === undefined ? files.layerContext?.component : result.layer_component,
        files
      };
      preview.hidden = false;
      const count = result.edits.length + result.scores.length + (result.table_edits || []).length + (result.layer_patch ? 1 : 0);
      preview.append(element('strong', 'Xem trước thay đổi'));
      if (result.create_table) preview.append(element('p', 'Tạo bảng cho ' + result.row_count + ' ô có mã xác định'));
      const list = document.createElement('ul');
      if (result.layer_patch) {
        preview.append(element('p', pending.layerComponent || files.layerContext?.name || 'Toàn bộ file'));
        for (const [section, value] of Object.entries(result.layer_patch)) list.append(element('li', section + ': ' + JSON.stringify(value)));
      }
      for (const action of result.edits) list.append(element('li', `${action.handle} · ${action.operation}: ${JSON.stringify(action.before)} → ${JSON.stringify(action.value)}${action.reason ? '\n' + action.reason : ''}`));
      for (const score of result.scores) list.append(element('li', `Dòng ${score.row_index + 1} · ${score.column}: ${score.before || 'Trống'} → ${score.value}\nÔ nguồn ${score.rule} · ${score.evidence}${score.qdrant_id ? '\nQdrant ' + score.qdrant_id : ''}\n${score.quote}\n${score.reason}`));
      for (const edit of result.table_edits || []) {
        const description = edit.operation === 'delete_column' ? `Xóa cột ${edit.column} trên ${edit.affected_rows} dòng` : edit.operation === 'delete_row' ? `Xóa dòng ${edit.row_index + 1}: ${JSON.stringify(edit.before)}` : `Dòng ${edit.row_index + 1} · ${edit.column}: ${JSON.stringify(edit.before)} → ${JSON.stringify(edit.value)}`;
        list.append(element('li', description + (edit.reason ? '\n' + edit.reason : '')));
      }
      preview.append(list);
      const apply = element('button', 'Xác nhận' + (count ? ' ' + count + ' thay đổi' : ' tạo bảng'));
      apply.disabled = true;
      apply.type = 'button';
      apply.addEventListener('click', async () => {
        try {
          await window.assistantWorkspace.confirm();
          notice.textContent = 'Đã xác nhận và tự lưu, dùng Hoàn tác và Làm lại để so sánh trước và sau';
        } catch (error) {
          notice.textContent = error.message;
        }
      });
      const cancel = element('button', 'Bỏ bản nháp');
      cancel.type = 'button';
      cancel.disabled = true;
      cancel.addEventListener('click', async () => {
        try {
          await window.assistantWorkspace.discard();
          notice.textContent = 'Đã khôi phục dữ liệu trước bản nháp';
        } catch (error) {
          notice.textContent = error.message;
        }
      });
      preview.append(apply, cancel);
    }
    get('form').addEventListener('submit', async event => {
      event.preventDefault();
      if (busy || window.assistantWorkspace.hasDraft()) return;
      const textarea = get('form').querySelector('textarea'),
        question = textarea.value.trim();
      if (!question) return;
      setBusy(true);
      try {
        await startupStatus;
        if (modelRevisions.size || !statusAvailable) await refreshModelStatus();
      } catch (error) {
        notice.textContent = error.message;
        return;
      } finally { setBusy(false); }
      const mode = get('mode').value,
        effort = get('effort').value,
        passcode = verifiedPasscode,
        selectedRevision = modelRevisions.get(mode),
        selectedConversation = conversation;
      const files = snapshot();
      if (files.resources.length > 5) {
        notice.textContent = 'Mỗi lượt sửa tối đa 5 DXF, hãy tắt bớt file trên bản đồ';
        return;
      }
      if (unavailableModes.has(mode)) {
        notice.textContent = unavailableModes.get(mode);
        return;
      }
      if (protectedModes.has(mode)) {
        if (!passcode) {
          notice.textContent = 'Nhập passcode rồi bấm Xác nhận hoặc Enter';
          updatePasscode();
          get('passcode').focus();
          return;
        }
      }
      const priorHistory = JSON.stringify(history);
      clearPreview();
      message('user', question);
      if (textarea.value.trim() === question) textarea.value = '';
      controller = new AbortController();
      setBusy(true);
      notice.textContent = 'Đang chuẩn bị dữ liệu để gửi';
      try {
        const form = await formData(files, controller.signal);
        if (!sameFiles(files)) throw new Error('Dữ liệu đã thay đổi, hãy gửi lại yêu cầu');
        if (protectedModes.has(mode)) form.append('passcode', passcode);
        form.append('message', question);
        form.append('history', priorHistory);
        form.append('mode', mode);
        form.append('effort', effort);
        if (selectedRevision) form.set('model_revision', selectedRevision);
        form.set('conversation', selectedConversation);
        form.append('start', '1');
        form.append('web', 'true');
        form.append('crs', window.assistantWorkspace.crs() || '');
        notice.textContent = 'Hệ thống đang phân tích dữ liệu và đối chiếu nguồn';
        const result = await request('preview', form, controller.signal);
        if (result.context) lastContext = result.context;
        const item = message('assistant', result.answer, true, result.sources);
        showSources(item, result.sources);
        if (!sameFiles(files)) {
          notice.textContent = 'Dữ liệu đã thay đổi trong khi phân tích, hãy gửi lại để tạo đề xuất mới';
          return;
        }
        showPreview(result, files);
        if (pending) await applyPreview(applyButton());
        notice.textContent = (pending?.staged ? 'Bản sửa nháp đã hiển thị, hãy kiểm tra rồi Xác nhận hoặc Bỏ bản nháp\n' : '') + result.scope + (result.rejected.length ? '\nĐã giữ lại ' + result.rejected.length + ' đề xuất chưa đủ điều kiện, không áp dụng' : '') + (result.knowledge?.mode === 'keyword_fallback' ? '\nĐang tìm theo từ khóa vì tìm kiếm ngữ nghĩa chưa sẵn sàng' : '');
      } catch (error) {
        notice.textContent = error.name === 'AbortError' ? 'Đã dừng chờ phản hồi' : error.message;
      } finally {
        setBusy(false);
        controller = null;
      }
    });
    function applyButton() {
      return preview.querySelector('button');
    }
    function decodeFile(base64, name) {
      return new File([Uint8Array.from(atob(base64), char => char.charCodeAt(0))], name, {
        type: 'application/dxf'
      });
    }
    async function applyPreview(button) {
      if (!pending) return;
      if (!sameFiles(pending.files)) {
        clearPreview();
        notice.textContent = 'File hoặc bảng đã thay đổi, cần tạo lại bản xem trước';
        return;
      }
      const plan = pending;
      setBusy(true);
      button.disabled = true;
      get('stop').hidden = true;
      try {
        if (plan.layerPatch) {
          if (!plan.files.layerContext) throw new Error('Chưa chọn layer');
          await window.assistantWorkspace.stage({ layerChange: {
            id: plan.files.layerContext.id, component: plan.layerComponent, patch: plan.layerPatch
          } });
          plan.staged = true;
          restoreDraftReview();
          return;
        }
        const form = await formData(plan.files);
        if (!sameFiles(plan.files)) throw new Error('Dữ liệu đã thay đổi, hãy tạo lại đề xuất');
        form.append('token', plan.token);
        const result = await request('apply', form);
        if (!sameFiles(plan.files)) throw new Error('Dữ liệu vừa thay đổi, chưa đưa kết quả vào workspace');
        const dxfs = (result.dxfs || []).map(item => {
          const original = plan.files.resources.find(resource => resource.id === item.source_id);
          if (!original) throw new Error('DXF trả về không thuộc tài nguyên đang bật');
          return {
            sourceId: original.id,
            original: original.file,
            file: decodeFile(item.dxf, original.file.name)
          };
        });
        if (plan.files.scope === 'map' && result.rows || plan.files.scope === 'prediction' && (dxfs.length || result.dxf)) {
          throw new Error('Kết quả AI vượt phạm vi tab đang mở');
        }
        notice.textContent = 'Đang dựng và lưu bản nháp trên trình duyệt, chờ hoàn tất để xác nhận';
        await window.assistantWorkspace.stage({
          dxfs,
          rows: result.rows,
          columns: result.columns,
          csvId: plan.files.csvId
        });
        plan.staged = true;
        restoreDraftReview();
        notice.textContent = 'Bản sửa nháp đã hiển thị, hãy kiểm tra rồi Xác nhận hoặc Bỏ bản nháp';
      } catch (error) {
        clearPreview();
        notice.textContent = error.message;
        throw error;
      } finally {
        setBusy(false);
      }
    }
    get('stop').addEventListener('click', () => controller?.abort());
    questionInput.addEventListener('input', () => { lastContext = null; updateContext(); });
    window.addEventListener('assistant-layer-change', () => { lastContext = null; updateContext(); });
    contextButton.addEventListener('click', async () => {
      if (busy || !history.length || window.assistantWorkspace.hasDraft()) return;
      controller = new AbortController();
      setBusy(true);
      const form = new FormData();
      form.append('scope', 'map');
      form.append('compact', 'true');
      form.append('message', 'Thu gọn hội thoại, giữ các quyết định và việc cần làm');
      form.append('history', JSON.stringify(history));
      form.append('mode', get('mode').value);
      form.append('effort', get('effort').value);
      if (verifiedPasscode) form.append('passcode', verifiedPasscode);
      try {
        const result = await request('preview', form, controller.signal);
        history = [];
        conversation = crypto.randomUUID();
        try { localStorage.setItem(conversationKey, conversation); } catch {/* Storage can be disabled. */}
        messages.replaceChildren();
        lastContext = null;
        message('assistant', result.answer);
        notice.textContent = 'Đã thu gọn hội thoại, dữ liệu layer và lịch sử thao tác được giữ nguyên';
      } catch (error) { notice.textContent = error.message; }
      finally { controller = null; setBusy(false); }
    });
    get('clear').addEventListener('click', () => {
      if (busy || window.assistantWorkspace.hasDraft()) return;
      conversation = crypto.randomUUID();
      history = [];
      lastContext = null;
      messages.replaceChildren();
      clearPreview();
      notice.textContent = '';
      try {
        localStorage.removeItem(historyKey);
        localStorage.setItem(conversationKey, conversation);
      } catch {/* Storage can be disabled. */}
      updateContext();
    });
    window.addEventListener('assistant-workspace-change', () => {
      if (pending?.staged && !window.assistantWorkspace.hasDraft()) {
        clearPreview();
      }
      restoreDraftReview();
      get('form').querySelector('[type="submit"]').disabled = busy || window.assistantWorkspace.hasDraft();
      updateContext();
    });
    restoreDraftReview();
    async function refreshModelStatus() {
      const response = await fetch('/api/v1/assistant/status', { cache: 'no-store' });
      if (response.ok === false) throw new Error('Chưa lấy được cấu hình model, hãy thử lại');
      let payload;
      try { payload = await response.json(); }
      catch { throw new Error('Chưa lấy được cấu hình model, hãy thử lại'); }
      if (!payload.data) throw new Error('Chưa lấy được cấu hình model, hãy thử lại');
      if (!payload.data?.enabled) notice.textContent = 'Chatbot chưa được bật trên máy chủ';
      gzipSupported = Array.isArray(payload.data?.features) && payload.data.features.includes('dxf_gzip');
      if (Array.isArray(payload.data?.modes)) {
        if (payload.data.single_model) {
          get('mode').value = 'fast';
          preferredEffort = 'auto';
        }
        modelPicker.hidden = !!payload.data.single_model;
        for (const mode of payload.data.modes) {
          if (typeof mode.model_revision === 'string') modelRevisions.set(mode.id, mode.model_revision);
        }
        bindModelRevision();
        effortModes = new Map(payload.data.modes.map(mode => [mode.id, Array.isArray(mode.efforts) ? mode.efforts : mode.id === 'smart' ? ['auto', 'low', 'medium', 'high'] : ['auto', 'low']]));
        updateEfforts();
        protectedModes = new Set(payload.data.modes.filter(mode => mode.requires_passcode).map(mode => mode.id));
        unavailableModes = new Map(payload.data.modes.filter(mode => mode.availability === 'cookie_required').map(mode => [mode.id, mode.message || 'Chưa có cookie hợp lệ, hãy cập nhật trong quản trị']));
        updatePasscode();
        if (unavailableModes.has(get('mode').value)) notice.textContent = unavailableModes.get(get('mode').value);
      }
      statusAvailable = true;
    }
    startupStatus = refreshModelStatus().catch(() => {
      notice.textContent = 'Chưa kết nối được máy chủ';
    });
  })();
}
