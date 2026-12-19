'use strict';

function element(tag, label, className) {
  const node = document.createElement(tag);
  if (label !== undefined) node.textContent = label;
  if (className) node.className = className;
  return node;
}

// Wrap only emoji in visible text. Leave HTML attributes and embedded code intact.
function tintEmojis(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.parentElement.closest('.emoji, svg, script, style, textarea, noscript') &&
        /[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u.test(node.data)) texts.push(node);
  }
  // Keep modifiers, flags, keycaps and joined emoji in one span.
  const symbols = /\p{Regional_Indicator}{2}|[#*0-9]\ufe0f?\u20e3|\p{Extended_Pictographic}\ufe0f?\p{Emoji_Modifier}?(?:\u200d\p{Extended_Pictographic}\ufe0f?\p{Emoji_Modifier}?)*/gu;
  for (const node of texts) {
    const parts = [];
    let start = 0;
    for (const match of node.data.matchAll(symbols)) {
      parts.push(node.data.slice(start, match.index), element('span', match[0], 'emoji'));
      start = match.index + match[0].length;
    }
    if (start) node.replaceWith(...parts, node.data.slice(start));
  }
}

function cloneBlock(id) {
  return document.getElementById(id).content.firstElementChild.cloneNode(true);
}

function songRow(song, track, template, first) {
  const row = cloneBlock('song');
  const link = row.querySelector('[data-track]');
  link.href = '?track=' + encodeURIComponent(track.id);
  link.dataset.track = track.id;
  link.querySelector('strong').textContent = song.songTitle;
  const icon = link.querySelector('.track-icon');
  if (song.emoji || song.mp3Icon) {
    row.classList.add('has-icon');
    if (song.emojiSrc) {
      const img = element('img', undefined, 'emoji');
      img.alt = song.emoji;
      img.src = song.emojiSrc;
      icon.append(img);
    } else {
      icon.append(song.mp3Icon ? cloneBlock('recording-icon') : element('span', song.emoji, 'emoji'));
    }
  } else icon.remove();

  // A prefix before %Title% and details after it both stay outside the link.
  const parts = trackTitleParts(template, {...track, song});
  const at = parts.findIndex(part => part.isTitle);
  const details = row.querySelector('.track-details');
  if (at > 0) {
    const prefix = details.cloneNode(false);
    prefix.textContent = parts.slice(0, at).map(part => part.text).join('');
    link.before(prefix);
  }
  details.textContent = parts.slice(at + 1).map(part => part.text).join('');
  if (!details.textContent) details.remove();
  const about = row.querySelector('.song-about');
  if (first && song.about) about.textContent = song.about;
  else about.remove();
  return row;
}

