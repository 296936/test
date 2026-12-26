'use strict';

function mp3Date(filename) {
  // risunok_240628.mp3, ded_251028_fx.mp3, rec261214.mp3.
  return filename.match(/^(?:rec|.+_)(\d{6})(?:_.*|fx|cas|war)?\.mp3$/i)?.[1] || '';
}

function trackTitleParts(template, track, fallback = '%Title%', overrides = {}) {
  const song = track.song;
  const fields = {
    ...track.mp3Info,
    title: song?.songTitle || track.title,
    year: song?.year || '',
    details: song?.details || '',
    about: song?.about?.trim() ? ' - ' + song.about.trim() : '',
    tracktitle: track.title,
    tracktit: track.trackYear === undefined ? song?.songTitle || track.title : track.trackTit,
    trackyear: track.trackYear ?? track.trackTit?.slice(song.songTitle.length) ?? '',
    trackdet: track.trackDet,
    mp3name: song?.mp3Name || track.name,
    mp3date: mp3Date(track.name),
    ...overrides,
  };
  let pattern = template || fallback;
  // Совместимость с каталогом до выделения TrackYear.
  pattern = pattern.replace(/%TrackSuffix%/gi, '%TrackYear% %TrackDet%');
  for (const key of ['year', 'details', 'mp3date', 'trackyear', 'trackdet']) {
    if (fields[key]) continue;
    const token = '%' + key + '%';
    pattern = pattern.replace(new RegExp(token + '\\s*,\\s*|,\\s*' + token + '|' + token, 'gi'), '');
  }
  pattern = pattern.replace(/[ \t]*\(\s*\)/g, '')
    .replace(/[ \t]*%About%/gi, fields.about ? '%About%' : '').trimEnd();
  // Вторая часть строки сохраняет пробел перед скобками, если года нет.
  if (fallback) pattern = pattern.trimStart() || fallback;
  const tokens = /%(Title|Year|Details|About|TrackTitle|TrackTit|TrackYear|TrackDet|MP3Name|MP3Date|FileSize|Bitrate|SampleRate|Channels|Duration)%/i;
  return pattern.split(tokens).map((part, i) => {
    const key = i % 2 ? part.toLowerCase() : '';
    return {key, text: key ? fields[key] || '—' : part};
  }).filter(part => part.text);
}

function formatTrackTitle(...args) {
  return trackTitleParts(...args).map(part => part.text).join('');
}

// Спектр текущей записи. Один источник на весь срок жизни <audio>.
function setupWaveform(audio, cassetteActive, wave) {
  const bars = wave.querySelector('.bars');
  const peaks = wave.querySelector('.peaks');
  const heights = new Float32Array(20);
  const bands = new Uint16Array(heights.length + 1);
  let context, analyser, spectrum, frame, lastTime;

  function stop() {
    cancelAnimationFrame(frame);
    frame = undefined;
    lastTime = undefined;
    heights.fill(0);
    bars.removeAttribute('d');
    peaks.removeAttribute('d');
  }

  function draw(now) {
    if (!cassetteActive()) return stop();
    frame = requestAnimationFrame(draw);
    if (wave.style.opacity === '0') return;
    analyser.getByteFrequencyData(spectrum);
    const elapsed = lastTime === undefined ? 100 : now - lastTime;
    lastTime = now;
    // 18 сегментов и 17 зазоров занимают всю высоту SVG (18 × 9 + 17 × 3 = 213). На удар
    // реагируют быстро, опускаются плавно при любой частоте экрана.
    let path = '';
    let tips = '';
    for (let i = 0; i < heights.length; i++) {
      let peak = 0;
      for (let j = bands[i]; j < bands[i + 1]; j++) peak = Math.max(peak, spectrum[j]);
      const target = 18 * peak / 255;
      const response = target > heights[i] ? 35 : 145;
      heights[i] += (target - heights[i]) * (1 - Math.exp(-elapsed / response));
      const segments = Math.round(heights[i]);
      if (!segments) continue;
      const x = 9 + i * 18;
      const top = (segments - 1) * 12;
      if (top) path += `M${x} 0v-${top - 3}`;
      tips += `M${x} ${-top}v-9`;
    }
    bars.setAttribute('d', path);
    peaks.setAttribute('d', tips);
  }

  function start() {
    if (analyser && frame === undefined && cassetteActive()) frame = requestAnimationFrame(draw);
  }

  // Запрашиваем Web Audio при нажатии Play. Подключаем MP3 только после
  // разрешения браузера, иначе штатное воспроизведение остаётся нетронутым.
  async function enable() {
    if (!window.AudioContext || location.protocol === 'file:') return;
    try {
      context ??= new AudioContext();
      if (context.state !== 'running') await context.resume();
      if (!analyser) {
        const node = context.createAnalyser();
        node.fftSize = 4096;
        node.minDecibels = -75;
        // Верх шкалы для пиков отдельных полос, без изменения громкости MP3.
        node.maxDecibels = -30;
        node.smoothingTimeConstant = 0;
        spectrum = new Uint8Array(node.frequencyBinCount);
        // Логарифмическая шкала от басов до верхних частот с учётом частоты дискретизации.
        for (let i = 0; i < bands.length; i++) {
          const hz = 70 * (10000 / 70) ** (i / heights.length);
          const bin = Math.round(hz * node.fftSize / context.sampleRate);
          bands[i] = Math.min(spectrum.length, Math.max(bin, i ? bands[i - 1] + 1 : 1));
        }
        const source = context.createMediaElementSource(audio);
        source.connect(context.destination);
        source.connect(node);
        analyser = node;
      }
      start();
    } catch (error) {
      console.warn('Визуализатор кассеты недоступен', error);
    }
  }
  return {enable, start, stop};
}

