'use strict';

function mp3Date(filename) {
  // risunok_240628.mp3, ded_251028_fx.mp3, rec261214.mp3.
  return filename.match(/^(?:rec|.+_)(\d{6})(?:_.*|fx|cas|war)?\.mp3$/i)?.[1] || '';
}

function trackTitleParts(template, track) {
  const song = track.song;
  const fields = {
    ...track.mp3Info,
    title: song?.songTitle || track.title,
    details: song?.details || '',
    mp3name: song?.mp3Name || track.name,
    mp3date: mp3Date(track.name),
  };
  let pattern = template || '%Title%';
  for (const key of ['details', 'mp3date']) {
    if (fields[key]) continue;
    const token = '%' + key + '%';
    pattern = pattern.replace(new RegExp(token + '\\s*,\\s*|,\\s*' + token + '|' + token, 'gi'), '');
  }
  pattern = pattern.replace(/[ \t]*\(\s*\)/g, '').trim();
  // Split before substitution so literal macro-like text in a title stays intact.
  return (pattern || '%Title%').split(/(%(?:Title|Details|MP3Name|MP3Date|FileSize|Bitrate|SampleRate|Channels|Duration)%)/i)
    .map((part, i) => {
      if (i % 2 === 0) return {text: part};
      const key = part.slice(1, -1).toLowerCase();
      return {text: fields[key] || '—', isTitle: key === 'title'};
    });
}

function setupHands(audio, soundActive, overlays, cassette) {
  const {cassNormOpacity = .85, cassOverlayOpacity = .65} = overlays ?? {};
  cassette.style.opacity = String(cassNormOpacity);
  const timing = overlays?.hands;
  if (!timing?.opacity) return () => {};
  const hands = document.querySelector('.portal .hands');
  const video = hands.querySelector('video');
  const clips = [...new Set(video.dataset.clips.trim().split(/\s+/).filter(Boolean))];
  if (!clips.length) return () => {};

  let start;
  let previous;
  let frame;

  // Одно время перехода, но независимые уровни непрозрачности у двух слоёв.
  function blend(amount) {
    hands.style.opacity = String(timing.opacity * amount);
    cassette.style.opacity = String(cassNormOpacity + (cassOverlayOpacity - cassNormOpacity) * amount);
  }

  function hide() {
    cancelAnimationFrame(frame);
    blend(0);
    video.pause();
  }

  function reset() {
    hide();
    start = undefined;
    if (video.hasAttribute('src')) {
      video.removeAttribute('src');
      video.load();
    }
  }

  // Отсчёт идёт по времени звучания MP3.
  function paint() {
    if (start === undefined) return;
    const {duration} = timing;
    const fade = Math.min(overlays.fade, duration / 2);
    const elapsed = audio.currentTime - start;
    if (!soundActive() || elapsed < 0 || elapsed >= duration || video.paused || video.error) {
      hide();
      return;
    }
    const amount = fade > 0 ? Math.min(1, elapsed / fade, (duration - elapsed) / fade) : 1;
    blend(amount);
    frame = requestAnimationFrame(paint);
  }

  function sync() {
    if (!soundActive()) return;
    // После паузы или перемотки отсчитываем заново, в ходе песни — от предыдущего старта.
    if (start === undefined || audio.currentTime >= start + timing.duration) {
      const from = start ?? audio.currentTime;
      const previousDuration = start === undefined ? 0 : timing.duration;
      reset();
      const {min, max} = timing;
      start = from + Math.max(previousDuration, min + Math.random() * (max - min));
      // Сразу готовим выбранный ролик. Воспроизведение ждёт своей отметки в MP3.
      const candidates = clips.length > 1 ? clips.filter(src => src !== previous) : clips;
      previous = candidates[Math.floor(Math.random() * candidates.length)];
      video.src = previous;
    }
    const elapsed = audio.currentTime - start;
    if (elapsed < 0 || video.error) return;
    if (Number.isFinite(video.duration) && video.duration > 0) {
      const position = elapsed % video.duration;
      if (!video.seeking && Math.abs(video.currentTime - position) > .3) video.currentTime = position;
    }
    if (video.paused) {
      video.play().catch(error => {
        if (error.name === 'AbortError') return;
        reset();
      });
    }
  }

  video.addEventListener('loadedmetadata', sync);
  video.addEventListener('playing', () => {
    if (video.paused || !soundActive()) return;
    cancelAnimationFrame(frame);
    paint();
  });
  video.addEventListener('error', hide);
  for (const event of ['playing', 'timeupdate', 'seeked']) audio.addEventListener(event, sync);
  for (const event of ['pause', 'waiting', 'seeking', 'ended', 'emptied', 'error', 'abort']) {
    audio.addEventListener(event, reset);
  }
  return reset;
}