function setupSongPanel(output, tracks, player) {
  const tools = cloneBlock('song-tools');
  const text = cloneBlock('song-lyrics');
  const play = tools.querySelector('.song-audio');
  const flow = tools.querySelector('.song-flow');
  const audio = document.getElementById('audio');
  const dock = document.querySelector('.player-dock');
  let selected, currentVerse;
  let starts = [];
  let pendingHeading = false;

  function revealSong() {
    if (!selected || !output.offsetHeight) return;
    // Учитываем и частично убранную вверх панель при откреплённом плеере.
    const top = dock.getBoundingClientRect().bottom + 10;
    if (pendingHeading) {
      pendingHeading = false;
      const heading = selected.closest('.song-summary').getBoundingClientRect();
      window.scrollBy({top: heading.top - top, behavior: 'instant'});
    }
    if (!currentVerse) return;
    const verse = currentVerse.getBoundingClientRect();
    const bottom = window.innerHeight - 10;
    if (verse.top >= top && verse.bottom <= bottom) return;
    // Большой куплет начинаем сразу под плеером, короткий оставляем ближе к центру.
    const space = Math.max(0, bottom - top - verse.height);
    window.scrollBy({
      top: verse.top - top - space / 3,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  }
  // В FLOW каталог скрыт. Возвращаясь, показываем актуальный куплет и новую песню.
  let hidden = false;
  new ResizeObserver(([entry]) => {
    const wasHidden = hidden;
    hidden = !entry.contentRect.height;
    if (wasHidden && !hidden) revealSong();
  }).observe(output);

  function syncVerse() {
    // Открытая карточка может отличаться от записи в плеере.
    const playing = selected?.hasAttribute('aria-current') && !audio.paused && !audio.ended && !audio.error;
    const index = playing ? starts.findLastIndex(time => time <= audio.currentTime) : -1;
    const verse = text.children[index];
    if (verse === currentVerse) return;
    currentVerse?.classList.remove('is-current');
    currentVerse = verse;
    currentVerse?.classList.add('is-current');
    if (currentVerse) revealSong();
  }
  function updateTiming() {
    starts = verseStarts(tracks.get(selected?.dataset.track)?.song, audio.duration);
    syncVerse();
  }
  audio.addEventListener('durationchange', updateTiming);
  for (const event of ['playing', 'timeupdate', 'seeking', 'seeked', 'pause', 'ended', 'emptied', 'error']) {
    audio.addEventListener(event, syncVerse);
  }

  function showLyrics(song) {
    text.replaceChildren();
    if (!song.verses?.length) {
      text.textContent = song.details || 'Текст отсутствует.';
      return;
    }
    for (const verse of song.verses) {
      // В каталоге каждая исходная строка начинается с прописной. Титры TV не меняем.
      const paragraph = verse.replace(/(^|[.!?…])([^\p{L}\d]*)(\p{L})/gmu,
        (_, stop, prefix, letter) => stop + prefix + letter.toUpperCase())
        .replace(/([^.!?…])\n/g, '$1. ').replaceAll('\n', ' ')
        .replace(/[.…]+$/, '') + '…';
      text.append(element('p', paragraph));
    }
    if (song.year) text.append(element('p', song.year));
  }

  play.addEventListener('click', () => player.play(selected.dataset.track, 'audio'));
  flow.addEventListener('click', () => player.play(selected.dataset.track, 'flow'));

  function select(link) {
    if (link !== selected) {
      selected?.setAttribute('aria-expanded', 'false');
      selected?.closest('.song-entry').classList.remove('is-selected');
      selected = link;
      selected.setAttribute('aria-expanded', 'true');
      const entry = link.closest('.song-entry');
      entry.classList.add('is-selected');
      const {song} = tracks.get(link.dataset.track);
      pendingHeading = true;
      entry.querySelector('.song-name').prepend(tools);
      entry.append(text);
      showLyrics(song);
      flow.disabled = !hasTVPhoto(song);
      flow.title = flow.disabled ? 'У записи нет вертикального фото' : 'Запустить с фоном и титрами';
      player.cue(link.dataset.track);
      updateTiming();
    }
    if (pendingHeading) revealSong();
  }
  output.addEventListener('click', event => {
    const row = event.target.closest('.song-summary');
    if (!row || tools.contains(event.target) || event.button || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    const link = row.querySelector('[data-track]');
    if (link === selected) {
      // Сворачиваем карточку, сохраняя позицию и состояние плеера.
      link.setAttribute('aria-expanded', 'false');
      row.closest('.song-entry').classList.remove('is-selected');
      tools.remove();
      text.remove();
      selected = null;
      updateTiming();
    } else {
      select(link);
    }
  });
  return select;
}

function renderIndex(catalog, tracks, player) {
  const output = document.getElementById('index');
  const fragment = document.createDocumentFragment();
  for (const album of catalog.collections) {
    const section = cloneBlock('collection');
    section.querySelector('[data-label]').textContent = album.title;
    const count = section.querySelector('.album-count');
    if (album.songCount != null) count.textContent = album.songCount;
    else count.remove();
    const list = section.querySelector('.entries');
    function appendInserts(position) {
      for (const html of album.inserts?.[position] || []) {
        const row = cloneBlock('insert');
        row.innerHTML = html;
        list.append(row);
      }
    }
    for (const [position, song] of album.songs.entries()) {
      appendInserts(position);
      for (const [index, id] of song.tracks.entries()) {
        list.append(songRow(song, tracks.get(id), catalog.header.indexTitleTemplate, index === 0));
      }
    }
    appendInserts(album.songs.length);
    if (list.childElementCount) fragment.append(section);
  }
  if (!fragment.childElementCount) fragment.append(element('p', 'MP3 пока нет.'));
  output.replaceChildren(fragment);
  return setupSongPanel(output, tracks, player);
}