function setupHands(audio, soundActive, overlays, wave, cassette) {
  const hands = document.querySelector('.portal .hands');
  // amount = 0 — кассета 100%, EQ 85%, руки скрыты.
  // amount = 1 — кассета 30%, руки 90%, EQ скрыт.
  // Все три слоя меняются синхронно, при остановке возвращаем первый вариант.
  function blend(amount) {
    cassette.style.opacity = String(1 - (1 - .30) * amount);
    hands.style.opacity = String(.90 * amount);
    wave.style.opacity = String(.85 * (1 - amount));
  }
  blend(0);
  const timing = overlays?.hands;
  if (!timing) return () => {};
  const video = hands.querySelector('video');
  const clips = [...new Set(video.dataset.clips.trim().split(/\s+/).filter(Boolean))];
  if (!clips.length) return () => {};

  let start;
  let previous;
  let frame;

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
    // По 1,5 секунды на появление и затухание, максимум по половине показа.
    const fade = Math.min(1.5, duration / 2);
    const elapsed = audio.currentTime - start;
    if (!soundActive() || elapsed < 0 || elapsed >= duration || video.paused || video.error) {
      hide();
      return;
    }
    blend(Math.min(1, elapsed / fade, (duration - elapsed) / fade));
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
      const position = (elapsed * video.playbackRate) % video.duration;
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
function g1HueMatrix(degrees) {
  const row = [0, 120, 240].map(channel =>
    (Math.cos((degrees - channel) * Math.PI / 180) / Math.cos(Math.PI / 6)).toFixed(6)
  ).join(' ') + ' 0 0 ';
  return row.repeat(3) + '0 0 0 1 0';
}

// Заголовок движется вместе с текстом, но не занимает метку куплета.
function lyricsHeading(song) {
  const heading = document.createElement('div');
  heading.className = 'lyrics-heading';
  heading.textContent = (song.playerTitle || song.songTitle) + (song.details ? ' (' + song.details + ')' : '');
  return heading;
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
function setupViewG1Lyrics(audio, screen, soundActive) {
  const roll = document.getElementById('view-g1-lyrics');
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
    if (screen.inert || !roll.childElementCount) return;
    const duration = audio.duration;
    if (!Number.isFinite(duration) || duration <= 0) return;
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
    // Завершающий разделитель не сдвигает время куплетов.
    const tail = roll.lastElementChild;
    if (tail !== verses[verses.length - 1] && points.length) {
      points.push({time: (points.at(-1).time + duration) / 2,
        y: tail.offsetTop + tail.offsetHeight});
    }
    draw();
  }
  let resizeFrame;
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(layout);
  });
  observer.observe(roll);
  observer.observe(roll.parentElement);
  document.fonts.addEventListener('loadingdone', layout);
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
      if (song?.verses?.length) roll.append(lyricsHeading(song));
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
    },
  };
}

function g1PhotoParts(url) {
  return url.split('?')[0].match(/(?:^|\/)([vh])(\d*)\.(?:jpe?g|webp)$/i);
}

function hasViewG1Photo(song) {
  return !!song?.viewG1?.some(url => g1PhotoParts(url)?.[1].toLowerCase() === 'v');
}

