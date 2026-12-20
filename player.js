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


// Проецируем RGB на две оси по сторонам от выбранного оттенка. Сумма весов
// равна нулю для нейтрального серого. Чем ближе цвет к центру, тем сильнее маска.
function flowHueMatrix(degrees) {
  const row = [0, 120, 240].map(channel =>
    (Math.cos((degrees - channel) * Math.PI / 180) / Math.cos(Math.PI / 6)).toFixed(6)
  ).join(' ') + ' 0 0 ';
  return row.repeat(3) + '0 0 0 1 0';
}

// Разделители занимают свободную строку между куплетами, без своих меток TrackBand.
function insertVerseBreaks(container, song) {
  if (!song?.verseBreaks?.length) return;
  const verses = container.querySelectorAll('p');
  for (const index of song.verseBreaks) {
    const divider = document.createElement('div');
    divider.className = 'verse-break';
    divider.textContent = '* * *';
    container.insertBefore(divider, verses[index] ?? null);
  }
}

// Для каждого варианта текста без подходящей разметки TrackBand каждая
// исходная строка получает одинаковую долю записи независимо от переносов.
function verseStarts(song, duration) {
  const verses = song?.verses;
  if (!verses?.length || !Number.isFinite(duration) || duration <= 0) return [];
  const marks = song.trackBand;
  if (marks?.length === verses.length && marks.at(-1) < duration) return marks;
  let total = 0;
  const offsets = verses.map(text => {
    const start = total;
    total += text.split('\n').length;
    return start;
  });
  return offsets.map(start => duration * start / total);
}

// Измеряем реальные переносы один раз после смены песни, ширины или шрифта.
// Смещение титров определяем по времени MP3.
function setupTVLyrics(audio, screen, soundActive) {
  const roll = document.getElementById('tv-lyrics');
  let song, frame;
  let points = [];

  function draw() {
    cancelAnimationFrame(frame);
    if (screen.inert || !points.length) return;
    const time = audio.currentTime;
    const i = Math.max(0, points.findLastIndex(point => point.time <= time));
    const a = points[i], b = points[i + 1];
    const y = b ? a.y + (b.y - a.y) * (time - a.time) / (b.time - a.time) : a.y;
    roll.style.transform = `translateY(${-y}px)`;
    if (b && soundActive()) frame = requestAnimationFrame(draw);
  }

  function layout() {
    points = [];
    const duration = audio.duration;
    if (screen.inert || !roll.childElementCount || !Number.isFinite(duration) || duration <= 0) return;
    const verses = roll.querySelectorAll('p');
    const marks = verseStarts(song, duration);
    // Во вступлении первая строка поднимается от нижнего края через маску.
    if (marks[0] > 0) {
      points.push({time: 0, y: roll.offsetTop - roll.parentElement.clientHeight});
    }
    verses.forEach((verse, index) => {
      const lines = verse.children;
      const start = marks[index];
      const end = marks[index + 1] ?? duration;
      Array.from(lines).forEach((line, i) => {
        points.push({time: start + (end - start) * i / lines.length,
          y: line.offsetTop + line.offsetHeight});
      });
    });
    // Завершающий разделитель и год не сдвигают время ни одного куплета.
    const tail = roll.lastElementChild;
    if (tail !== verses[verses.length - 1] && points.length) {
      points.push({time: (points.at(-1).time + duration) / 2,
        y: tail.offsetTop + tail.offsetHeight});
    }
    draw();
  }
  new ResizeObserver(layout).observe(roll);
  audio.addEventListener('durationchange', layout);
  for (const event of ['playing', 'pause', 'waiting', 'seeking', 'seeked', 'ended']) {
    audio.addEventListener(event, draw);
  }
  return {
    layout,
    select(selected) {
      cancelAnimationFrame(frame);
      points = [];
      song = selected;
      roll.replaceChildren();
      roll.style.transform = '';
      for (const text of song?.verses ?? []) {
        const verse = document.createElement('p');
        for (const value of text.split('\n')) {
          const line = document.createElement('span');
          line.textContent = value;
          verse.append(line);
        }
        roll.append(verse);
      }
      insertVerseBreaks(roll, song);
      if (song?.year && roll.childElementCount) {
        const year = document.createElement('div');
        year.className = 'song-year';
        year.textContent = song.year;
        roll.append(year);
      }
    },
  };
}

function tvPhotoParts(url) {
  return url.split('?')[0].match(/(?:^|\/)([vh])(\d*)\.(?:jpe?g|webp)$/i);
}

function hasTVPhoto(song) {
  return !!song?.flow?.some(url => tvPhotoParts(url)?.[1].toLowerCase() === 'v');
}

