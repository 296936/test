(() => {
  'use strict';
  const registry = window.VCardDesigns;
  const config = window.VCardViewsConfig || {};
  const designs = config.enabled ? config.enabled.map(name => registry.get(name)) : registry.all();
  if (!designs.length || designs.some(design => !design)) throw new Error('Configured VCard design was not registered');
  const data = JSON.parse(document.getElementById('vcard-design-data')?.textContent || '{}');
  const defaultDesign = registry.get(config.default) || designs[0];
  const key = `vcard:${encodeURIComponent(window.VCardUI?.instName || location.pathname)}:view-mode`;
  const pinKey = `${key}:pinned`;
  const PLAYER_IDLE_SECONDS = 5;
  const root = document.documentElement;
  const scope = new AbortController(), {signal} = scope;
  const initialUrl = new URL(location.href);
  const legacyMap = initialUrl.searchParams.get('view') === 'map';
  const requested = legacyMap ? 'list' : initialUrl.searchParams.get('mode');
  if (legacyMap) {
    initialUrl.searchParams.delete('view');
    initialUrl.searchParams.set('mode', 'list');
    history.replaceState(history.state, '', initialUrl);
  }
  let stored = null, pinned = true;
  try { stored = localStorage.getItem(key); pinned = localStorage.getItem(pinKey) !== 'false'; } catch (_) {}
  let selected = registry.get(requested) || (location.hostname.startsWith('m.') && registry.get('list'))
    || registry.get(stored) || defaultDesign;
  let adapter = null;
  let idle = 0, activeController = null, renderedEntry = null;
  const controllers = new Map(), listeners = new Set(), coveredSections = new Map(), textCache = new Map();
  const snapshot = () => window.VCPlayer?.current?.();
  const entry = () => window.VCardCatalog?.get(snapshot()?.openedSong?.entryKey || snapshot()?.playingSong?.entryKey);
  const openedEntry = () => window.VCardCatalog?.get(snapshot()?.openedSong?.entryKey);
  function projectDesign() {
    root.dataset.vcardView = selected.id;
    root.dataset.vcardDesign = selected.name;
    root.dataset.vcardShow = selected.showScenario ? 'on' : 'off';
  }
  projectDesign();
  function activity() {
    if (!adapter || signal.aborted) return;
    clearTimeout(idle); adapter.dock.classList.remove('is-view-player-hidden'); root.dataset.viewPlayerHidden = 'false';
    if (!pinned) idle = setTimeout(() => {
      adapter.dock.classList.add('is-view-player-hidden'); root.dataset.viewPlayerHidden = 'true';
    }, PLAYER_IDLE_SECONDS * 1000);
  }
  function projectButtons() {
    document.querySelectorAll('[data-vcard-view-button]').forEach(button => {
      const active = button.dataset.vcardViewButton === selected.id;
      button.classList.toggle('is-active', active); button.setAttribute('aria-pressed', String(active));
    });
    document.querySelectorAll('[data-vcard-pin]').forEach(button => {
      button.classList.toggle('is-active', pinned); button.setAttribute('aria-pressed', String(pinned));
    });
  }
  function setMode(value) {
    const design = registry.get(value);
    if (!design) return;
    if (design === selected) activeController?.reselect?.();
    const changed = selected !== design;
    selected = design; projectDesign();
    try { localStorage.setItem(key, selected.id); } catch (_) {}
    const url = new URL(location.href);
    if (url.searchParams.has('mode')) { url.searchParams.set('mode', selected.name); history.replaceState(history.state, '', url); }
    const playing = window.VCardCatalog?.get(snapshot()?.playingSong?.entryKey);
    if (changed && playing && !playing.audioOnly && openedEntry()?.entryKey !== playing.entryKey)
      window.VCardCatalogView?.openEntry(playing, { preservePlayback: true });
    projectButtons(); activity(); update();
    document.dispatchEvent(new CustomEvent('vcard:view-change', {detail:{mode:selected.id, design:selected.name}}));
  }
  function songData(item) {
    return data.songs?.[`${item.listId}/${item.localId}`]
      || Object.values(data.songs || {}).find(song => song.song.toLowerCase() === item.songId.toLowerCase()
        && song.release.toLowerCase() === item.releaseId.toLowerCase());
  }
  function songLink(item) {
    const link = document.createElement('a');
    const url = new URL(location.href);
    url.searchParams.set('list', item.listId);
    url.searchParams.set('song', item.localId);
    link.href = url.href;
    link.textContent = item.title || item.songId;
    link.addEventListener('click', event => {
      if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      window.VCardCatalogView?.openEntry(item);
    }, {signal});
    return link;
  }
  async function loadText(item) {
    const song = songData(item), list = data.playlists?.find(list => list.id === song?.list);
    if (!list) throw new Error('Song text is not in the shared catalogue');
    const url = new URL(list.text, new URL('m/', document.baseURI)).href;
    let pending = textCache.get(url);
    if (!pending) {
      pending = window.VCardCrypt?.protectedUrl(url) ? window.VCardCrypt.json(url)
        : fetch(url).then(response => { if (!response.ok) throw new Error(response.status); return response.json(); });
      pending.catch(() => { if (textCache.get(url) === pending) textCache.delete(url); });
    }
    textCache.delete(url); textCache.set(url, pending);
    while (textCache.size > 3) textCache.delete(textCache.keys().next().value);
    return (await pending)[song.textKey] || '';
  }
  function lyrics(html) {
    const result = document.createElement('div'); result.className = 'vcard-lyrics';
    let verse = null;
    for (const line of String(html).split(/<br\s*\/?>/i)) {
      const template = document.createElement('template'); template.innerHTML = line;
      const plain = template.content.textContent.trim();
      for (const node of template.content.querySelectorAll('[src],[href],[poster]'))
        for (const name of ['src','href','poster']) {
          const value = node.getAttribute(name);
          if (value && !value.startsWith('#')) node.setAttribute(name, new URL(value,document.baseURI).href);
        }
      if (!plain || /^\*\s*\*\s*\*$/.test(plain) || plain === '-*-' || /^\d{4}(?:\s*[-–—]\s*(?:\d{4}|\d{2}))?$/.test(plain)) {
        verse = null;
        if (plain && plain !== '-*-') { const note = document.createElement('div'); note.className = 'vcard-text-note'; note.append(template.content); result.append(note); }
      } else {
        if (!verse) { verse = document.createElement('div'); verse.className = 'vcard-verse'; result.append(verse); }
        else verse.append(document.createElement('br'));
        verse.append(template.content);
      }
    }
    return result;
  }
  const player = Object.freeze({
    get audio() { return adapter?.audio; }, activity,
    select(song,list,play) {
      const item = window.VCardCatalog?.find(list,song.textKey) || window.VCardCatalog?.find(song.list,song.textKey);
      if (item && (play || item.entryKey !== snapshot()?.openedSong?.entryKey))
        window.VCardCatalogView?.openEntry(item, { play });
    },
    start: () => window.VCPlayer?.toggle(window.VCardCatalogView?.previewFor(entry())),
    playing: () => window.VCardCatalog?.get(snapshot()?.playingSong?.entryKey),
    seek: time => window.VCPlayer?.seek(time),
    navigate: direction => window.VCardPlayerControls?.requestNavigation(direction,'View'),
    subscribe(listener) { listeners.add(listener); listener(entry()); return () => listeners.delete(listener); },
  });
  function controller() {
    if (!controllers.has(selected.id)) {
      const name = selected.name;
      const media = (page, item = entry()) => {
        const song = item && songData(item);
        const own = page === 'song' && song ? config.songMedia?.[name]?.[song.song]?.[song.release] : null;
        return (own?.length ? own : config.media?.[name]?.[page] || []).map(url => new URL(url,document.baseURI).href);
      };
      const context = Object.freeze({data, signal, audio:adapter.audio, dock:adapter.dock, player, catalog:window.VCardCatalog,
        songData, songLink, loadText, lyrics, media,
        background(node,page) { const source = media(page)[0]; node.style.backgroundImage = source ? `url(${JSON.stringify(source)})` : ''; },
      });
      controllers.set(selected.id, selected.create(context));
    }
    return controllers.get(selected.id);
  }
  function update() {
    if (!adapter || signal.aborted) return;
    const view = controller();
    const activating = activeController !== view;
    if (activeController && activating) activeController.deactivate();
    activeController = view;
    const opened = openedEntry(); renderedEntry = opened?.entryKey || null;
    const playing = window.VCardCatalog?.get(snapshot()?.playingSong?.entryKey);
    const covered = view.render({page:opened?'song':'home', entry:opened || entry(),
      follow: activating ? playing : null});
    root.dataset.vcardCovered = covered ? 'true' : 'false';
    for (const section of document.body.querySelectorAll(':scope > section, :scope > footer, :scope > header')) {
      if (section.hasAttribute('data-vcard-surface')) continue;
      if (covered) { if (!coveredSections.has(section)) coveredSections.set(section,section.inert); section.inert = true; }
      else if (coveredSections.has(section)) { section.inert = coveredSections.get(section); coveredSections.delete(section); }
    }
    for (const listener of listeners) listener(entry());
  }
  function listQueue() {
    const songsByName = new Map(data.audioList || []);
    return (data.audioBlocks || []).flatMap(block => block.files || [block.file]).flatMap(name => {
      const song = data.songs?.[songsByName.get(name)];
      const entry = song && window.VCardCatalog?.find(song.list, song.id);
      return entry?.playable ? [entry] : [];
    });
  }
  function attach({audio,dock,controls,topline}) {
    if (!adapter) {
      adapter = {audio,dock};
      const strip = document.createElement('div'); strip.className = 'vcard-player-reveal'; strip.setAttribute('aria-label','Показать плеер');
      strip.addEventListener('pointermove',activity,{signal}); strip.addEventListener('pointerdown',activity,{signal}); document.body.append(strip);
      const observer = new ResizeObserver(() => root.style.setProperty('--vcard-view-player-height',`${dock.getBoundingClientRect().height}px`));
      observer.observe(dock); signal.addEventListener('abort',()=>observer.disconnect(),{once:true});
      document.addEventListener('vcard:vcplayer-state',()=> {
        if ((openedEntry()?.entryKey || null) !== renderedEntry) update();
        else for (const listener of listeners) listener(entry());
      },{signal});
      document.addEventListener('vcard:song-open',update,{signal}); document.addEventListener('vcard:song-close',update,{signal});
    }
    if (!controls.querySelector('[data-vcard-view-button]')) {
      const buttons = document.createDocumentFragment();
      for (const design of designs) {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'plyr__control plyr__controls__item vcard-view-button';
        button.dataset.vcardViewButton = design.id;
        button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${design.icon}</svg>`;
        button.title = design.label; button.setAttribute('aria-label',design.label);
        button.addEventListener('click',()=>setMode(design.id),{signal}); buttons.append(button);
      }
      controls.prepend(buttons);
      const pin = document.createElement('button'); pin.type = 'button'; pin.className = 'plyr__control plyr__controls__item vcard-view-pin'; pin.dataset.vcardPin = '';
      pin.title = 'Закрепить плеер на экране'; pin.setAttribute('aria-label',pin.title);
      pin.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3h8m-6 0v6l-4 5h12l-4-5V3m-2 11v7" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
      pin.addEventListener('click',()=> { pinned=!pinned; try { localStorage.setItem(pinKey,String(pinned)); } catch (_) {} projectButtons(); activity(); },{signal});
      topline.append(pin);
    }
    projectButtons(); update(); activity();
  }
  document.addEventListener('pointerdown',activity,{capture:true,signal}); document.addEventListener('keydown',activity,{capture:true,signal});
  document.addEventListener('pointermove',event=> { if (event.clientY <= 12) activity(); },{signal});
  window.addEventListener('pagehide',event=> { clearTimeout(idle); if (!event.persisted) { scope.abort(); listeners.clear(); } },{signal});
  window.addEventListener('pageshow',()=> { update(); activity(); },{signal});
  window.VCardViews=Object.freeze({current:()=>selected.id, showEnabled:()=>Boolean(selected.showScenario), set:setMode, attach, listQueue});
})();