const portalTitleTiming = {delay: 5000, duration: 450, easing: 'ease-out', fill: 'forwards'};

function setupPortalLyrics(roll, audio, soundActive, fps) {
  let marks, timer, shown, cass;
  let cues = [];

  function fitCassLine(line) {
    if (!line) return;
    // Измеряем строку в полном кегле с учётом растяжения Fairfax по горизонтали.
    line.style.removeProperty('--cass-fit');
    const available = line.parentElement.getBoundingClientRect().width;
    const width = line.getBoundingClientRect().width;
    if (available > 0 && width > available) {
      line.style.setProperty('--cass-fit', (available / width) + 'em');
    }
  }

  function draw() {
    clearTimeout(timer);
    if (!cues.length) return;
    const time = audio.currentTime;
    const stopped = cass && (audio.ended || (time === 0 && audio.paused));
    const index = stopped ? -1 : cues.findLastIndex(cue => cue.time <= time);
    const current = cues[index];
    if (current !== shown) {
      // CASS заменяет строку целиком, TV сохраняет предыдущие строки над текущей.
      cues.forEach(({line}, i) => line.classList.toggle('is-shown', cass ? i === index : i <= index));
      if (cass) fitCassLine(current?.line);
      else roll.style.transform = `translateY(${-Math.round(current?.offset ?? 0)}px)`;
      shown = current;
    }
    const next = cues[index + 1];
    if (next && soundActive()) {
      const delay = (next.time - time) / audio.playbackRate;
      timer = setTimeout(draw, 1000 * (cass ? delay : Math.min(1 / fps, delay)));
    }
  }

  function layout() {
    clearTimeout(timer);
    cues = [];
    shown = null;
    cass = roll.parentElement.id === 'cass-line';
    if (cass) roll.style.transform = '';
    const duration = audio.duration;
    if (!roll.childElementCount || !Number.isFinite(duration) || duration <= 0) {
      roll.style.transform = '';
      roll.querySelectorAll('.is-shown').forEach(line => line.classList.remove('is-shown'));
      return;
    }
    // Время делим между исходными строками. Переносы внутри строки не меняют её длительность.
    const timed = marks?.length === roll.childElementCount && marks.at(-1) < duration;
    const top = cass ? 0 : roll.getBoundingClientRect().top;
    const style = getComputedStyle(roll);
    const lineHeight = parseFloat(style.lineHeight);
    const intro = cass ? Math.min((portalTitleTiming.delay + portalTitleTiming.duration) / 1000, duration / 2) : 0;
    const groups = timed ? Array.from(roll.children, p => p.children) : [roll.querySelectorAll('span')];
    groups.forEach((lines, index) => {
      const start = timed ? marks[index] : intro;
      const end = timed ? marks[index + 1] ?? duration : duration;
      const step = (end - start) / lines.length;
      Array.from(lines).forEach((line, i) => {
        const time = start + i * step;
        const offset = cass ? 0 : line.getBoundingClientRect().bottom - top + lineHeight * .15;
        cues.push({time, offset, line});
      });
    });
    const lead = parseFloat(style.getPropertyValue('--cass-lead-lines'));
    if (cass && Number.isFinite(lead) && lead !== 0) {
      // Дробная часть опережения учитывает длительность строк на границе куплетов.
      const times = [...cues.map(cue => cue.time), duration];
      cues.forEach((cue, i) => {
        const pos = i - lead;
        const j = Math.max(0, Math.min(Math.floor(pos), cues.length - 1));
        cue.time = times[j] + (pos - j) * (times[j + 1] - times[j]);
      });
    }
    draw();
  }
  const observer = new ResizeObserver(() => {
    if (!cass) return layout();
    // Подбор кегля сам меняет высоту строки. Не меняем её внутри уведомления о размере.
    requestAnimationFrame(() => { if (cass) fitCassLine(shown?.line); });
  });
  audio.addEventListener('durationchange', layout);
  for (const event of ['playing', 'pause', 'waiting', 'seeking', 'seeked', 'ended', 'emptied']) {
    audio.addEventListener(event, draw);
  }
  function select(song) {
    clearTimeout(timer);
    observer.disconnect();
    cues = [];
    marks = song?.trackBand;
    roll.replaceChildren();
    roll.style.transform = '';
    observer.observe(roll);
    for (const text of song?.verses ?? []) {
      const verse = document.createElement('p');
      for (const line of text.split('\n')) {
        const row = document.createElement('span');
        row.textContent = line;
        row.dataset.line = line;
        verse.append(row);
        observer.observe(row);
      }
      roll.append(verse);
    }
    layout();
  }
  return {select, layout};
}

