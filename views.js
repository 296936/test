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

  // Переключаем только Details. Остальные поля шаблона сохраняем в обоих режимах.
  function addFields(record, mode) {
    const parts = trackTitleParts(template, {...track, song: record});
    const at = parts.findIndex(part => part.isTitle);
    const before = at > 0 ? parts.slice(0, at).map(part => part.text).join('') : '';
    const after = parts.slice(at + 1).map(part => part.text).join('');
    if (before) link.before(element('span', before, 'track-details' + mode));
    if (after) link.after(element('span', after, 'track-details' + mode));
  }
  // У каждого MP3 релиза свой RecLev. Добавляем его только в подпись каталога.
  const details = [song.details, track.recLev].filter(Boolean).join(', ');
  if (details && /%Details%/i.test(template)) {
    addFields({...song, details}, ' without-about');
    addFields({...song, details: ''}, ' with-about');
  } else addFields(song, '');
  const about = row.querySelector('.song-about');
  if (first && song.about) about.textContent = song.about;
  else about.remove();
  return row;
}

function setupSongPanel(output, tracks, player) {
  const text = document.getElementById('song-text');
  const audio = document.getElementById('audio');
  const dock = document.querySelector('.player-dock');
  let selected, currentVerse;
  let textId = null;
  let starts = [];
  let paragraphs = [];

  function revealSong() {
    if (!selected || !output.offsetHeight) return;
    const row = selected.closest('.song-summary').getBoundingClientRect();
    const top = dock.getBoundingClientRect().bottom + 10;
    if (row.top < top || row.bottom > window.innerHeight) {
      window.scrollBy({top: row.top - top, behavior: 'instant'});
    }
  }

  // Текст можно читать независимо от звучащей песни. Следим только за её куплетами.
  function syncVerse() {
    if (!textId) return;
    const playing = player.isCurrent(textId) && !audio.paused && !audio.ended && !audio.error;
    const index = playing ? starts.findLastIndex(time => time <= audio.currentTime) : -1;
    const verse = paragraphs[index];
    if (verse === currentVerse) return;
    currentVerse?.classList.remove('is-current');
    currentVerse = verse;
    if (!verse) return;
    verse.classList.add('is-current');
    // Верх видимой части страницы зависит от положения закреплённой кассеты.
    const top = dock.getBoundingClientRect().bottom + 10;
    const bottom = window.innerHeight - 10;
    const rect = verse.getBoundingClientRect();
    if (rect.top < top || rect.bottom > bottom) {
      window.scrollBy({top: rect.top - top - Math.max(0, bottom - top - rect.height) / 3,
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
    }
  }
  function updateTiming() {
    if (!textId) return;
    const song = tracks.get(textId).song;
    starts = verseStarts(song?.cardLyrics ?? song, audio.duration);
    syncVerse();
  }
  audio.addEventListener('durationchange', updateTiming);
  for (const event of ['playing', 'timeupdate', 'seeking', 'seeked', 'pause', 'ended', 'emptied', 'error']) {
    audio.addEventListener(event, syncVerse);
  }

  function showLyrics(song) {
    currentVerse = undefined;
    text.replaceChildren();
    const lyrics = song.cardLyrics ?? song;
    const verseTexts = lyrics.verses.map(verse => {
      // В редакторской версии уже расставлены знаки препинания.
      if (song.cardLyrics) return verse.replaceAll('\n', ' ');
      return verse.replace(/(^|[.!?…])([^\p{L}\d]*)(\p{L})/gmu,
        (_, stop, prefix, letter) => stop + prefix + letter.toUpperCase())
        .replace(/([^.!?…])\n/g, '$1. ').replaceAll('\n', ' ')
        .replace(/[.…]+$/, '') + '…';
    });
    verseTexts.forEach((paragraph, index) => {
      const p = element('p', paragraph);
      p.dataset.verse = index;
      p.tabIndex = 0;
      p.setAttribute('role', 'button');
      p.title = 'Воспроизвести с этого куплета';
      text.append(p);
    });
    insertVerseBreaks(text, lyrics);
    if (lyrics.year) text.append(element('p', lyrics.year));
    paragraphs = text.querySelectorAll('[data-verse]');
  }

  function playVerse(event) {
    const p = event.target.closest('[data-verse]');
    if (!p || (event.type === 'keydown' && !['Enter', ' '].includes(event.key))) return;
    if (event.type === 'click' && !window.getSelection().isCollapsed) return;
    event.preventDefault();
    player.playVerse(textId, Number(p.dataset.verse));
  }
  text.addEventListener('click', playVerse);
  text.addEventListener('keydown', playVerse);

  function select(link, reselect = false) {
    if (link !== selected) {
      selected?.closest('.song-entry').classList.remove('is-selected');
      selected = link;
      link.closest('.song-entry').classList.add('is-selected');
      player.cue(link.dataset.track);
    }
    if (reselect && textId) window.scrollTo({top: 0, behavior: 'instant'});
    revealSong();
  }

  dock.addEventListener('screenchange', ({detail: {page, id}}) => {
    textId = page === 'T2' ? id : null;
    if (textId) {
      showLyrics(tracks.get(textId).song);
      window.scrollTo({top: 0, behavior: 'instant'});
      updateTiming();
    } else if (page === 'catalog') revealSong();
  });
  output.addEventListener('click', event => {
    const row = event.target.closest('.song-summary');
    if (!row || event.button || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    const link = row.querySelector('[data-track]');
    select(link);
    // Значок, описание и поля только выбирают песню. Название открывает текст.
    if (event.target === link || event.target.closest('strong')) player.openText();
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