// Сопоставляем v1 с h1 по номеру, независимо от расширения и версии файла.
function chooseViewG1Pair(urls) {
  const vertical = [], horizontal = new Map();
  for (const url of urls) {
    const match = g1PhotoParts(url);
    if (!match) continue;
    if (match[1].toLowerCase() === 'v') vertical.push({url, number: match[2]});
    else horizontal.set(match[2], url);
  }
  if (!vertical.length) return null;
  const chosen = vertical[Math.floor(Math.random() * vertical.length)];
  return {portrait: chosen.url, landscape: horizontal.get(chosen.number)};
}

function setupPlayerModes(audio, soundActive, header, setCassetteVisible) {
  const {useThirdColor, g1Hues} = header;
  const screen = document.getElementById('view-g1');
  const lyrics = setupViewG1Lyrics(audio, screen, soundActive);
  const image = screen.querySelector('img');
  if (useThirdColor) {
    // У обоих вариантов одна кривая яркости. Третий цвет применяется до наложения титров.
    const tones = document.getElementById('view-g1-tones').cloneNode(true);
    document.getElementById('view-g1-third').prepend(...tones.children);
  }
  const landscape = matchMedia('(orientation: landscape)');
  let song, pair, photo;

  function setPhotoTint() {
    // В каталоге ключи без добавленной при публикации версии ?v=.
    const hue = g1Hues?.[photo.split('?')[0]];
    // Нейтральное фото и старые каталоги используют обычную тонировку.
    screen.classList.toggle('has-third-color', Number.isFinite(hue));
    if (!Number.isFinite(hue)) return;
    document.getElementById('view-g1-hue-left').setAttribute('values', g1HueMatrix(hue - 30));
    document.getElementById('view-g1-hue-right').setAttribute('values', g1HueMatrix(hue + 30));
  }
  function showViewG1() {
    photo = landscape.matches && pair.landscape ? pair.landscape : pair.portrait;
    // Обе границы считаются от верха кадра. Для каждой ориентации свой файл.
    const filename = photo.split('?')[0].split('/').pop().toLowerCase();
    const [up, down] = song.g1Bounds?.[filename] ?? [0, 100];
    screen.style.setProperty('--tit-up', up + '%');
    screen.style.setProperty('--tit-down', down + '%');
    if (useThirdColor) setPhotoTint();
    if (image.getAttribute('src') !== photo) image.src = photo;
    image.hidden = false;
    lyrics.layout();
  }
  landscape.addEventListener('change', () => {
    if (pair && !screen.inert) showViewG1();
  });
  function switchMode(useViewG1) {
    document.documentElement.classList.toggle('is-view-g1', useViewG1);
    screen.inert = !useViewG1;
    setCassetteVisible(!useViewG1);
    if (useViewG1) showViewG1();
  }
  function showCassette() {
    if (!screen.inert) switchMode(false);
  }
  audio.addEventListener('error', showCassette);
  image.addEventListener('error', () => {
    if (!pair || !photo || image.getAttribute('src') !== photo) return;
    if (photo === pair.landscape) {
      pair.landscape = null;
      showViewG1();
      return;
    }
    image.removeAttribute('src');
    pair = null;
    showCassette();
  });

  return {
    select(selected, stopped) {
      if (song !== selected) image.hidden = true;
      song = selected;
      lyrics.select(song);
      photo = null;
      pair = chooseViewG1Pair(song?.viewG1 ?? []);
      if (!screen.inert) {
        if (stopped || !pair) switchMode(false);
        else showViewG1();
      }
    },
    hasViewG1: () => !!pair,
    showCassette,
    toggleView() {
      if (pair) switchMode(screen.inert);
    },
  };
}