// Проецируем RGB на две оси по сторонам от выбранного оттенка. Сумма весов
// равна нулю для нейтрального серого. Чем ближе цвет к центру, тем сильнее маска.
function flowHueMatrix(degrees) {
  const row = [0, 120, 240].map(channel =>
    (Math.cos((degrees - channel) * Math.PI / 180) / Math.cos(Math.PI / 6)).toFixed(6)
  ).join(' ') + ' 0 0 ';
  return row.repeat(3) + '0 0 0 1 0';
}

function setupPlayerModes(audio, soundActive, header) {
  const {flowSpeed = 4, autoTV = {}, useThirdColor, flowHues} = header;
  // Уже собранные каталоги сохраняют прежнее имя первого интервала до следующего Update.
  const audioTime = autoTV.audio ?? autoTV.rolls ?? 15;
  const flowTime = autoTV.tvflow ?? 60;
  const auto = document.getElementById('mode-auto');
  const cass = document.getElementById('mode-cass');
  const flow = document.getElementById('mode-tv');
  const screen = document.getElementById('flow');
  const display = document.getElementById('cass-line');
  const image = screen.querySelector('img');
  const print = screen.querySelector('.flow-print');
  if (useThirdColor) {
    // У обоих вариантов одна кривая яркости. Третий цвет применяется до наложения титров.
    const tones = document.getElementById('flow-tones').cloneNode(true);
    document.getElementById('flow-third').prepend(...tones.children);
  }
  const roll = document.getElementById('portal-lyrics');
  const lyrics = setupPortalLyrics(roll, audio, soundActive, flowSpeed);
  let song, photo;
  let cycleStart = 0;
  const cycle = audioTime + flowTime;
  auto.title = `Автопереключение — CASS ${audioTime} с, TV ${flowTime} с`;

  function automatic() {
    return auto.getAttribute('aria-pressed') === 'true';
  }
  // Ручное переключение даёт выбранному режиму полный интервал.
  function restartInterval() {
    cycleStart = audio.currentTime - (screen.inert ? 0 : audioTime);
  }
  function syncMode() {
    if (!automatic() || !photo || flow.disabled || !soundActive()) return;
    // Время MP3 останавливается на паузе и при буферизации.
    const elapsed = Math.max(0, audio.currentTime - cycleStart);
    const useFlow = elapsed % cycle >= audioTime;
    if (useFlow === screen.inert) switchMode(useFlow);
  }

  function setPhotoTint() {
    // В каталоге ключи без добавленной при публикации версии ?v=.
    const hue = flowHues?.[photo.split('?')[0]];
    if (!Number.isFinite(hue)) {
      // Нейтральное фото и старые каталоги используют обычную тонировку.
      if (image.parentElement !== print) print.prepend(image);
      return;
    }
    document.getElementById('flow-hue-left').setAttribute('values', flowHueMatrix(hue - 30));
    document.getElementById('flow-hue-right').setAttribute('values', flowHueMatrix(hue + 30));
    if (image.parentElement !== screen) screen.prepend(image);
  }
  function showFlow() {
    if (image.getAttribute('src') !== photo) image.src = photo;
    image.hidden = false;
  }
  function switchMode(useFlow) {
    document.documentElement.classList.toggle('is-flow', useFlow);
    cass.setAttribute('aria-pressed', !useFlow);
    flow.setAttribute('aria-expanded', useFlow);
    screen.inert = !useFlow;
    // После Stop открытый экран можно свернуть до нового запуска записи.
    if (!useFlow && !photo) flow.disabled = true;
    // У кассеты и TV общий текст. Раскрытие экрана не прерывает вращение и показ рук.
    (useFlow ? print : display).append(roll);
    lyrics.layout();
    if (useFlow) showFlow();
  }
  auto.addEventListener('click', () => {
    auto.setAttribute('aria-pressed', !automatic());
    restartInterval();
  });
  cass.addEventListener('click', () => {
    if (screen.inert) document.getElementById('index').scrollIntoView();
    else switchMode(false);
    restartInterval();
  });
  flow.addEventListener('click', () => {
    if (!screen.inert || photo) switchMode(screen.inert);
    restartInterval();
  });
  image.addEventListener('error', () => {
    if (!photo || image.getAttribute('src') !== photo) return;
    flow.disabled = true;
    flow.title = 'Не удалось загрузить фото TV';
    if (!screen.inert) switchMode(false);
  });

  // Одно вертикальное фото на весь запуск, включая паузы и повороты экрана.
  audio.addEventListener('playing', () => {
    if (photo || !song?.flow?.length || !soundActive()) return;
    photo = song.flow[Math.floor(Math.random() * song.flow.length)];
    if (useThirdColor) setPhotoTint();
    flow.disabled = false;
    if (!screen.inert) showFlow();
  });
  for (const event of ['playing', 'timeupdate', 'seeked']) audio.addEventListener(event, syncMode);

  return selected => {
    cycleStart = 0;
    if (song !== selected) image.hidden = true;
    song = selected;
    photo = null;
    if (!screen.inert && (automatic() || !song?.flow?.length)) switchMode(false);
    flow.disabled = screen.inert;
    flow.title = song?.flow?.length ? 'Раскрыть или свернуть TV' : 'У записи нет вертикального фото TV';
    lyrics.select(song);
  };
}