// Сопоставляем v1 с h1 по номеру, независимо от расширения и версии файла.
function chooseTVPair(urls) {
  const vertical = [], horizontal = new Map();
  for (const url of urls) {
    const match = tvPhotoParts(url);
    if (!match) continue;
    if (match[1].toLowerCase() === 'v') vertical.push({url, number: match[2]});
    else horizontal.set(match[2], url);
  }
  if (!vertical.length) return null;
  const chosen = vertical[Math.floor(Math.random() * vertical.length)];
  return {portrait: chosen.url, landscape: horizontal.get(chosen.number)};
}

function setupPlayerModes(audio, soundActive, header, setCassetteVisible) {
  const {autoTV = {}, useThirdColor, flowHues} = header;
  // Уже собранные каталоги сохраняют прежнее имя первого интервала до следующего Update.
  const audioTime = autoTV.audio ?? autoTV.rolls ?? 15;
  const flowTime = autoTV.tvflow ?? 60;
  const auto = document.getElementById('settings-auto-tv');
  const screen = document.getElementById('flow');
  const lyrics = setupTVLyrics(audio, screen, soundActive);
  const image = screen.querySelector('img');
  if (useThirdColor) {
    // У обоих вариантов одна кривая яркости. Третий цвет применяется до наложения титров.
    const tones = document.getElementById('flow-tones').cloneNode(true);
    document.getElementById('flow-third').prepend(...tones.children);
  }
  const landscape = matchMedia('(orientation: landscape)');
  let song, pair, photo;
  let audioOnly = false;
  let cycleStart = 0;
  const cycle = audioTime + flowTime;
  auto.title = `Экран свёрнут ${audioTime} с, раскрыт ${flowTime} с`;
  // Ручное переключение даёт выбранному режиму полный интервал.
  function restartInterval() {
    cycleStart = audio.currentTime - (screen.inert ? 0 : audioTime);
  }
  function syncMode() {
    if (audioOnly || !auto.checked || !photo || !pair || !soundActive()) return;
    // Время MP3 останавливается на паузе и при буферизации.
    const elapsed = Math.max(0, audio.currentTime - cycleStart);
    const useFlow = elapsed % cycle >= audioTime;
    if (useFlow === screen.inert) switchMode(useFlow);
  }

  function setPhotoTint() {
    // В каталоге ключи без добавленной при публикации версии ?v=.
    const hue = flowHues?.[photo.split('?')[0]];
    // Нейтральное фото и старые каталоги используют обычную тонировку.
    screen.classList.toggle('has-third-color', Number.isFinite(hue));
    if (!Number.isFinite(hue)) return;
    document.getElementById('flow-hue-left').setAttribute('values', flowHueMatrix(hue - 30));
    document.getElementById('flow-hue-right').setAttribute('values', flowHueMatrix(hue + 30));
  }
  function showFlow() {
    photo = landscape.matches && pair.landscape ? pair.landscape : pair.portrait;
    if (useThirdColor) setPhotoTint();
    if (image.getAttribute('src') !== photo) image.src = photo;
    image.hidden = false;
    lyrics.layout();
  }
  landscape.addEventListener('change', () => {
    if (pair && !screen.inert) showFlow();
  });
  let indexScrollY = 0;
  function switchMode(useFlow) {
    // В TV индекс исключён из вёрстки. Запоминаем позицию и для автоматического переключения.
    if (useFlow) indexScrollY = window.scrollY;
    document.documentElement.classList.toggle('is-flow', useFlow);
    if (!useFlow) window.scrollTo({top: indexScrollY, behavior: 'instant'});
    screen.inert = !useFlow;
    setCassetteVisible(!useFlow);
    if (useFlow) showFlow();
  }
  function showCassette() {
    if (!screen.inert) switchMode(false);
  }
  audio.addEventListener('error', showCassette);
  auto.addEventListener('change', restartInterval);
  image.addEventListener('error', () => {
    if (!pair || !photo || image.getAttribute('src') !== photo) return;
    if (photo === pair.landscape) {
      pair.landscape = null;
      showFlow();
      return;
    }
    image.removeAttribute('src');
    pair = null;
    showCassette();
  });

  // Раскрываем экран один раз при старте записи. Продолжение после паузы
  // и перемотка не отменяют ручное сворачивание.
  audio.addEventListener('playing', () => {
    if (audioOnly || photo || !pair || !soundActive()) return;
    if (screen.inert) switchMode(true);
    else showFlow();
    restartInterval();
  });
  for (const event of ['playing', 'timeupdate', 'seeked']) audio.addEventListener(event, syncMode);

  return {
    select(selected, stopped) {
      cycleStart = 0;
      audioOnly = false;
      if (song !== selected) image.hidden = true;
      song = selected;
      lyrics.select(song);
      photo = null;
      pair = chooseTVPair(song?.flow ?? []);
      if (!screen.inert && (stopped || !pair)) switchMode(false);
    },
    hasFlow: () => !!pair,
    showCassette,
    // Явный выбор режима действует и при переключении уже звучащей записи.
    startMode(mode) {
      // Продолжение на том же кадре сохраняет и отсчёт автоматической смены режима.
      if (mode === 'flow' && !screen.inert) return;
      audioOnly = mode === 'audio';
      if (audioOnly && !screen.inert) switchMode(false);
      if (!audioOnly && pair && screen.inert) switchMode(true);
      restartInterval();
    },
  };
}