function setupPortal(audio, header, onModeChange) {
  const {cassetteSpeed = 1, handsSpeed = 1, overlays} = header;
  const cassette = document.querySelector('.portal .cassette');
  const wave = document.querySelector('.portal .waveform');
  const reels = cassette.querySelector('video');
  let cassetteVisible = true;
  const handsVideo = document.querySelector('.portal .hands video');

  function showStill() {
    waveform.stop();
    cassette.classList.remove('is-moving');
    reels.pause();
  }

  // Звук управляет кассетой. Загрузка ролика и отказ браузера не задерживают MP3.
  function soundActive() {
    return !audio.paused && !audio.ended && !audio.seeking && !audio.error
      && audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA;
  }
  const cassetteActive = () => cassetteVisible && soundActive();
  const waveform = setupWaveform(audio, cassetteActive, wave);
  function startReels() {
    waveform.start();
    if (!cassetteActive() || !reels.paused) return;
    reels.play().catch(() => { /* При недоступном видео остаётся фотография. */ });
  }
  const resetHands = setupHands(audio, cassetteActive, overlays, wave, cassette);
  // В ViewG1 останавливаем только скрытые видео. Звук и титры продолжаются.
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
      reels.defaultPlaybackRate = reels.playbackRate = track.song?.cassetteSpeed ?? cassetteSpeed;
      handsVideo.defaultPlaybackRate = handsVideo.playbackRate = track.song?.handsSpeed ?? handsSpeed;
      modes.select(track.song, stopped);
    },
    toggleView: modes.toggleView,
    enableWaveform: waveform.enable,
    hasViewG1: modes.hasViewG1,
    showCassette: modes.showCassette,
  };
}

