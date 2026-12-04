// src/ui/mod-runtime.js
//
// Renderer-side consumer for mod-driven UI injection. main.js broadcasts
// 'inject-css' / 'inject-element' / 'remove-element' over the musik:event
// channel (see ui:inject-css / ui:inject-element handlers in main.js) —
// this is the file that actually catches them and touches the DOM.
//
// Security note: this is the ONE place raw strings from a mod become real
// DOM/CSSOM. Everything here must stay sanitized. Do not add a second
// consumer elsewhere — one injection point, one place to audit.

(function () {
  const CSS_TARGET_ID = 'mod-css-injection-point';
  const MOD_ROOT_ID = 'mod-root';

  // elementId (as returned to the mod) -> live DOM node, so
  // ui:remove-element can find what it's removing.
  const injectedElements = new Map();
  let nextElementId = 1;

  // ---------------------------------------------------------------------
  // CSS injection — textContent only, never innerHTML, so a <style> block
  // can't smuggle executable markup. Still strip url(...) that points off
  // -machine (data:/relative/local file: OK, remote http(s) blocked) since
  // CSS can exfiltrate via background-image / @font-face pings.
  // ---------------------------------------------------------------------
  function sanitizeCss(css) {
    if (typeof css !== 'string') return '';
    return css
      .replace(/@import\s+[^;]+;/gi, '') // Block remote @import sheets
      .replace(/url\(\s*(['"]?)(https?:)?\/\/[^)]*\1\s*\)/gi, 'url()');
  }

  function handleInjectCss(payload) {
    const rawCss = typeof payload === 'string' ? payload : payload?.css;
    const cleanCss = sanitizeCss(rawCss);
    if (!cleanCss) return;

    const target = document.getElementById(CSS_TARGET_ID);
    if (target) {
      target.textContent += '\n' + cleanCss + '\n';
    }
  }

  function handleRemoveCss(modId) {
    if (!modId) return;
    document.getElementById('mod-css-' + modId)?.remove();
  }

  // ---------------------------------------------------------------------
  // Element injection — DOMPurify strips executable content (script tags,
  // event-handler attributes, javascript: URLs, etc.) before anything
  // touches the live DOM.
  // ---------------------------------------------------------------------
  const purifyConfig = {
    // Belt-and-suspenders on top of DOMPurify's own script/handler
    // stripping: explicitly forbid tags/attrs with no legitimate use in a
    // mod's injected fragment.
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'link', 'meta', 'base', 'form'],
    FORBID_ATTR: ['srcdoc'],
  };

  function sanitizeHtml(html) {
    if (typeof html !== 'string') return '';
    if (!window.DOMPurify) {
      console.error('[Musik] mod-runtime: DOMPurify not loaded, refusing to inject unsanitized HTML');
      return '';
    }
    return window.DOMPurify.sanitize(html, purifyConfig);
  }

  function resolveTarget(targetSelector) {
    const modRoot = document.getElementById(MOD_ROOT_ID);
    if (!modRoot) return null;
    if (!targetSelector) return modRoot;

    try {
      return modRoot.querySelector(targetSelector) || null;
    } catch (err) {
      console.warn('[Musik] Invalid CSS selector:', targetSelector);
      return null;
    }
  }

  function handleInjectElement({ html, targetSelector, id } = {}) {
    const target = resolveTarget(targetSelector);
    if (!target) {
      console.warn('[Musik] mod-runtime: injection target not found for selector', targetSelector);
      return null;
    }

    const clean = sanitizeHtml(html);
    if (!clean) return null;

    const wrapper = document.createElement('div');
    wrapper.className = 'mod-injected-element';
    wrapper.innerHTML = clean; // safe: `clean` is DOMPurify output, not raw mod input

    // NEW — optional mod-supplied id turns injection into an upsert: the same
    // id replaces the previous node, and removeElement(id) works without the
    // mod ever needing a return value (the event bus drops it). Ids shaped
    // like the auto ones (mod-el-N) are rejected so a mod can't collide with
    // or remove another element's auto id.
    const validId = typeof id === 'string' && /^[\w:.-]{1,64}$/.test(id) && !/^mod-el-\d+$/.test(id);
    const elementId = validId ? id : 'mod-el-' + nextElementId++;
    if (injectedElements.has(elementId)) handleRemoveElement(elementId);
    wrapper.dataset.modElementId = elementId;

    target.appendChild(wrapper);
    injectedElements.set(elementId, wrapper);
    return elementId;
  }

  function handleRemoveElement(elementId) {
    const el = injectedElements.get(elementId);
    if (!el) return false;
    el.remove();
    injectedElements.delete(elementId);
    return true;
  }

  // ---------------------------------------------------------------------
  // NEW — return channel. DOMPurify strips inline handlers, so injected HTML
  // can't react to the user on its own. Mods mark elements with
  // data-mod-action="<name>" and this ONE delegated listener forwards the
  // interaction over the events bus as 'mod-ui-event'. Payload is plain data
  // only (strings/booleans) — never DOM nodes.
  //   click on  [data-mod-action]        -> fires (inputs/selects/textareas excluded)
  //   Enter in  input[data-mod-action]   -> fires
  // `fields` = name -> value for every named input/select/textarea inside the
  // nearest [data-mod-scope] (falling back to the injected wrapper), so an
  // action carries the current form state with it.
  // ---------------------------------------------------------------------
  function collectFields(fromEl) {
    const scope = fromEl.closest('[data-mod-scope]') || fromEl.closest('.mod-injected-element');
    const fields = {};
    if (!scope) return fields;
    scope.querySelectorAll('input[name], select[name], textarea[name]').forEach((f) => {
      fields[f.name] = f.type === 'checkbox' ? f.checked : f.value;
    });
    return fields;
  }

  function forwardModEvent(actionEl) {
    const modRoot = document.getElementById(MOD_ROOT_ID);
    if (!modRoot || !modRoot.contains(actionEl)) return;
    const wrapper = actionEl.closest('.mod-injected-element');
    window.Musik?.events?.emit?.('mod-ui-event', {
      action: actionEl.dataset.modAction,
      data: { ...actionEl.dataset },
      fields: collectFields(actionEl),
      elementId: wrapper?.dataset.modElementId ?? null,
    });
  }

  document.addEventListener('click', (e) => {
    const el = e.target?.closest?.('[data-mod-action]');
    if (el && !el.matches('input, textarea, select')) forwardModEvent(el);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const el = e.target?.closest?.('input[data-mod-action]');
    if (el) forwardModEvent(el);
  });

  // ---------------------------------------------------------------------
  // Wire up to the shared event bus (see preload.js listeners map).
  // ---------------------------------------------------------------------
  window.Musik?.events?.on('inject-css', handleInjectCss);
  window.Musik?.events?.on('remove-css', handleRemoveCss);
  window.Musik?.events?.on('inject-element', handleInjectElement);
  window.Musik?.events?.on('remove-element', handleRemoveElement);

  // ---------------------------------------------------------------------
  // Sandboxed mod pages (Phase 1). A mod page is mounted in an iframe with
  // sandbox="allow-scripts" and NO allow-same-origin, so it has no access to
  // the app DOM, localStorage, cookies or window.Musik. It can only ask for
  // the calls below, and each call is checked here before it runs:
  //   - net.fetch / net.download: the URL host must be in the mod's declared
  //     hosts (passed in by the mod's index.js from its manifest).
  //   - store.get / store.set: a small key-value store scoped to this mod.
  //   - events.push: only the 'mod-play-stream' event, for playback handoff.
  //   - mod.<name>: methods the mod's own index.js hands to mount() as opts.api.
  //     Only names that api actually defines are callable; mods that pass no
  //     api get none of this.
  // Anything else is refused. Messages are accepted only from the iframe.
  // ---------------------------------------------------------------------
  const PAGE_CALLS = new Set(['net.fetch', 'net.download', 'store.get', 'store.set', 'events.push']);
  const PLAY_EVENT = 'mod-play-stream';
  const MAX_DOWNLOAD_BYTES = 1024 * 1024 * 1024; // 1 GB cap per page-started download

  // A page may only choose WHAT to download. Where it is saved, size limits and
  // file type are set here, so a page can never pick a save folder (saveDir).
  function cleanDownloadOpts(o) {
    const headers = {};
    if (o && o.headers && typeof o.headers === 'object') {
      for (const [k, v] of Object.entries(o.headers)) if (typeof v === 'string') headers[k] = v;
    }
    return {
      url: String((o && o.url) || ''),
      headers,
      key: o && typeof o.key === 'string' ? o.key : 'track',
      kind: 'audio',
      maxBytes: MAX_DOWNLOAD_BYTES,
    };
  }

  function hostOf(u) {
    try { return new URL(String(u)).hostname; } catch (_) { return ''; }
  }

  function themeVars() {
    const cs = getComputedStyle(document.documentElement);
    const pick = (name, fallback) => (cs.getPropertyValue(name) || '').trim() || fallback;
    return {
      accent: pick('--color-accent', '#8ab4ff'),
      accentRgb: pick('--color-accent-rgb', '138, 180, 255'),
      text: pick('--color-text', '#f2f2f5'),
      textDim: pick('--color-text-dim', 'rgba(255,255,255,.5)'),
    };
  }

  // opts: { modName, hosts: [string], pageSrc | pageHtml, api?: { name: fn } }
  function mountModPage(container, opts) {
    const modName = String(opts.modName || '');
    const allowedHosts = new Set((opts.hosts || []).map(String));
    const api = opts.api && typeof opts.api === 'object' ? opts.api : null;
    const storeKey = (k) => 'musik-mod:' + modName + ':' + String(k);

    container.innerHTML = '';
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.className = 'mod-page-frame';
    frame.style.cssText = 'width:100%;height:100%;border:0;display:block;';
    if (opts.pageSrc) frame.src = opts.pageSrc;
    else frame.srcdoc = opts.pageHtml || '';
    container.appendChild(frame);

    function reply(id, ok, valueOrError) {
      if (!frame.contentWindow) return;
      frame.contentWindow.postMessage(
        ok ? { type: 'musik-result', id, ok: true, value: valueOrError }
           : { type: 'musik-result', id, ok: false, error: String(valueOrError) },
        '*'
      );
    }

    async function run(method, args) {
      if (method === 'net.fetch' || method === 'net.download') {
        const url = args && args[0] && args[0].url;
        if (!allowedHosts.has(hostOf(url))) throw new Error('Host not allowed for this mod: ' + hostOf(url));
        return method === 'net.fetch'
          ? window.Musik.net.fetch(args[0])
          : window.Musik.net.download(cleanDownloadOpts(args[0]));
      }
      if (method === 'store.get') {
        const raw = localStorage.getItem(storeKey(args[0]));
        return raw == null ? null : JSON.parse(raw);
      }
      if (method === 'store.set') {
        localStorage.setItem(storeKey(args[0]), JSON.stringify(args[1]));
        return true;
      }
      if (method === 'events.push') {
        if (!args || args[0] !== PLAY_EVENT) throw new Error('Event not allowed: ' + (args && args[0]));
        return window.Musik.events.push(args[0], args[1]);
      }
      if (method.startsWith('mod.')) {
        const name = method.slice(4);
        if (!api || !Object.prototype.hasOwnProperty.call(api, name) || typeof api[name] !== 'function')
          throw new Error('Call not allowed: ' + method);
        return api[name](...args);
      }
      throw new Error('Call not allowed: ' + method);
    }

    function onMessage(e) {
      if (e.source !== frame.contentWindow) return; // only our own iframe
      const msg = e.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'musik-ready') {
        frame.contentWindow.postMessage({ type: 'musik-theme', vars: themeVars() }, '*');
        return;
      }
      if (msg.type !== 'musik-call') return;
      const isModCall = typeof msg.method === 'string' && /^mod\.[A-Za-z_]\w*$/.test(msg.method);
      if (!PAGE_CALLS.has(msg.method) && !isModCall) return reply(msg.id, false, 'Call not allowed: ' + msg.method);
      run(msg.method, Array.isArray(msg.args) ? msg.args : [])
        .then((v) => reply(msg.id, true, v))
        .catch((err) => reply(msg.id, false, (err && err.message) || err));
    }

    window.addEventListener('message', onMessage);
    // Detach when the iframe leaves the page (the view router replaces #main).
    const watcher = new MutationObserver(() => {
      if (!container.contains(frame)) {
        window.removeEventListener('message', onMessage);
        watcher.disconnect();
      }
    });
    watcher.observe(container, { childList: true });
    return frame;
  }

  window.MusikModPage = { mount: mountModPage };
})();
