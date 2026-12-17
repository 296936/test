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
  output.addEventListener('click', event => {
    const link = event.target.closest('a[data-track]');
    if (!link || event.button || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    player.select(link.dataset.track);
  });
}