function createPlayer(tracks, queue, header, output, revealTrack) {
  const dock = document.querySelector('.player-dock');
  const {playerTitleTemplate} = header;
  const audio = document.getElementById('audio');
  const {showTrack, toggleView, hasViewG1, showCassette, enableWaveform} = setupPortal(audio, header, updateModes);
  const actions = dock.querySelectorAll('.portal-action');
  const resetPause = new Map();
  const play = document.getElementById('play');
  const playPanel = dock.querySelector('.play-panel');
  const playTitle = playPanel.querySelector('.play-title');
  const playName = playTitle.querySelector('span');
  // Измеряем ширину без масштабирования, в том числе после загрузки PRINTF.
  // Сжимаем только по горизонтали и только при нехватке места.
  function fitPlayTitle() {
    const width = playName.offsetWidth;
    playName.style.transform = width > playTitle.clientWidth
      ? 'scaleX(' + playTitle.clientWidth / width + ')' : '';
  }
  const titleFit = new ResizeObserver(fitPlayTitle);
  titleFit.observe(playTitle);
  titleFit.observe(playName);
  const transport = document.getElementById('transport');
  const stop = document.getElementById('stop');
  const next = document.getElementById('next');
  const root = document.documentElement;
  const catalogKey = document.getElementById('catalog-key');
  const detailsKey = document.getElementById('details-key');
  const textKey = document.getElementById('text-key');
  const g1Key = document.getElementById('g1-key');
  let page = 'catalog';
  let shownId = null;
  let indexScrollY = 0;
  const screen = document.getElementById('view-g1');
  const seek = document.getElementById('seek');
  const volume = document.getElementById('volume');
  const mute = document.getElementById('mute');
  const durationLabel = document.getElementById('duration');
  const title = document.getElementById('track-title');
  const error = document.getElementById('playback-error');
  let current = null;
  let selected = null;
  let pendingVerse;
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
    titleText.textContent = formatTrackTitle(playerTitleTemplate, track, '%Title%',
      track.song?.playerTitle ? {title: track.song.playerTitle} : {});
    tintEmojis(titleText);
    titleRun.replaceChildren(titleText);
    updateTitleScroll();
  }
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

  // В ViewG1 продолжаем показанную песню, даже если в каталоге читали другую.
  function playbackTarget() {
    return screen.inert ? selected : current;
  }
  function updateModes() {
    const playing = !audio.paused && !audio.ended && !audio.error;
    for (const action of actions) {
      action.hidden = !playing;
      if (!playing || screen.contains(action) === screen.inert) resetPause.get(action)();
    }
    const id = playbackTarget();
    const track = tracks.get(id);
    const song = track?.song;
    playPanel.hidden = playing || !track;
    const name = song?.playerTitle || song?.songTitle || track?.title || '';
    if (playName.textContent !== name) playName.textContent = name;
    textKey.disabled = !(song?.cardLyrics ?? song)?.verses?.length;
    title.disabled = textKey.disabled;
    g1Key.disabled = !(id === current ? hasViewG1() : hasViewG1Photo(song));
    // При смене записи возвращаем каталог, если для T2 больше нет текста.
    if (textKey.disabled) root.classList.remove('is-view-t2');
    const nextPage = !screen.inert ? 'G1' : root.classList.contains('is-view-t2') ? 'T2' : 'catalog';
    detailsKey.hidden = nextPage !== 'catalog';
    catalogKey.setAttribute('aria-pressed', nextPage === 'catalog');
    textKey.setAttribute('aria-pressed', nextPage === 'T2');
    g1Key.setAttribute('aria-pressed', nextPage === 'G1');
    if (page !== nextPage || shownId !== id) {
      const returning = page !== nextPage && nextPage === 'catalog';
      page = nextPage;
      shownId = id;
      if (returning) window.scrollTo({top: indexScrollY, behavior: 'instant'});
      dock.dispatchEvent(new CustomEvent('screenchange', {detail: {page, id}}));
    }
    const paused = audio.paused && !audio.ended && !audio.error && current !== null && startedTrack === current;
    const resumeHere = paused && id === current;
    play.classList.toggle('show-pause', resumeHere);
    play.setAttribute('aria-label', resumeHere ? 'Продолжить' : 'Воспроизвести');
    transport.classList.toggle('show-pause', playing || resumeHere);
    stop.disabled = !current;
    transport.setAttribute('aria-label', playing ? 'Пауза' : play.getAttribute('aria-label'));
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
  function resume() {
    const requested = current;
    if (audio.ended) showTrack(tracks.get(current));
    error.textContent = '';
    enableWaveform();
    audio.play().catch(failure => {
      if (current === requested && failure.name !== 'AbortError') {
        showCassette();
        updateModes();
        error.textContent = 'Не удалось воспроизвести MP3.';
      }
    });
  }
  function select(id, autoplay = true) {
    const track = tracks.get(id);
    if (!track) return;
    selected = id;
    if (current !== id) {
      window.tv2Cache?.stopBackground();
      reservedNext = undefined;
      pendingVerse = undefined;
      current = id;
      startedTrack = null;
      showTrack(track);
      audio.src = track.src;
      error.textContent = '';
      showTitle(track);
    }
    if (randomSongs) played.add(id);
    project();
    updateModes();
    if (autoplay) resume();
  }
  // При первом запуске длительность MP3 становится известна только после loadedmetadata.
  function seekVerse() {
    if (pendingVerse === undefined || !Number.isFinite(audio.duration) || !audio.duration) return;
    const song = tracks.get(current)?.song;
    const time = verseStarts(song?.cardLyrics ?? song, audio.duration)[pendingVerse];
    pendingVerse = undefined;
    if (time !== undefined) audio.currentTime = time;
  }
  audio.addEventListener('loadedmetadata', seekVerse);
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
    const graphics = screen.contains(action);
    const delay = 3000;
    let timer;
    let lastX, lastY;
    function hidePause() {
      clearTimeout(timer);
      timer = undefined;
      action.classList.remove('mouse-active');
    }
    resetPause.set(action, hidePause);
    function scheduleHide() {
      clearTimeout(timer);
      timer = setTimeout(hidePause, delay);
    }
    function revealPause() {
      action.classList.add('mouse-active');
      scheduleHide();
    }
    function showPause(event) {
      if (event.pointerType !== 'mouse' || document.hidden) return;
      if (event.clientX === lastX && event.clientY === lastY) return;
      lastX = event.clientX;
      lastY = event.clientY;
      // В G движение не перезапускает ожидание показа. После появления
      // каждое движение даёт ещё три секунды до скрытия.
      if (!graphics || action.classList.contains('mouse-active')) revealPause();
      else timer ??= setTimeout(revealPause, delay);
    }
    // Появление области под неподвижным курсором не считается движением мыши.
    action.addEventListener('pointermove', showPause);
    window.addEventListener('blur', hidePause);
    document.addEventListener('visibilitychange', hidePause);
    action.addEventListener('pointerleave', event => {
      if (event.pointerType !== 'mouse') return;
      lastX = lastY = undefined;
      if (graphics && action.classList.contains('mouse-active')) scheduleHide();
      else hidePause();
    });
    action.addEventListener('click', () => audio.pause());
  }
  play.addEventListener('click', () => select(playbackTarget()));
  transport.addEventListener('click', () => {
    if (audio.paused || audio.ended) select(playbackTarget() ?? queue[0]);
    else audio.pause();
  });
  stop.addEventListener('click', () => {
    if (!current) return;
    // Останавливаем запись плеера, даже если в каталоге читают другую песню.
    audio.pause();
    startedTrack = null;
    pendingVerse = undefined;
    window.tv2Cache?.stopBackground();
    if (audio.error) audio.load();
    else if (audio.currentTime) audio.currentTime = 0;
    error.textContent = '';
    output(null);
    selected = current;
    showTrack(tracks.get(current));
    project();
    updateModes();
    revealTrack(current, true);
  });
  next.addEventListener('click', () => select(reservedNext ?? chooseNext() ?? queue[0]));

  // Навигация не запускает звук. Для G1 нужны задник и тайминг одной записи.
  function openPage(name) {
    if (page === name || (name === 'T2' && textKey.disabled) || (name === 'G1' && g1Key.disabled)) return;
    if (page === 'catalog') indexScrollY = window.scrollY;
    if (name === 'G1' && selected !== current) {
      audio.pause();
      select(selected, false);
    }
    root.classList.toggle('is-view-t2', name === 'T2');
    if (name === 'G1') toggleView();
    else showCassette();
    updateModes();
  }
  catalogKey.addEventListener('click', () => openPage('catalog'));
  textKey.addEventListener('click', () => openPage('T2'));
  title.addEventListener('click', () => openPage('T2'));
  g1Key.addEventListener('click', () => openPage('G1'));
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
      revealTrack(current);
    }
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
    openText() { openPage('T2'); },
    isCurrent(id) { return id === current; },
    playVerse(id, index) {
      select(id, false);
      pendingVerse = index;
      seekVerse();
      if (audio.paused) resume();
    },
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
  const switchRow = dock.querySelector('.view-switch');
  const screen = document.getElementById('view-g1');
  const invertPhoto = document.getElementById('view-g1-invert');
  const originalPhoto = document.getElementById('view-g1-color');
  const controls = dock.querySelector('.player');
  const pin = document.getElementById('player-pin');
  const font = document.getElementById('settings-font-scale');
  const fontLinks = [...font.querySelectorAll('[data-scale]')];
  const about = document.getElementById('details-key');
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
    const {top, width, height} = dock.getBoundingClientRect();
    dock.style.setProperty('--strip-width', width + 'px');
    const controlsHeight = controls.getBoundingClientRect().bottom - top;
    dock.style.setProperty('--controls-height', controlsHeight + 'px');
    dock.style.setProperty('--unit-height', (unit.getBoundingClientRect().bottom - top) + 'px');
    root.style.setProperty('--dock-height', height + 'px');
    alignSettings();
  });
  playerResize.observe(controls);
  playerResize.observe(unit);
  playerResize.observe(switchRow);
  playerResize.observe(dock);
  window.addEventListener('resize', alignSettings);

  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (Number.isFinite(saved?.fontScale)) {
      const scales = fontLinks.map(link => Number(link.dataset.scale));
      fontScale = scales.reduce((closest, scale) =>
        Math.abs(scale - saved.fontScale) < Math.abs(closest - saved.fontScale) ? scale : closest, fontScale);
    }
    if (typeof saved?.showAbout === 'boolean') about.setAttribute('aria-pressed', String(saved.showAbout));
    if (typeof saved?.showBackground === 'boolean') background.checked = saved.showBackground;
    if (typeof saved?.randomColor === 'boolean') randomColor.checked = saved.randomColor;
    if (typeof saved?.randomSong === 'boolean') randomSong.checked = saved.randomSong;
    if (typeof saved?.playerPinned === 'boolean') pin.setAttribute('aria-pressed', saved.playerPinned);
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
    screen.classList.toggle('is-inverted', invertPhoto.checked);
    screen.classList.toggle('is-original', originalPhoto.checked);
    root.style.setProperty('--font-scale', fontScale / 100);
    const showAbout = about.getAttribute('aria-pressed') === 'true';
    root.toggleAttribute('data-hide-about', !showAbout);
    root.toggleAttribute('data-hide-background', !background.checked);
    if (background.checked) loadBackground();
    setRandomSongs(randomSong.checked);
    applyColors();
    return {
      fontScale, showAbout, showBackground: background.checked,
      randomColor: randomColor.checked, randomSong: randomSong.checked, playerPinned,
      invertPhoto: invertPhoto.checked, originalPhoto: originalPhoto.checked,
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
  about.addEventListener('click', () => {
    about.setAttribute('aria-pressed', String(about.getAttribute('aria-pressed') !== 'true'));
    saveSettings();
  });
  for (const control of [invertPhoto, originalPhoto, background, randomColor, randomSong]) {
    control.addEventListener('change', saveSettings);
  }
  return () => {
    if (!randomColor.checked) return;
    colors = chooseDuoColors();
    applyColors();
  };
}
