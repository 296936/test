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

// Новый круг начинается только после показа всех баннеров, без повтора на стыке.
function bannerBag(images) {
  const remaining = [];
  let last;
  return () => {
    if (!remaining.length) remaining.push(...images);
    const choices = remaining.length > 1 ? remaining.filter(src => src !== last) : remaining;
    last = choices[Math.floor(Math.random() * choices.length)];
    remaining.splice(remaining.indexOf(last), 1);
    return last;
  };
}

function setupCassOverlays(audio, soundActive, overlays) {
  if (!overlays) return () => {};
  const hands = document.querySelector('.portal .hands');
  const bannerLayer = document.querySelector('.portal .banner');
  const banner = bannerLayer.querySelector('img');
  const video = hands.querySelector('video');
  const clips = [...new Set(video.dataset.clips.trim().split(/\s+/).filter(Boolean))];
  const bannerTiming = overlays.banner;
  const handsTiming = clips.length ? overlays.hands : null;

  let start, timing, layer, drawBanner, nextBanner;
  let previous;
  let frame;

  function hide() {
    cancelAnimationFrame(frame);
    if (layer) layer.style.opacity = '0';
    video.pause();
  }

  function reset() {
    hide();
    start = undefined;
    if (layer === hands || (layer === bannerLayer && !handsTiming)) nextBanner = drawBanner?.();
    layer = null;
    banner.removeAttribute('src');
    if (video.hasAttribute('src')) {
      video.removeAttribute('src');
      video.load();
    }
  }

  // Отсчёт идёт по времени звучания MP3.
  function paint() {
    if (!layer) return;
    const {duration} = timing;
    const fade = Math.min(overlays.fade, duration / 2);
    const elapsed = audio.currentTime - start;
    if (!soundActive() || elapsed < 0 || elapsed >= duration ||
        (layer === hands && (video.paused || video.error))) {
      hide();
      return;
    }
    const amount = fade > 0 ? Math.min(1, elapsed / fade, (duration - elapsed) / fade) : 1;
    layer.style.opacity = String(timing.opacity * amount);
    frame = requestAnimationFrame(paint);
  }

  function sync() {
    if (!soundActive()) return;
    // После паузы или перемотки отсчитываем заново, в ходе песни — от предыдущего старта.
    if (start === undefined || audio.currentTime >= start + timing.duration) {
      const from = start ?? audio.currentTime;
      const previousDuration = start === undefined ? 0 : timing.duration;
      reset();
      timing = nextBanner ? bannerTiming : handsTiming;
      if (!timing) return;
      const {min, max} = timing;
      start = from + Math.max(previousDuration, min + Math.random() * (max - min));
    }
    const elapsed = audio.currentTime - start;
    if (elapsed < -overlays.preload) return;
    // Файлы уже запрошены фоновым кэшем. Здесь готовим к показу только выбранный кадр или ролик.
    if (nextBanner) {
      if (!banner.hasAttribute('src')) banner.src = nextBanner;
      if (elapsed >= 0 && banner.complete) {
        nextBanner = null;
        if (!banner.naturalWidth) {
          reset();
          return;
        }
        layer = bannerLayer;
        paint();
      }
      return;
    }
    if (layer === bannerLayer || !handsTiming) return;
    if (!video.hasAttribute('src')) {
      const candidates = clips.length > 1 ? clips.filter(src => src !== previous) : clips;
      previous = candidates[Math.floor(Math.random() * candidates.length)];
      video.src = previous;
    }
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

  banner.addEventListener('load', sync);
  video.addEventListener('loadedmetadata', sync);
  video.addEventListener('playing', () => {
    if (video.paused || !soundActive()) return;
    layer = hands;
    cancelAnimationFrame(frame);
    paint();
  });
  video.addEventListener('error', hide);
  for (const event of ['playing', 'timeupdate', 'seeked']) audio.addEventListener(event, sync);
  for (const event of ['pause', 'waiting', 'seeking', 'ended', 'emptied', 'error', 'abort']) {
    audio.addEventListener(event, reset);
  }
  return images => {
    reset();
    if (images !== undefined) {
      drawBanner = bannerTiming && images.length ? bannerBag(images) : null;
      nextBanner = drawBanner?.();
    }
  };
}

const portalTitleTiming = {delay: 5000, duration: 450, easing: 'ease-out', fill: 'forwards'};
const portalTitleEnd = (portalTitleTiming.delay + portalTitleTiming.duration) / 1000;

function setupPortalLyrics(roll, audio, soundActive, fps) {
  let marks, timer, frame, shown, lastPixel;
  let cues = [];
  let positions = [];

  function cancelDraw() {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
  }

  // ROLLS двигает весь текст непрерывно. Только границы куплетов
  // меняют скорость, отдельные строки в расчёте не участвуют.
  function drawRolls() {
    const time = audio.currentTime;
    const index = positions.findLastIndex(point => point.time <= time);
    const from = positions[index];
    const to = positions[index + 1];
    let offset = from?.offset ?? 0;
    if (from && to) {
      const progress = (time - from.time) / (to.time - from.time);
      offset += (to.offset - from.offset) * progress;
    }
    const pixel = Math.round(offset);
    if (pixel !== lastPixel) {
      roll.style.transform = `translateX(${-pixel}px)`;
      lastPixel = pixel;
    }
    if (to && soundActive()) frame = requestAnimationFrame(drawRolls);
  }

  function draw() {
    cancelDraw();
    if (positions.length) return drawRolls();
    if (!cues.length) return;
    const time = audio.currentTime;
    const index = cues.findLastIndex(cue => cue.time <= time);
    const current = cues[index];
    if (current !== shown) {
      // Только TVFLOW открывает строки целиком по их меткам.
      cues.forEach(({line}, i) => line.classList.toggle('is-shown', i <= index));
      roll.style.transform = `translateY(${-Math.round(current?.offset ?? 0)}px)`;
      shown = current;
    }
    const next = cues[index + 1];
    if (next && soundActive()) {
      timer = setTimeout(draw, 1000 * Math.min(1 / fps, (next.time - time) / audio.playbackRate));
    }
  }

  function layout() {
    cancelDraw();
    cues = [];
    positions = [];
    shown = null;
    lastPixel = undefined;
    const duration = audio.duration;
    if (!roll.childElementCount || !Number.isFinite(duration) || duration <= 0) {
      roll.style.transform = '';
      return;
    }
    const {top, left, width} = roll.getBoundingClientRect();
    const timed = marks?.length === roll.childElementCount && marks.at(-1) < duration;
    if (roll.parentElement.id === 'cass') {
      const viewport = roll.parentElement.clientWidth;
      // Начало куплета проходит через центр кассеты в момент его метки.
      // На длинном вступлении выпускаем строку справа со скоростью первого куплета.
      if (timed) {
        positions = Array.from(roll.children, (verse, i) => ({
          time: marks[i], offset: viewport / 2 + verse.getBoundingClientRect().left - left,
        }));
      }
      positions.push({time: duration, offset: width + viewport});
      if (!timed) {
        positions.unshift({time: Math.min(portalTitleEnd, duration / 2), offset: 0});
      } else if (marks[0] > 0) {
        const speed = (positions[1].offset - positions[0].offset) / (positions[1].time - marks[0]);
        const entry = marks[0] - viewport / (2 * speed);
        positions.unshift({time: Math.max(0, entry), offset: Math.max(0, -entry * speed)});
      }
      return draw();
    }

    // В TVFLOW делим время куплета поровну между исходными строками.
    const lineHeight = parseFloat(getComputedStyle(roll).lineHeight);
    const groups = timed ? Array.from(roll.children, p => p.children) : [roll.querySelectorAll('span')];
    groups.forEach((lines, index) => {
      const start = timed ? marks[index] : 0;
      const end = timed ? marks[index + 1] ?? duration : duration;
      const step = (end - start) / lines.length;
      Array.from(lines).forEach((line, i) => {
        // Первая строка совпадает с меткой куплета, остальные — со своим шагом.
        const time = start + i * step;
        const offset = line.getBoundingClientRect().bottom - top + lineHeight * .15;
        cues.push({time, offset, line});
      });
    });
    draw();
  }
  const observer = new ResizeObserver(layout);
  audio.addEventListener('durationchange', layout);
  for (const event of ['playing', 'pause', 'waiting', 'seeking', 'seeked', 'ended', 'emptied']) {
    audio.addEventListener(event, draw);
  }
  function select(song) {
    cancelDraw();
    observer.disconnect();
    cues = [];
    positions = [];
    marks = song?.trackBand;
    roll.replaceChildren();
    roll.style.transform = '';
    // Ширина кассеты определяет путь строки даже при неизменном размере букв.
    if (song?.verses?.length) observer.observe(document.getElementById('cass'));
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

function setupPlayerModes(audio, soundActive, header, onModeChange) {
  const {flowSpeed = 4, autoTV = {rolls: 15, tvflow: 60}, useThirdColor, flowHues} = header;
  const auto = document.getElementById('mode-auto');
  const cass = document.getElementById('mode-cass');
  const flow = document.getElementById('mode-flow');
  const screen = document.getElementById('flow');
  const action = document.getElementById('portal-action');
  const portal = action.parentElement;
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
  const cycle = autoTV.rolls + autoTV.tvflow;
  auto.title = `Автопереключение — ROLLS ${autoTV.rolls} с, TVFLOW ${autoTV.tvflow} с`;

  function automatic() {
    return auto.getAttribute('aria-pressed') === 'true';
  }
  // Ручное переключение даёт выбранному режиму полный интервал.
  function restartInterval() {
    cycleStart = audio.currentTime - (screen.hidden ? 0 : autoTV.rolls);
  }
  function syncMode() {
    if (!automatic() || !photo || flow.disabled || !soundActive()) return;
    // Время MP3 останавливается на паузе и при буферизации.
    const elapsed = Math.max(0, audio.currentTime - cycleStart);
    const useFlow = elapsed % cycle >= autoTV.rolls;
    if (useFlow === screen.hidden) switchMode(useFlow);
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
    flow.setAttribute('aria-pressed', useFlow);
    screen.hidden = !useFlow;
    // У режимов общие титры и кнопка. Шрифт и переносы зависят от режима.
    (useFlow ? print : portal).append(roll);
    lyrics.layout();
    (useFlow ? screen : portal).append(action);
    onModeChange(useFlow);
    if (useFlow) showFlow();
  }
  auto.addEventListener('click', () => {
    auto.setAttribute('aria-pressed', !automatic());
    restartInterval();
  });
  cass.addEventListener('click', () => {
    if (screen.hidden) document.getElementById('index').scrollIntoView();
    else switchMode(false);
    restartInterval();
  });
  flow.addEventListener('click', () => {
    if (screen.hidden && photo) switchMode(true);
    restartInterval();
  });
  image.addEventListener('error', () => {
    if (!photo || image.getAttribute('src') !== photo) return;
    flow.disabled = true;
    flow.title = 'Не удалось загрузить фото TVFLOW';
    if (!screen.hidden) switchMode(false);
  });

  // Одно вертикальное фото на весь запуск, включая паузы и повороты экрана.
  audio.addEventListener('playing', () => {
    if (photo || !song?.flow?.length || !soundActive()) return;
    photo = song.flow[Math.floor(Math.random() * song.flow.length)];
    if (useThirdColor) setPhotoTint();
    flow.disabled = false;
    if (!screen.hidden) showFlow();
  });
  for (const event of ['playing', 'timeupdate', 'seeked']) audio.addEventListener(event, syncMode);

  return selected => {
    cycleStart = 0;
    if (song !== selected) image.hidden = true;
    song = selected;
    photo = null;
    flow.disabled = true;
    flow.title = song?.flow?.length ? 'Фото и титры под плеером' : 'У записи нет вертикального фото TVFLOW';
    if (!screen.hidden && (automatic() || !song?.flow?.length)) switchMode(false);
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
    const height = portal.clientHeight * (portal.classList.contains('with-ticker') ? .68 : 1);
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
  let inFlow = false;
  const resetOverlays = setupCassOverlays(audio, () => !inFlow && soundActive(), overlays);
  const selectSong = setupPlayerModes(audio, soundActive, header, active => {
    inFlow = active;
    if (active) {
      showStill();
      resetOverlays();
    } else startReels();
  });
  function startReels() {
    if (inFlow || !soundActive() || !reels.paused) return;
    reels.play().catch(() => { /* При недоступном видео остаётся фотография. */ });
  }
  audio.addEventListener('playing', () => {
    if (!soundActive()) return;
    // У каждой записи один показ. Пауза и буферизация не запускают отсчёт заново.
    if (!captionFade) {
      captionFade = caption.animate([{ opacity: 1 }, { opacity: 0 }], portalTitleTiming);
      portal.classList.add('lyrics-ready');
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
    resetOverlays(track.song?.cass || []);
    selectSong(track.song);
    portal.classList.toggle('with-ticker', !!track.song?.trackBand?.length);
    portal.classList.remove('lyrics-ready');
    captionFade?.cancel();
    captionFade = null;
    caption.textContent = track.song?.songTitle || track.title || track.name;
    tintEmojis(caption);
    fitCaption();
  };
}

function createPlayer(tracks, queue, header, output, onNewTrack) {
  const {playerTitleTemplate} = header;
  const audio = document.getElementById('audio');
  const showTrack = setupPortal(audio, header);
  const portalAction = document.getElementById('portal-action');
  const play = document.getElementById('play');
  const next = document.getElementById('next');
  const seek = document.getElementById('seek');
  const volume = document.getElementById('volume');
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
    seek.disabled = !duration;
    clock.textContent = `${format(audio.currentTime)} / ${format(duration)}`;
    play.disabled = current === null && queue.length === 0;
    next.disabled = randomSongs ? !queue.some(id => id !== current) : !nextId();
    play.classList.toggle('is-playing', !audio.paused);
    play.setAttribute('aria-label', audio.paused ? 'Воспроизвести' : 'Остановить');
    portalAction.disabled = play.disabled;
    portalAction.classList.toggle('is-playing', !audio.paused);
    portalAction.setAttribute('aria-label', audio.paused ? 'Воспроизвести' : 'Пауза');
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
  portalAction.addEventListener('click', () => {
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
    audio.volume = volume.valueAsNumber;
  });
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
    const {left, bottom, width} = dock.getBoundingClientRect();
    dialog.style.setProperty('--settings-left', `${left}px`);
    dialog.style.setProperty('--settings-top', `${bottom}px`);
    dialog.style.setProperty('--settings-width', `${width}px`);
  }
  document.getElementById('settings-toggle').addEventListener('click', () => {
    dialog.showModal();
    alignSettings();
  });
  const playerResize = new ResizeObserver(() => {
    dock.style.setProperty('--controls-height', controls.getBoundingClientRect().height + 'px');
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