function setupPortal(audio, header, onModeChange) {
  const {cassetteSpeed = 0.5, overlays} = header;
  const cassette = document.querySelector('.portal .cassette');
  const reels = cassette.querySelector('video');
  let cassetteVisible = true;
  reels.defaultPlaybackRate = cassetteSpeed;
  reels.playbackRate = cassetteSpeed;

  function showStill() {
    cassette.classList.remove('is-moving');
    reels.pause();
  }

  // Звук управляет кассетой. Загрузка ролика и отказ браузера не задерживают MP3.
  function soundActive() {
    return !audio.paused && !audio.ended && !audio.seeking && !audio.error
      && audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA;
  }
  const cassetteActive = () => cassetteVisible && soundActive();
  function startReels() {
    if (!cassetteActive() || !reels.paused) return;
    reels.play().catch(() => { /* При недоступном видео остаётся фотография. */ });
  }
  const resetHands = setupHands(audio, cassetteActive, overlays, cassette);
  // В FLOW останавливаем только скрытые видео. Звук и титры продолжаются.
  const modes = setupPlayerModes(audio, soundActive, header, visible => {
    cassetteVisible = visible;
    onModeChange();
    if (visible) startReels();
    else {
      showStill();
      resetHands();
    }
  });
  audio.addEventListener('playing', startReels);
  // При перемотке внутри буфера браузер может не прислать повторное playing.
  audio.addEventListener('seeked', startReels);
  for (const event of ['pause', 'waiting', 'seeking', 'ended', 'emptied', 'error', 'abort']) {
    audio.addEventListener(event, showStill);
  }
  reels.addEventListener('playing', () => {
    if (!reels.paused && cassetteActive()) {
      cassette.classList.add('is-moving');
    }
  });
  for (const event of ['pause', 'waiting', 'error']) {
    reels.addEventListener(event, () => cassette.classList.remove('is-moving'));
  }

  return {
    showTrack(track, stopped = false) {
      showStill();
      resetHands();
      modes.select(track.song, stopped);
    },
    startMode: modes.startMode,
    hasFlow: modes.hasFlow,
    showCassette: modes.showCassette,
  };
}