function setupPortal(audio, header) {
  const {cassetteSpeed = 0.5, overlays} = header;
  const portal = document.querySelector('.portal');
  const caption = document.getElementById('portal-title');
  const cassette = document.querySelector('.portal .cassette');
  const reels = cassette.querySelector('video');
  reels.defaultPlaybackRate = cassetteSpeed;
  reels.playbackRate = cassetteSpeed;
  let captionFade;

  // Подбираем наибольший кегль, при котором вся строка помещается в портал.
  function fitCaption() {
    const height = portal.clientHeight;
    if (!height || !portal.clientWidth) return;
    let low = 1;
    let high = Math.floor(height * .76);
    while (low < high) {
      const size = Math.ceil((low + high) / 2);
      caption.style.fontSize = size + 'px';
      if (caption.scrollWidth <= caption.clientWidth && caption.offsetHeight <= height * .92) {
        low = size;
      } else {
        high = size - 1;
      }
    }
    caption.style.fontSize = low + 'px';
  }
  new ResizeObserver(fitCaption).observe(portal);
  document.fonts.ready.then(fitCaption);

  function showStill() {
    cassette.classList.remove('is-moving');
    reels.pause();
  }

  // Звук управляет кассетой. Загрузка ролика и отказ браузера не задерживают MP3.
  function soundActive() {
    return !audio.paused && !audio.ended && !audio.seeking && !audio.error
      && audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA;
  }
  const resetHands = setupHands(audio, soundActive, overlays, cassette);
  const selectSong = setupPlayerModes(audio, soundActive, header);
  function startReels() {
    if (!soundActive() || !reels.paused) return;
    reels.play().catch(() => { /* При недоступном видео остаётся фотография. */ });
  }
  audio.addEventListener('playing', () => {
    if (!soundActive()) return;
    // У каждой записи один показ. Пауза и буферизация не запускают отсчёт заново.
    if (!captionFade) {
      captionFade = caption.animate([{ opacity: 1 }, { opacity: 0 }], portalTitleTiming);
    }
    startReels();
  });
  // При перемотке внутри буфера браузер может не прислать повторное playing.
  audio.addEventListener('seeked', startReels);
  for (const event of ['pause', 'waiting', 'seeking', 'ended', 'emptied', 'error', 'abort']) {
    audio.addEventListener(event, showStill);
  }
  reels.addEventListener('playing', () => {
    if (!reels.paused && soundActive()) {
      cassette.classList.add('is-moving');
    }
  });
  for (const event of ['pause', 'waiting', 'error']) {
    reels.addEventListener(event, () => cassette.classList.remove('is-moving'));
  }

  return track => {
    showStill();
    resetHands();
    selectSong(track.song);
    captionFade?.cancel();
    captionFade = null;
    caption.textContent = track.song?.songTitle || track.title || track.name;
    tintEmojis(caption);
    fitCaption();
  };
}

