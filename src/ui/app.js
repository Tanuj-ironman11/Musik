// src/ui/app.js
// Hash router + sidebar controller. Views register as
// window.MusikViews.<name>(mainEl, param); mods add pages the same way and link
// with #/<name>.
// #/system-check is routable but not in the nav; Settings links to it.

(function () {
  const DEFAULT_VIEW = 'home';

  function currentRoute() {
    const hash = location.hash.replace(/^#\/?/, '');
    if (!hash) return { view: DEFAULT_VIEW, param: undefined };
    const [view, ...rest] = hash.split('/');
    const param = rest.length ? decodeURIComponent(rest.join('/')) : undefined;
    return { view: view || DEFAULT_VIEW, param };
  }

  function setActiveNav(viewName) {
    document.querySelectorAll('.nav-link').forEach((el) => {
      el.classList.toggle('active', el.dataset.view === viewName);
    });
  }

  // View swap: fade out, swap, fade in. 120ms reads as a transition, not a delay.
  const VIEW_FADE_MS = 120;

  function render() {
    const main = document.getElementById('main');
    if (!main) {
      console.error('[Musik] #main not found in DOM');
      return;
    }
    const { view: viewName, param } = currentRoute();
    const renderFn = window.MusikViews && window.MusikViews[viewName];

    const doRender = () => {
      if (!renderFn) {
        console.warn(`[Musik] no view registered for "${viewName}", falling back to home`);
        window.MusikViews?.home?.(main);
        setActiveNav('home');
      } else {
        renderFn(main, param);
        setActiveNav(viewName);
      }
      window.Musik?.events?.emit('viewchange', viewName);

      main.classList.remove('view-leaving');
      main.classList.add('view-entering');
      // Reflow so the entering transition isn't coalesced with the class add.
      void main.offsetWidth;
      main.classList.remove('view-entering');
    };

    if (main.childElementCount === 0) {
      // First render, nothing to fade out.
      doRender();
      return;
    }

    main.classList.add('view-leaving');
    setTimeout(doRender, VIEW_FADE_MS);
  }

  function initSidebar() {
    const sidebar = document.getElementById('sidebar');
    if (!sidebar) {
      console.error('[Musik] #sidebar not found in DOM');
      return;
    }

    sidebar.innerHTML = `
      <div id="app-name">
        <span id="sidebar-logo">
          <!-- Square viewBox with the .sidebar-icon class so this icon is
               centered/sized identically to every other rail icon. -->
          <svg class="sidebar-icon" viewBox="-3 -6 30 30" fill="currentColor">
            <rect class="viz-bar" data-bar="0" x="0" y="6" width="3" height="6" rx="1.5"/><rect class="viz-bar" data-bar="1" x="5.25" y="1" width="3" height="16" rx="1.5"/><rect class="viz-bar" data-bar="2" x="10.5" y="7" width="3" height="4" rx="1.5"/><rect class="viz-bar" data-bar="3" x="15.75" y="0" width="3" height="18" rx="1.5"/><rect class="viz-bar" data-bar="4" x="21" y="4" width="3" height="10" rx="1.5"/>
          </svg>
        </span>
        <span class="logo-text-wrap">Musik</span>
        <button class="sidebar-pin-btn" id="sidebar-pin-btn" title="Pin sidebar open">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
            <rect x="3" y="4" width="18" height="16" rx="3"/>
            <rect class="pin-panel-active" x="3" y="4" width="8" height="16" rx="3" stroke="none"/>
            <line x1="11" y1="4" x2="11" y2="20"/>
          </svg>
        </button>
      </div>
      <div id="nav-links"></div>
      <div id="sidebar-footer">
        <button class="sidebar-collapse-btn" id="sidebar-collapse-btn" title="Icon-only sidebar">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M15 6l-6 6 6 6"/></svg>
          <span class="nav-text">Collapse</span>
        </button>
      </div>
      <div class="sidebar-resize-handle" id="sidebar-resize-handle"></div>
    `;

    renderNavLinks();
    initSidebarLayout();
    initSidebarResize();
    initSidebarCollapse();
    initSidebarLogo();
    initWordmarkEgg();
  }

  // Nav config: order/visibility are user-controlled and persisted
  // (getNavOrder/getNavHidden). Each svg is a full <svg> since icons differ in
  // outer attrs (fill vs stroke).
  const NAV_ITEMS = [
    {
      id: 'home',
      label: 'Home',
      href: '#/home',
      title: 'Home',
      svg: `<svg class="sidebar-icon" viewBox="0 0 24 24"><path d="M12 3l9 8h-3v9h-5v-6H11v6H6v-9H3l9-8z"/></svg>`,
    },
    {
      id: 'library',
      label: 'Library',
      href: '#/library',
      title: 'Library',
      svg: `<svg class="sidebar-icon" viewBox="0 0 24 24"><rect class="lib-bar" x="4" y="4" width="7" height="7" rx="1.6"/><rect class="lib-bar" x="13" y="4" width="7" height="7" rx="1.6"/><rect class="lib-bar" x="4" y="13" width="7" height="7" rx="1.6"/><rect class="lib-bar" x="13" y="13" width="7" height="7" rx="1.6"/></svg>`,
    },
    {
      id: 'settings',
      label: 'Settings',
      href: '#/settings',
      title: 'Settings',
      svg: `<svg class="sidebar-icon" viewBox="0 0 24 24" style="fill:none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z"/></svg>`,
    },
    {
      id: 'profile',
      label: 'Profile',
      href: '#/profile',
      title: 'Profile',
      svg: `<svg class="sidebar-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/></svg>`,
    },
  ];

  // Mod registry (additive, Phase 1). A mod can add ONE sidebar entry with a
  // plain slug id and a label. The icon is fixed here on purpose: mod-supplied
  // markup never reaches innerHTML. Duplicate or invalid ids are refused, and
  // built-in entries are never changed.
  const MOD_NAV_ICON = `<svg class="sidebar-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`;
  window.MusikNav = {
    register(item) {
      if (!item || typeof item.id !== 'string' || !/^[a-z0-9-]{1,32}$/.test(item.id)) return false;
      if (NAV_ITEMS.some((i) => i.id === item.id)) return false;
      const label = String(item.label || item.id).slice(0, 40);
      NAV_ITEMS.push({ id: item.id, label, href: '#/' + item.id, title: label, svg: MOD_NAV_ICON }); // navLinkHTML escapes label/title
      if (document.getElementById('nav-links')) renderNavLinks();
      return true;
    },
  };

  // Every item is reorderable, Settings included. Defaults come from NAV_ITEMS
  // until the user drags or hides something.
  const NAV_ORDER_KEY = 'musikNavOrder';
  const NAV_HIDDEN_KEY = 'musikNavHidden';

  function getNavOrder() {
    const ids = NAV_ITEMS.map((i) => i.id);
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(NAV_ORDER_KEY) || 'null'); } catch (_) {}
    if (!Array.isArray(saved)) return ids;
    const validSaved = saved.filter((id) => ids.includes(id));
    const missing = ids.filter((id) => !validSaved.includes(id)); // future-proofing if NAV_ITEMS grows
    return [...validSaved, ...missing];
  }
  function setNavOrder(order) {
    localStorage.setItem(NAV_ORDER_KEY, JSON.stringify(order));
  }
  function getNavHidden() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(NAV_HIDDEN_KEY) || 'null'); } catch (_) {}
    // Drop ids with no matching nav item so "+N hidden" only counts restorable ones.
    return Array.isArray(saved) ? saved.filter((id) => NAV_ITEMS.some((i) => i.id === id)) : [];
  }
  function setNavHidden(hidden) {
    localStorage.setItem(NAV_HIDDEN_KEY, JSON.stringify(hidden));
  }

  function escapeHTML(str) {
    return String(str ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function navLinkHTML(item) {
    return `<a class="nav-link" data-view="${item.id}" href="${item.href}" title="${escapeHTML(item.title)}" draggable="true">${item.svg}<span class="nav-text">${escapeHTML(item.label)}</span></a>`;
  }

  function hiddenToggleHTML(count) {
    if (!count) return '';
    return `<button class="nav-hidden-toggle" id="nav-hidden-toggle" title="Hidden sections">+${count} hidden</button>`;
  }

  function renderNavLinks() {
    const container = document.getElementById('nav-links');
    if (!container) return;

    const order = getNavOrder();
    const hidden = new Set(getNavHidden());
    const visibleItems = order
      .map((id) => NAV_ITEMS.find((i) => i.id === id))
      .filter(Boolean)
      .filter((i) => !hidden.has(i.id));

    container.innerHTML = visibleItems.map(navLinkHTML).join('') + hiddenToggleHTML(hidden.size);

    wireNavLinkDrag(container);
    wireNavLinkContextMenu();
    wireHiddenToggle();
    initNavIconKicks();
    setActiveNav(currentRoute().view);
  }

  // Drag-to-reorder (native HTML5 DnD). A before/after midpoint split shows which
  // side of the target the drop lands on (same pattern as the miniplayer-ui.js
  // queue reorder).
  function wireNavLinkDrag(container) {
    let dragFromId = null;

    function clearDropIndicators() {
      container.querySelectorAll('.nav-link--drop-before, .nav-link--drop-after').forEach((el) => {
        el.classList.remove('nav-link--drop-before', 'nav-link--drop-after');
      });
    }

    container.querySelectorAll('.nav-link').forEach((link) => {
      link.addEventListener('dragstart', (e) => {
        dragFromId = link.dataset.view;
        link.classList.add('nav-link--dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', dragFromId); // Firefox needs a data payload to allow the drag
      });

      link.addEventListener('dragend', () => {
        link.classList.remove('nav-link--dragging');
        clearDropIndicators();
        dragFromId = null;
      });

      link.addEventListener('dragover', (e) => {
        e.preventDefault();
        if (!dragFromId || dragFromId === link.dataset.view) return;
        e.dataTransfer.dropEffect = 'move';

        // Topbar lays items out horizontally, so split on X instead of Y.
        const rect = link.getBoundingClientRect();
        const isTopbar = document.body.classList.contains('layout-topbar');
        const before = isTopbar
          ? (e.clientX - rect.left) < rect.width / 2
          : (e.clientY - rect.top) < rect.height / 2;

        clearDropIndicators();
        link.classList.toggle('nav-link--drop-before', before);
        link.classList.toggle('nav-link--drop-after', !before);
      });

      link.addEventListener('dragleave', () => {
        link.classList.remove('nav-link--drop-before', 'nav-link--drop-after');
      });

      link.addEventListener('drop', (e) => {
        e.preventDefault();
        const before = link.classList.contains('nav-link--drop-before');
        clearDropIndicators();
        const toId = link.dataset.view;
        if (!dragFromId || dragFromId === toId) return;

        const order = getNavOrder();
        const fromIndex = order.indexOf(dragFromId);
        let toIndex = order.indexOf(toId);
        if (fromIndex === -1 || toIndex === -1) return;

        if (!before) toIndex += 1;
        order.splice(fromIndex, 1);
        // Removing the dragged item shifts later indexes down by one;
        // adjust for targets past the source.
        if (fromIndex < toIndex) toIndex -= 1;
        order.splice(toIndex, 0, dragFromId);

        setNavOrder(order);
        renderNavLinks();
      });
    });
  }

  // Hide/restore: right-click hides (never the last visible item); hidden ones
  // live behind a "+N hidden" pill.
  let openNavMenuEl = null;

  function closeNavMenu() {
    if (openNavMenuEl) {
      openNavMenuEl.remove();
      openNavMenuEl = null;
    }
    document.removeEventListener('mousedown', onOutsideNavMenuClick, true);
    document.removeEventListener('keydown', onNavMenuKeydown, true);
  }
  function onOutsideNavMenuClick(e) {
    if (openNavMenuEl && !openNavMenuEl.contains(e.target)) closeNavMenu();
  }
  function onNavMenuKeydown(e) {
    if (e.key === 'Escape') closeNavMenu();
  }
  function armNavMenuClose() {
    setTimeout(() => {
      document.addEventListener('mousedown', onOutsideNavMenuClick, true);
      document.addEventListener('keydown', onNavMenuKeydown, true);
    }, 0);
  }
  function positionNavMenu(menu, x, y) {
    document.body.appendChild(menu);
    const rect = menu.getBoundingClientRect();
    const maxX = window.innerWidth - rect.width - 8;
    const maxY = window.innerHeight - rect.height - 8;
    menu.style.position = 'fixed';
    // #sidebar is z-index:10050; a z-index:auto menu would open behind it.
    menu.style.zIndex = '10100';
    menu.style.left = `${Math.max(8, Math.min(x, maxX))}px`;
    menu.style.top = `${Math.max(8, Math.min(y, maxY))}px`;
    openNavMenuEl = menu;
    armNavMenuClose();
  }

  function wireNavLinkContextMenu() {
    document.querySelectorAll('.nav-link').forEach((link) => {
      link.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        showNavItemMenu(e.clientX, e.clientY, link.dataset.view);
      });
    });
  }

  function showNavItemMenu(x, y, id) {
    closeNavMenu();
    const item = NAV_ITEMS.find((i) => i.id === id);
    if (!item) return;

    const order = getNavOrder();
    const hidden = getNavHidden();
    const visibleCount = order.filter((i) => !hidden.includes(i)).length;
    const canHide = visibleCount > 1;

    const menu = document.createElement('div');
    menu.className = 'ctx-menu glass-surface--elevated';
    menu.innerHTML = `
      <div class="ctx-menu-label">${escapeHTML(item.label)}</div>
      <button class="ctx-menu-item" data-hide ${canHide ? '' : 'disabled'}>${canHide ? 'Hide from sidebar' : "Can't hide last section"}</button>
    `;
    positionNavMenu(menu, x, y);

    menu.querySelector('[data-hide]')?.addEventListener('click', () => {
      if (!canHide) return;
      setNavHidden([...getNavHidden(), id]);
      closeNavMenu();
      renderNavLinks();
    });
  }

  function wireHiddenToggle() {
    const btn = document.getElementById('nav-hidden-toggle');
    if (!btn) return;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      showHiddenMenu(btn);
    });
  }

  function showHiddenMenu(anchorEl) {
    closeNavMenu();
    const hidden = getNavHidden();
    const items = hidden.map((id) => NAV_ITEMS.find((i) => i.id === id)).filter(Boolean);

    const menu = document.createElement('div');
    menu.className = 'ctx-menu glass-surface--elevated';
    menu.innerHTML = `
      <div class="ctx-menu-label">Hidden Sections</div>
      ${items.length
        ? items.map((i) => `<button class="ctx-menu-item ctx-menu-item--new" data-restore="${escapeHTML(i.id)}">+ ${escapeHTML(i.label)}</button>`).join('')
        : `<div class="ctx-menu-empty">None</div>`}
    `;
    const rect = anchorEl.getBoundingClientRect();
    positionNavMenu(menu, rect.left, rect.bottom + 6);

    menu.querySelectorAll('[data-restore]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setNavHidden(getNavHidden().filter((h) => h !== btn.dataset.restore));
        closeNavMenu();
        renderNavLinks();
      });
    });
  }

  // Icon-only collapse: forces icon-only regardless of hover/pin.
  const ICON_ONLY_KEY = 'musikSidebarIconOnly';

  function getIconOnly() {
    return localStorage.getItem(ICON_ONLY_KEY) === '1';
  }
  function setIconOnly(value) {
    localStorage.setItem(ICON_ONLY_KEY, value ? '1' : '0');
    document.body.classList.toggle('sidebar-icon-only', value);
  }

  function initSidebarCollapse() {
    document.body.classList.toggle('sidebar-icon-only', getIconOnly());
    const btn = document.getElementById('sidebar-collapse-btn');
    if (!btn) return;
    btn.classList.toggle('is-active', getIconOnly());
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const next = !getIconOnly();
      setIconOnly(next);
      btn.classList.toggle('is-active', next);
    });
  }

  // Nav icon click-kick (.icon-kick, keyframes in animations.css).
  function initNavIconKicks() {
    document.querySelectorAll('.nav-link').forEach((link) => {
      link.addEventListener('click', () => {
        link.classList.remove('icon-kick');
        void link.offsetWidth; // force reflow so re-adding replays the animation
        link.classList.add('icon-kick');
      });
      link.addEventListener('animationend', () => link.classList.remove('icon-kick'));
    });
  }

  // Wordmark easter egg: own click counter, shares the confetti/colorway helpers
  // below.
  function initWordmarkEgg() {
    const word = document.querySelector('.logo-text-wrap');
    const logo = document.getElementById('sidebar-logo');
    if (!word) return;

    const CLICK_KEY = 'wordmarkLogoClicks';
    let clickCount = parseInt(localStorage.getItem(CLICK_KEY) || '0', 10);

    word.addEventListener('click', () => {
      clickCount += 1;
      localStorage.setItem(CLICK_KEY, String(clickCount));

      word.classList.remove('egg-pop');
      void word.offsetWidth;
      word.classList.add('egg-pop');

      spawnLogoConfetti(word);

      if (logo && clickCount % 5 === 0) cycleLogoColorway(logo, clickCount / 5);
    });
    word.addEventListener('animationend', () => word.classList.remove('egg-pop'));
  }

  // Sidebar logo: playback glow, beat pulse (live AnalyserNode via
  // getAnalyser()), click easter egg.
  function initSidebarLogo() {
    const logo = document.getElementById('sidebar-logo');
    if (!logo || !window.Musik) return;

    // Idle glow: follows playback state
    window.Musik.events.on('play', () => logo.classList.add('is-playing'));
    window.Musik.events.on('pause', () => logo.classList.remove('is-playing'));
    window.Musik.player.getState().then((state) => {
      if (state && state.isPlaying) logo.classList.add('is-playing');
    }).catch(() => {});

    // Beat pulse: 5 bars, one frequency band each
    const VIZ_BARS = logo.querySelectorAll('.viz-bar');
    let beatDataArray = null;
    let beatRafId = null;
    let barLevels = new Array(VIZ_BARS.length).fill(0); // smoothed, persists across frames
    const BAND_EDGES = [0, 0.04, 0.1, 0.22, 0.4, 0.65]; // fraction of bin range, low->high
    const ATTACK = 0.9; // fast rise on transients
    const DECAY = 0.16; // slower fall so it doesn't flicker to zero

    function beatTick() {
      const analyser = window.MusikPlayerUI?.getAnalyser?.();
      const playing = !window.MusikPlayerUI?.isPaused?.();

      if (analyser && playing && VIZ_BARS.length) {
        if (!beatDataArray || beatDataArray.length !== analyser.frequencyBinCount) {
          beatDataArray = new Uint8Array(analyser.frequencyBinCount);
        }
        analyser.getByteFrequencyData(beatDataArray);

        const binCount = beatDataArray.length;
        let maxLevel = 0;

        VIZ_BARS.forEach((bar, i) => {
          const lo = Math.floor(BAND_EDGES[i] * binCount);
          const hi = Math.max(lo + 1, Math.floor(BAND_EDGES[i + 1] * binCount));
          let sum = 0;
          for (let b = lo; b < hi; b++) sum += beatDataArray[b];
          const rawLevel = sum / (hi - lo) / 255;

          const coeff = rawLevel > barLevels[i] ? ATTACK : DECAY;
          barLevels[i] += (rawLevel - barLevels[i]) * coeff;
          maxLevel = Math.max(maxLevel, barLevels[i]);

          const scale = 0.22 + barLevels[i] * 1.6; // floor keeps bars from flattening to zero
          bar.style.transform = `scaleY(${scale.toFixed(3)})`;
        });

        // Overall level drives glow intensity so the mark brightens on
        // peaks.
        logo.style.setProperty('--beat-scale', (maxLevel * 0.22).toFixed(3));
      } else {
        barLevels = barLevels.map(() => 0);
        VIZ_BARS.forEach((bar) => { bar.style.transform = 'scaleY(1)'; });
        logo.style.setProperty('--beat-scale', '0');
      }

      beatRafId = requestAnimationFrame(beatTick);
    }
    beatRafId = requestAnimationFrame(beatTick);

    // Click easter egg: confetti, secret shuffle every 5th click
    const CLICK_KEY = 'sidebarLogoClicks';
    let clickCount = parseInt(localStorage.getItem(CLICK_KEY) || '0', 10);

    logo.addEventListener('click', () => {
      clickCount += 1;
      localStorage.setItem(CLICK_KEY, String(clickCount));

      logo.classList.add('egg-spin');
      setTimeout(() => logo.classList.remove('egg-spin'), 650);

      spawnLogoConfetti(logo);

      if (clickCount % 5 === 0) cycleLogoColorway(logo, clickCount / 5);
    });
  }

  // Confetti: squares flung from the logo center via WAAPI (shape in
  // layouts.css); self-cleaning.
  function spawnLogoConfetti(logo) {
    const rect = logo.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--color-accent').trim() || '#7dd3fc';
    const colors = [accent, '#ffffff', accent, '#ffd166'];
    const PARTICLE_COUNT = 10;

    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const p = document.createElement('div');
      p.className = 'logo-confetti-particle';
      p.style.left = `${cx}px`;
      p.style.top = `${cy}px`;
      p.style.background = colors[i % colors.length];
      document.body.appendChild(p);

      const angle = (Math.PI * 2 * i) / PARTICLE_COUNT + Math.random() * 0.4;
      const distance = 34 + Math.random() * 26;
      const dx = Math.cos(angle) * distance;
      const dy = Math.sin(angle) * distance;
      const spin = (Math.random() - 0.5) * 360;

      const anim = p.animate(
        [
          { transform: 'translate(-50%, -50%) rotate(0deg) scale(1)', opacity: 1 },
          {
            transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) rotate(${spin}deg) scale(0.4)`,
            opacity: 0,
          },
        ],
        { duration: 550 + Math.random() * 200, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }
      );
      anim.onfinish = () => p.remove();
    }
  }

  // Every 5th click cycles the logo's glow through a hidden colorway.
  const LOGO_COLORWAY_HUES = [0, 45, 130, 200, 280];
  function cycleLogoColorway(logo, milestoneIndex) {
    const hue = LOGO_COLORWAY_HUES[milestoneIndex % LOGO_COLORWAY_HUES.length];
    logo.style.setProperty('--logo-hue', `${hue}deg`);
  }

  // Nav layout: dynamic (hover overlay), pinned, or topbar. Stored in
  // 'musikLayoutMode' (shared with settings.js); topbar styles are
  // body.layout-topbar in navigation.css.
  const LAYOUT_KEY = 'musikLayoutMode';

  function migrateLegacyPinKey() {
    if (localStorage.getItem(LAYOUT_KEY)) return;
    if (localStorage.getItem('sidebarPinned') === '1') {
      localStorage.setItem(LAYOUT_KEY, 'pinned');
    }
  }

  function getLayoutMode() {
    return localStorage.getItem(LAYOUT_KEY) || 'dynamic';
  }

  function applyLayoutMode(mode) {
    document.body.classList.toggle('sidebar-pinned', mode === 'pinned');
    document.body.classList.toggle('layout-topbar', mode === 'topbar');
    const pinBtn = document.getElementById('sidebar-pin-btn');
    if (pinBtn) pinBtn.classList.toggle('is-pinned', mode === 'pinned');
  }

  function initSidebarLayout() {
    migrateLegacyPinKey();
    applyLayoutMode(getLayoutMode());

    // Quick toggle flips dynamic <-> pinned only; topbar is settings-only
    // (bigger structural change).
    const pinBtn = document.getElementById('sidebar-pin-btn');
    if (pinBtn) {
      pinBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const next = getLayoutMode() === 'pinned' ? 'dynamic' : 'pinned';
        localStorage.setItem(LAYOUT_KEY, next);
        applyLayoutMode(next);
      });
    }

    // Live-update when settings.js changes the mode in this window.
    window.addEventListener('musik:layout-change', (e) => {
      applyLayoutMode(e.detail?.mode || getLayoutMode());
    });
  }

  // Drag-resize for the expanded width (--sidebar-width-expanded), for hover and
  // pinned alike; persisted in localStorage.
  function initSidebarResize() {
    const handle = document.getElementById('sidebar-resize-handle');
    const sidebar = document.getElementById('sidebar');
    if (!handle || !sidebar) return;

    const MIN_WIDTH = 180;
    const MAX_WIDTH = 320;

    const savedWidth = localStorage.getItem('sidebarWidth');
    if (savedWidth) document.documentElement.style.setProperty('--sidebar-width-expanded', savedWidth);

    // Pointer capture holds :hover on the handle so overshooting the rail can't
    // collapse it mid-resize.
    handle.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      handle.classList.add('is-dragging');
      document.body.classList.add('sidebar-resizing');

      const onMove = (moveEvent) => {
        const newWidth = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, moveEvent.clientX - sidebar.getBoundingClientRect().left));
        document.documentElement.style.setProperty('--sidebar-width-expanded', `${newWidth}px`);
      };

      const onUp = () => {
        handle.classList.remove('is-dragging');
        document.body.classList.remove('sidebar-resizing');
        handle.removeEventListener('pointermove', onMove);
        handle.removeEventListener('pointerup', onUp);
        handle.removeEventListener('pointercancel', onUp);
        const finalWidth = document.documentElement.style.getPropertyValue('--sidebar-width-expanded');
        if (finalWidth) localStorage.setItem('sidebarWidth', finalWidth.trim());
      };

      handle.addEventListener('pointermove', onMove);
      handle.addEventListener('pointerup', onUp);
      handle.addEventListener('pointercancel', onUp);
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    initSidebar();
    render();
    // Fire-and-forget: don't block first paint on an IPC round trip.
    window.MusikViews?.syncLastfmCredsToMain?.();
  });

  window.addEventListener('hashchange', render);
})();