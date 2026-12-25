'use strict';

(() => {
  const catalog = vcardCatalog;
  const header = catalog.header;
  document.title = header.title;
  document.querySelector('meta[name=robots]').content = header.robots;
  document.querySelector('#track-title .title-text').textContent = header.startup;
  document.querySelector('.settings-header h2').textContent = header.startup;
  const palette = document.createElement('style');
  palette.textContent = ':root { --ink:' + header.text + '; --accent:' + header.accent + '; }';
  document.head.append(palette);
  const tracks = new Map(catalog.tracks.map(track => [track.id, track]));
  const unique = new Set();
  for (const album of catalog.collections) {
    for (const song of album.songs) {
      for (const id of song.tracks) {
        tracks.get(id).song = song;
        unique.add(id);
      }
    }
  }
  const surface = document.querySelector('main');
  const photo = chooseBackground(catalog.header.photos);
  const pagePhoto = document.getElementById('page-photo');
  const player = createPlayer(tracks, [...unique], catalog.header, projectTrack, (id, reselect = false) => {
    if (!reselect) recolor();
    // Стоп возвращает выбор к записи плеера без смены палитры.
    const rows = links.get(id);
    const active = rows?.find(link => link.closest('.is-selected'));
    if (rows && (reselect || !active)) selectRow(active ?? rows[0], reselect);
  });
  const recolor = setupPlayerSettings(() => {
    if (!photo || pagePhoto.hasAttribute('src')) return;
    const backdrop = document.getElementById('photo-backdrop');
    pagePhoto.addEventListener('load', () => {
      // Fit once. Resizing the window only changes the visible crop.
      const {clientWidth, clientHeight} = document.documentElement;
      const width = Math.min(clientWidth, clientHeight * pagePhoto.naturalWidth / pagePhoto.naturalHeight);
      backdrop.style.setProperty('--photo-width', `${width}px`);
      backdrop.hidden = false;
    }, {once: true});
    pagePhoto.src = photo;
  }, player.setRandomSongs);
  const selectRow = renderIndex(catalog, tracks, player);
  const links = new Map();
  for (const link of surface.querySelectorAll('a[data-track]')) {
    if (!links.has(link.dataset.track)) links.set(link.dataset.track, []);
    links.get(link.dataset.track).push(link);
  }
  let previousTrack;
  tintEmojis(document.body);

  function chooseBackground(photos) {
    if (photos.length < 2) return photos[0];
    const key = `tv2:background:${location.pathname}`;
    let previous;
    try { previous = sessionStorage.getItem(key); } catch (_) { /* Storage can be disabled. */ }
    const candidates = photos.filter(url => url !== previous);
    const selected = candidates[Math.floor(Math.random() * candidates.length)];
    try { sessionStorage.setItem(key, selected); } catch (_) { /* Selection still works. */ }
    return selected;
  }

  function projectTrack(active) {
    for (const link of links.get(previousTrack) || []) link.removeAttribute('aria-current');
    for (const link of links.get(active) || []) link.setAttribute('aria-current', 'true');
    previousTrack = active;
  }

  // Direct links select a track without starting audio.
  const search = new URLSearchParams(location.search);
  const filename = search.get('mp3')?.toLowerCase();
  const collectionId = search.get('list')?.toLowerCase();
  const songId = search.get('song')?.toLowerCase();
  const collection = catalog.collections.find(item => item.id.toLowerCase() === collectionId);
  const linkedId = tracks.get(search.get('track'))?.id
    || catalog.tracks.find(track => track.name.toLowerCase() === filename)?.id
    || collection?.songs.find(song => song.id.toLowerCase() === songId)?.tracks[0];
  if (linkedId) selectRow(links.get(linkedId)[0]);
})();