function createPlayer(tracks, queue, header, output, onNewTrack) {
  // Единственный выбор при инициализации страницы, отдельный от палитры и очереди песен.
  const skins = ['coal', 'paper', 'neon'];
  const dock = document.querySelector('.player-dock');
  dock.classList.add(skins[Math.floor(Math.random() * skins.length)]);
  const {playerTitleTemplate} = header;
  const audio = document.getElementById('audio');
  const showTrack = setupPortal(audio, header);
  const actions = dock.querySelectorAll('.portal-action');
  const play = document.getElementById('play');
  const next = document.getElementById('next');
  const seek = document.getElementById('seek');
  const volume = document.getElementById('volume');
  const mute = document.getElementById('mute');
  const clock = document.getElementById('time');
  const title = document.getElementById('track-title');
  const titleRun = title.querySelector('.track-title-run');
  const titleText = title.querySelector('.track-title-text');
  const error = document.getElementById('playback-error');
  let current = null;
  let reservedNext;
  let startedTrack = null;
  let randomSongs = false;
  const played = new Set();
  let titleScroll;
  let titleCycleWidth;

  function updateTitleScroll() {
    const scrolling = !audio.paused && !audio.ended && !!titleText.textContent;
    title.classList.toggle('is-scrolling', scrolling);
    if (!scrolling) {
      titleScroll?.cancel();
      titleScroll = null;
      while (titleRun.childElementCount > 1) titleRun.lastElementChild.remove();
      return;
    }
    const distance = titleText.getBoundingClientRect().width;
    if (!distance) return;
    // Keep a full viewport of repeats behind the outgoing title, even for short tracks.
    const count = 1 + Math.ceil(title.getBoundingClientRect().width / distance);
    while (titleRun.childElementCount > count) titleRun.lastElementChild.remove();
    while (titleRun.childElementCount < count) {
      const copy = titleText.cloneNode(true);
      copy.setAttribute('aria-hidden', 'true');
      titleRun.append(copy);
    }
    if (titleScroll && distance === titleCycleWidth) return;
    titleScroll?.cancel();
    titleCycleWidth = distance;
    titleScroll = titleRun.animate(
      [{transform: 'translateX(0)'}, {transform: `translateX(-${distance}px)`}],
      {duration: distance / 12.5 * 1000, iterations: Infinity},
    );
  }

  function showTitle(track) {
    const bitrate = track.mp3Info?.bitrate;
    document.getElementById('format-label').textContent = bitrate ? bitrate + ' KBPS' : 'MP3';
    titleText.textContent = trackTitleParts(playerTitleTemplate, track)
      .map(part => part.text).join('');
    tintEmojis(titleText);
    titleRun.replaceChildren(titleText);
    title.title = titleText.textContent;
    updateTitleScroll();
  }

  title.title = titleText.textContent;
  const titleResize = new ResizeObserver(updateTitleScroll);
  titleResize.observe(title);
  titleResize.observe(titleText);

  const format = seconds => {
    const whole = Math.floor(seconds || 0);
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
  };
  const nextId = () => queue[queue.indexOf(current) + 1];

  function randomNextId() {
    const otherTracks = queue.filter(id => id !== current);
    let remaining = otherTracks.filter(id => !played.has(id));
    if (!remaining.length) {
      played.clear();
      remaining = otherTracks;
    }
    return remaining[Math.floor(Math.random() * remaining.length)];
  }

  // Next и автопереход используют ту же запись, которую готовит кэш.
  function chooseNext() {
    return randomSongs ? randomNextId() : nextId();
  }
  function preparePlayback() {
    if (current === null || audio.paused || audio.ended) return;
    reservedNext ??= chooseNext();
    window.tv2Cache?.prepare(tracks.get(current), tracks.get(reservedNext));
  }

  function project() {
    const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
    seek.max = duration || 1;
    seek.value = audio.currentTime;
    seek.style.setProperty('--pos', 100 * seek.value / seek.max + '%');
    volume.style.setProperty('--pos', 100 * volume.value + '%');
    seek.disabled = !duration;
    clock.textContent = `${format(audio.currentTime)} / ${format(duration)}`;
    play.disabled = current === null && queue.length === 0;
    next.disabled = randomSongs ? !queue.some(id => id !== current) : !nextId();
    play.classList.toggle('is-playing', !audio.paused);
    play.setAttribute('aria-label', audio.paused ? 'Воспроизвести' : 'Остановить');
    dock.classList.toggle('running', !audio.paused);
    for (const action of actions) {
      action.disabled = play.disabled;
      action.classList.toggle('is-playing', !audio.paused);
      action.setAttribute('aria-label', audio.paused ? 'Воспроизвести' : 'Пауза');
    }
  }
  function resume() {
    const requested = current;
    if (audio.ended) showTrack(tracks.get(current));
    error.textContent = '';
    audio.play().catch(failure => {
      if (current === requested && failure.name !== 'AbortError') {
        error.textContent = 'Не удалось воспроизвести MP3.';
      }
    });
  }
  function select(id, autoplay = true) {
    const track = tracks.get(id);
    if (!track) return;
    if (current !== id) {
      window.tv2Cache?.stopBackground();
      reservedNext = undefined;
      current = id;
      showTrack(track);
      audio.src = track.src;
      error.textContent = '';
      showTitle(track);
    }
    if (randomSongs) played.add(id);
    project();
    output(current);
    if (autoplay) resume();
  }
  function advance() {
    const id = reservedNext ?? chooseNext();
    if (id) select(id);
    else window.tv2Cache?.stopBackground();
  }
  function startPlayback() {
    if (current === null) advance();
    else resume();
  }
  for (const action of actions) action.addEventListener('click', () => {
    if (audio.paused) startPlayback();
    else audio.pause();
  });
  play.addEventListener('click', () => {
    if (audio.paused) {
      startPlayback();
      return;
    }
    // Stop в верхней строке возвращает запись к началу. Пауза в портале сохраняет позицию.
    window.tv2Cache?.stopBackground();
    audio.pause();
    audio.currentTime = 0;
    showTrack(tracks.get(current));
    project();
  });
  next.addEventListener('click', advance);
  seek.addEventListener('input', () => {
    audio.currentTime = seek.valueAsNumber;
  });
  volume.addEventListener('input', () => {
    audio.muted = false;
    audio.volume = volume.valueAsNumber;
    volume.style.setProperty('--pos', 100 * volume.value + '%');
  });
  mute.addEventListener('click', () => { audio.muted = !audio.muted; });
  audio.addEventListener('volumechange', () => mute.setAttribute('aria-pressed', audio.muted));
  for (const event of ['play', 'pause', 'timeupdate', 'durationchange', 'emptied', 'ended']) {
    audio.addEventListener(event, project);
  }
  audio.addEventListener('play', () => {
    if (current !== startedTrack) {
      startedTrack = current;
      onNewTrack();
    }
    updateTitleScroll();
  });
  audio.addEventListener('playing', preparePlayback);
  audio.addEventListener('pause', updateTitleScroll);
  audio.addEventListener('emptied', updateTitleScroll);
  audio.addEventListener('ended', updateTitleScroll);
  audio.addEventListener('ended', advance);
  audio.addEventListener('error', () => {
    window.tv2Cache?.stopBackground();
    error.textContent = 'Файл MP3 недоступен.';
  });
  project();
  return {
    select,
    setRandomSongs(enabled) {
      if (randomSongs === enabled) return;
      randomSongs = enabled;
      played.clear();
      if (enabled && current !== null) played.add(current);
      reservedNext = undefined;
      window.tv2Cache?.stopBackground();
      if (audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) preparePlayback();
      project();
    },
  };
}