function createPlayer(tracks, queue, header, output, revealTrack) {
  const dock = document.querySelector('.player-dock');
  const {playerTitleTemplate} = header;
  const audio = document.getElementById('audio');
  const {showTrack, startMode, hasFlow, showCassette} = setupPortal(audio, header, updateModes);
  const actions = dock.querySelectorAll('.portal-action');
  const modes = dock.querySelector('.playback-modes');
  const buttons = modes.querySelectorAll('button');
  const flowButton = modes.querySelector('[data-mode="flow"]');
  const cassette = document.getElementById('cass');
  const screen = document.getElementById('flow');
  const seek = document.getElementById('seek');
  const volume = document.getElementById('volume');
  const mute = document.getElementById('mute');
  const durationLabel = document.getElementById('duration');
  const title = document.getElementById('track-title');
  const error = document.getElementById('playback-error');
  let current = null;
  let selected = null;
  let reservedNext;
  let startedTrack = null;
  let randomSongs = false;
  const played = new Set();

  const titleRun = title.querySelector('.title-run');
  const titleText = titleRun.querySelector('.title-text');
  let titleScroll, cycleWidth;

  function updateTitleScroll() {
    const scrolling = !audio.paused && !audio.ended && !!titleText.textContent;
    title.classList.toggle('is-scrolling', scrolling);
    if (!scrolling) {
      titleScroll?.cancel();
      titleScroll = null;
      while (titleRun.childElementCount > 1) titleRun.lastElementChild.remove();
      return;
    }

    // Заполняем всю ширину даже коротким названием. Один оборот равен одной копии.
    const width = titleText.getBoundingClientRect().width;
    if (!width) return;
    const copies = 1 + Math.ceil(title.clientWidth / width);
    while (titleRun.childElementCount > copies) titleRun.lastElementChild.remove();
    while (titleRun.childElementCount < copies) {
      const copy = titleText.cloneNode(true);
      copy.setAttribute('aria-hidden', 'true');
      titleRun.append(copy);
    }
    if (titleScroll && width === cycleWidth) return;
    titleScroll?.cancel();
    cycleWidth = width;
    titleScroll = titleRun.animate(
      [{transform: 'translateX(0)'}, {transform: `translateX(-${width}px)`}],
      {duration: width / 12.5 * 1000, iterations: Infinity},
    );
  }

  function showTitle(track) {
    titleText.textContent = trackTitleParts(playerTitleTemplate, track)
      .map(part => part.text).join('');
    title.title = titleText.textContent;
    tintEmojis(titleText);
    titleRun.replaceChildren(titleText);
    updateTitleScroll();
  }
  title.title = titleText.textContent;
  const titleResize = new ResizeObserver(updateTitleScroll);
  titleResize.observe(title);
  titleResize.observe(titleText);
  for (const event of ['playing', 'pause', 'emptied', 'ended']) {
    audio.addEventListener(event, updateTitleScroll);
  }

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

  // Для автоперехода используем запись, которую заранее готовит кэш.
  function chooseNext() {
    return randomSongs ? randomNextId() : nextId();
  }
  function preparePlayback() {
    if (current === null || audio.paused || audio.ended) return;
    reservedNext ??= chooseNext();
    window.tv2Cache?.prepare(tracks.get(current), tracks.get(reservedNext));
  }

  // В FLOW продолжаем показанную песню, даже если в каталоге читали другую.
  function playbackTarget() {
    return screen.inert ? selected : current;
  }
  function updateModes() {
    const playing = !audio.paused && !audio.ended && !audio.error;
    for (const action of actions) {
      action.hidden = !playing;
      if (!playing) action.classList.remove('mouse-active');
    }
    const target = playbackTarget();
    modes.hidden = playing || !target;
    if (modes.hidden) return;
    const surface = screen.inert ? cassette : screen;
    if (modes.parentElement !== surface) surface.append(modes);
    flowButton.hidden = target === current ? !hasFlow() : !hasTVPhoto(tracks.get(target)?.song);
  }
  function project() {
    const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
    seek.max = duration || 1;
    seek.value = audio.currentTime;
    seek.style.setProperty('--pos', 100 * seek.value / seek.max + '%');
    volume.style.setProperty('--pos', 100 * volume.value + '%');
    seek.disabled = !duration;
    seek.setAttribute('aria-valuetext', format(audio.currentTime));
    // У выбранной по ссылке записи MP3 ещё не загружен, длительность уже есть в каталоге.
    durationLabel.textContent = tracks.get(current)?.mp3Info?.duration || format(duration);
  }
  function resume(mode) {
    const requested = current;
    if (audio.ended) showTrack(tracks.get(current));
    if (mode) startMode(mode);
    error.textContent = '';
    audio.play().catch(failure => {
      if (current === requested && failure.name !== 'AbortError') {
        showCassette();
        updateModes();
        error.textContent = 'Не удалось воспроизвести MP3.';
      }
    });
  }
  function select(id, autoplay = true, mode) {
    const track = tracks.get(id);
    if (!track) return;
    selected = id;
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
    updateModes();
    if (autoplay) resume(mode);
  }
  function advance() {
    const id = reservedNext ?? chooseNext();
    if (id) select(id);
    else {
      window.tv2Cache?.stopBackground();
      if (current !== null) showTrack(tracks.get(current), true);
    }
  }
  for (const action of actions) {
    // Убираем только значок. Вся поверхность по-прежнему принимает щелчок.
    let idleTimer;
    function showPause(event) {
      if (event.pointerType !== 'mouse') return;
      clearTimeout(idleTimer);
      action.classList.add('mouse-active');
      idleTimer = setTimeout(() => action.classList.remove('mouse-active'), 3000);
    }
    for (const event of ['pointerenter', 'pointermove', 'pointerdown']) {
      action.addEventListener(event, showPause);
    }
    action.addEventListener('pointerleave', () => {
      clearTimeout(idleTimer);
      action.classList.remove('mouse-active');
    });
    action.addEventListener('click', () => audio.pause());
  }
  for (const button of buttons) {
    button.addEventListener('click', () => {
      select(playbackTarget(), true, button.dataset.mode);
    });
  }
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
    if (event !== 'timeupdate') audio.addEventListener(event, updateModes);
  }
  audio.addEventListener('play', () => {
    if (audio.paused) return;
    output(current);
    if (current !== startedTrack) {
      startedTrack = current;
      revealTrack(current, true);
    }
  });
  audio.addEventListener('pause', () => {
    // Если карточку свернули во время песни, возвращаем выбор для продолжения.
    if (audio.paused && !audio.ended && current && !selected) revealTrack(current, false);
  });
  for (const event of ['pause', 'ended', 'emptied', 'error']) {
    audio.addEventListener(event, () => {
      if (audio.paused || audio.ended || audio.error) output(null);
    });
  }
  audio.addEventListener('playing', preparePlayback);
  audio.addEventListener('ended', advance);
  audio.addEventListener('error', () => {
    window.tv2Cache?.stopBackground();
    updateModes();
    error.textContent = 'Файл MP3 недоступен.';
  });
  project();
  updateModes();
  return {
    // Во время прослушивания можно читать другие песни, не меняя запись в плеере.
    cue(id) {
      selected = id;
      if (id && audio.paused) select(id, false);
      else updateModes();
    },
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
  const useSkins = document.getElementById('settings-use-skins');
  const screen = document.getElementById('flow');
  const invertPhoto = document.getElementById('flow-invert');
  const originalPhoto = document.getElementById('flow-color');
  // Возврат к скинам в той же вкладке сохраняет выбранный при загрузке корпус.
  const skins = ['coal', 'paper', 'neon'];
  const skin = skins[Math.floor(Math.random() * skins.length)];
  const controls = dock.querySelector('.player');
  const pin = document.getElementById('player-pin');
  const auto = document.getElementById('settings-auto-tv');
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
    const {top, height} = unit.getBoundingClientRect();
    const controlsHeight = controls.getBoundingClientRect().bottom - top;
    dock.style.setProperty('--controls-height', controlsHeight + 'px');
    dock.style.setProperty('--unit-height', height + 'px');
    root.style.setProperty('--dock-height', dock.getBoundingClientRect().height + 'px');
    alignSettings();
  });
  playerResize.observe(controls);
  playerResize.observe(unit);
  playerResize.observe(dock);
  window.addEventListener('resize', alignSettings);

  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (Number.isFinite(saved?.fontScale)) {
      const scales = fontLinks.map(link => Number(link.dataset.scale));
      fontScale = scales.reduce((closest, scale) =>
        Math.abs(scale - saved.fontScale) < Math.abs(closest - saved.fontScale) ? scale : closest, fontScale);
    }
    if (typeof saved?.useSkins === 'boolean') useSkins.checked = saved.useSkins;
    if (typeof saved?.showAbout === 'boolean') about.checked = saved.showAbout;
    if (typeof saved?.showBackground === 'boolean') background.checked = saved.showBackground;
    if (typeof saved?.randomColor === 'boolean') randomColor.checked = saved.randomColor;
    if (typeof saved?.randomSong === 'boolean') randomSong.checked = saved.randomSong;
    if (typeof saved?.playerPinned === 'boolean') pin.setAttribute('aria-pressed', saved.playerPinned);
    if (typeof saved?.autoTV === 'boolean') auto.checked = saved.autoTV;
    invertPhoto.checked = saved?.invertPhoto === true;
    originalPhoto.checked = saved?.originalPhoto === true;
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
    dock.classList.toggle(skin, useSkins.checked);
    dock.classList.toggle('plain', !useSkins.checked);
    screen.classList.toggle('is-inverted', invertPhoto.checked);
    screen.classList.toggle('is-original', originalPhoto.checked);
    root.style.setProperty('--font-scale', fontScale / 100);
    root.toggleAttribute('data-hide-about', !about.checked);
    root.toggleAttribute('data-hide-background', !background.checked);
    if (background.checked) loadBackground();
    setRandomSongs(randomSong.checked);
    applyColors();
    return {
      fontScale, useSkins: useSkins.checked, showAbout: about.checked, showBackground: background.checked,
      randomColor: randomColor.checked, randomSong: randomSong.checked, playerPinned,
      autoTV: auto.checked, invertPhoto: invertPhoto.checked, originalPhoto: originalPhoto.checked,
    };
  }
  function saveSettings() {
    const settings = applySettings();
    try { localStorage.setItem(storageKey, JSON.stringify(settings)); } catch (_) { /* Keep current changes. */ }
  }
  applySettings();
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
  for (const control of [useSkins, auto, invertPhoto, originalPhoto, about, background, randomColor, randomSong]) {
    control.addEventListener('change', saveSettings);
  }
  return () => {
    if (!randomColor.checked) return;
    colors = chooseDuoColors();
    applyColors();
  };
}