function setupPlayerSettings(loadBackground, setRandomSongs) {
  const root = document.documentElement;
  const dialog = document.getElementById('player-settings');
  const dock = document.querySelector('.player-dock');
  const unit = dock.querySelector('.unit');
  const controls = dock.querySelector('.player');
  const pin = document.getElementById('player-pin');
  const auto = document.getElementById('mode-auto');
  const font = document.getElementById('settings-font-scale');
  const fontLinks = [...font.querySelectorAll('[data-scale]')];
  const about = document.getElementById('settings-show-about');
  const background = document.getElementById('settings-show-background');
  const randomColor = document.getElementById('settings-random-color');
  const randomSong = document.getElementById('settings-random-song');
  const storageKey = 'tv2:player-settings';
  let fontScale = Number(font.querySelector('[aria-current]').dataset.scale);
  let colors;
  function alignSettings() {
    if (!dialog.open) return;
    const {left, bottom, width} = unit.getBoundingClientRect();
    dialog.style.setProperty('--settings-left', `${left}px`);
    dialog.style.setProperty('--settings-top', `${bottom}px`);
    dialog.style.setProperty('--settings-width', `${width}px`);
  }
  document.getElementById('settings-toggle').addEventListener('click', () => {
    dialog.showModal();
    alignSettings();
  });
  const playerResize = new ResizeObserver(() => {
    const controlsHeight = controls.getBoundingClientRect().bottom - unit.getBoundingClientRect().top;
    dock.style.setProperty('--controls-height', controlsHeight + 'px');
    root.style.setProperty('--dock-height', dock.getBoundingClientRect().height + 'px');
    alignSettings();
  });
  playerResize.observe(controls);
  playerResize.observe(dock);
  window.addEventListener('resize', alignSettings);

  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (Number.isFinite(saved?.fontScale)) {
      const scales = fontLinks.map(link => Number(link.dataset.scale));
      fontScale = scales.reduce((closest, scale) =>
        Math.abs(scale - saved.fontScale) < Math.abs(closest - saved.fontScale) ? scale : closest, fontScale);
    }
    if (typeof saved?.showAbout === 'boolean') about.checked = saved.showAbout;
    if (typeof saved?.showBackground === 'boolean') background.checked = saved.showBackground;
    if (typeof saved?.randomColor === 'boolean') randomColor.checked = saved.randomColor;
    if (typeof saved?.randomSong === 'boolean') randomSong.checked = saved.randomSong;
    if (typeof saved?.playerPinned === 'boolean') pin.setAttribute('aria-pressed', saved.playerPinned);
    if (typeof saved?.autoTV === 'boolean') auto.setAttribute('aria-pressed', saved.autoTV);
  } catch (_) { /* The controls also work without storage. */ }

  function applyColors() {
    if (randomColor.checked) {
      colors ??= chooseDuoColors();
      root.style.setProperty('--ink', colors.ink);
      root.style.setProperty('--accent', colors.accent);
    } else {
      colors = null;
      root.style.removeProperty('--ink');
      root.style.removeProperty('--accent');
    }
  }
  function applySettings() {
    for (const link of fontLinks) {
      if (Number(link.dataset.scale) === fontScale) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
    const playerPinned = pin.getAttribute('aria-pressed') === 'true';
    dock.classList.toggle('is-unpinned', !playerPinned);
    root.style.setProperty('--font-scale', fontScale / 100);
    root.toggleAttribute('data-hide-about', !about.checked);
    root.toggleAttribute('data-hide-background', !background.checked);
    if (background.checked) loadBackground();
    setRandomSongs(randomSong.checked);
    applyColors();
    return {
      fontScale, showAbout: about.checked, showBackground: background.checked,
      randomColor: randomColor.checked, randomSong: randomSong.checked, playerPinned,
      autoTV: auto.getAttribute('aria-pressed') === 'true',
    };
  }
  function saveSettings() {
    const settings = applySettings();
    try { localStorage.setItem(storageKey, JSON.stringify(settings)); } catch (_) { /* Keep current changes. */ }
  }
  applySettings();
  auto.addEventListener('click', saveSettings);
  pin.addEventListener('click', () => {
    pin.setAttribute('aria-pressed', pin.getAttribute('aria-pressed') !== 'true');
    saveSettings();
  });
  font.addEventListener('click', event => {
    const link = event.target.closest('[data-scale]');
    if (!link) return;
    event.preventDefault();
    fontScale = Number(link.dataset.scale);
    saveSettings();
  });
  for (const control of [about, background, randomColor, randomSong]) {
    control.addEventListener('change', saveSettings);
  }
  return () => {
    if (!randomColor.checked) return;
    colors = chooseDuoColors();
    applyColors();
  };
}
