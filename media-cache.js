'use strict';

window.tv2Cache = (() => {
  const basePath = new URL('.', location.href).pathname;
  const plural = new Intl.PluralRules('ru');
  const status = document.getElementById('cache-status');
  const preload = document.getElementById('cache-preload');
  const clear = document.getElementById('cache-clear');
  const details = document.getElementById('cache-details');
  const list = document.getElementById('cache-files');
  const audio = document.getElementById('audio');
  const {name, sizes, lookup, complete} = tv2Media;
  // Общие медиа из того же манифеста, что использует sw.js, включая все ролики рук.
  const shared = [...sizes.keys()].filter(key => !new URL(key).pathname.startsWith(basePath + 'coll/'));
  const session = new Map();
  const saved = new Set();
  const failures = new Map();
  const pending = new Map();
  let background;
  let queueTail = Promise.resolve();
  let generation = 0;
  let revision = 0;
  let ready = false;
  let loading = false;
  let clearing = false;
  let channel;
  let clearedAt = -1;

  function size(bytes) {
    return bytes < 1048576 ? Math.ceil(bytes / 1024) + ' КБ' :
      (bytes / 1048576).toLocaleString('ru', {maximumFractionDigits: 1}) + ' МБ';
  }
  function summary(keys) {
    let count = 0, bytes = 0;
    for (const key of keys) {
      count++;
      bytes += sizes.get(key);
    }
    const unit = {one: 'файл', few: 'файла', many: 'файлов'}[plural.select(count)];
    return count + ' ' + unit + ' · ' + size(bytes);
  }
  document.getElementById('cache-total').textContent = summary(sizes.keys());

  function render() {
    preload.disabled = !ready || clearing || loading || !sizes.size;
    clear.disabled = !ready || clearing;
    const hits = [...session.values()].filter(Boolean).length;
    document.getElementById('cache-session').textContent =
      'запрошено ' + session.size + ', из кэша ' + hits + ', загружено ' + (session.size - hits);
    document.getElementById('cache-saved').textContent = ready ? summary(saved) : '—';
    if (list.hidden) return;
    const rows = [];
    for (const [url, bytes] of sizes) {
      const row = document.createElement('li');
      row.textContent = decodeURIComponent(new URL(url).pathname.slice(basePath.length));
      const info = document.createElement('small');
      const state = failures.get(url) || (saved.has(url) ? 'в кэше' :
        pending.has(url) ? 'загрузка' : ready ? 'нет в кэше' : '—');
      info.textContent = size(bytes) + ' · ' + state;
      row.append(info);
      rows.push(row);
    }
    list.replaceChildren(...rows);
  }
  details.addEventListener('click', () => {
    list.hidden = !list.hidden;
    details.setAttribute('aria-expanded', String(!list.hidden));
    render();
  });

  async function refresh() {
    const current = ++revision;
    try {
      const cache = await caches.open(name);
      const keys = await cache.keys();
      if (current !== revision || clearing) return;
      saved.clear();
      // This cache is private to TV2. Only complete responses are ever put here.
      for (const key of keys) if (sizes.has(key.url)) saved.add(key.url);
      ready = true;
    } catch (_) {
      if (current !== revision) return;
      ready = false;
      status.textContent = 'Браузер запретил доступ к кэшу.';
    }
    render();
  }

  function record(key, hit) {
    if (!key || !sizes.has(key) || clearing) return;
    // Count each URL once. Only the worker or a Cache Storage read confirms a hit.
    if (!session.has(key) || hit) session.set(key, hit);
  }

  async function store(key, controller, epoch) {
    const cache = await caches.open(name);
    if (epoch !== generation || controller.signal.aborted) return;
    const cached = await cache.match(key);
    if (epoch !== generation || controller.signal.aborted) return;
    if (complete(cached)) {
      if (!session.has(key)) record(key, true);
    } else {
      const timeout = setTimeout(() => controller.abort(), 60000);
      try {
        const response = await fetch(key, {signal: controller.signal, cache: 'force-cache'});
        if (epoch !== generation || controller.signal.aborted) return;
        if (!complete(response)) throw new Error('HTTP ' + response.status);
        const length = response.headers.get('Content-Length');
        if (length && !response.headers.has('Content-Encoding') && Number(length) !== sizes.get(key)) {
          throw new Error('Размер файла изменился');
        }
        await cache.put(key, response);
      } finally {
        clearTimeout(timeout);
      }
      if (epoch !== generation) return;
      record(key, false);
      for (const old of await cache.keys(key, {ignoreSearch: true})) {
        if (old.url !== key && epoch === generation) await cache.delete(old);
      }
    }
    if (epoch !== generation) return;
    revision++;
    saved.add(key);
    failures.delete(key);
  }

  function save(key, automatic = false) {
    if (!key || clearing) return;
    const existing = pending.get(key);
    if (existing) {
      // Прогрузка вручную и фактически показанный файл переживают смену песни.
      if (!automatic) existing.automatic = false;
      return existing.task;
    }
    const epoch = generation;
    const controller = new AbortController();
    const task = store(key, controller, epoch).catch(error => {
      if (pending.get(key)?.controller !== controller) return;
      const reason = error.name === 'QuotaExceededError' ? 'недостаточно места' :
        error.name === 'AbortError' ? 'истекло время ожидания' :
        error.name === 'Error' ? error.message : 'не удалось сохранить';
      failures.set(key, reason);
      if (!loading) status.textContent = 'Ошибка кэша · ' + reason + '. См. «Детали».';
    }).finally(() => {
      if (pending.get(key)?.controller !== controller) return;
      pending.delete(key);
      if (!loading) {
        render();
        channel?.postMessage('update');
      }
    });
    pending.set(key, {controller, task, automatic});
    return task;
  }

  function stopBackground() {
    background = null;
    for (const [key, work] of pending) {
      if (!work.automatic) continue;
      pending.delete(key);
      work.controller.abort();
    }
  }

  function pictures(song) {
    return [...(song?.cass || []), ...(song?.flow || []), song?.emojiSrc];
  }

  // Одна фоновая очередь на плеер. Она не расходует мешок баннеров и не выбирает фото FLOW.
  function prepare(track, next) {
    if (clearing || !track || (background?.track === track && background.next === next)) return;
    stopBackground();
    const job = {track, next};
    background = job;
    queueTail = queueTail.then(async () => {
      await initialized;
      if (!ready || background !== job) return;
      const sources = [...pictures(track.song), ...shared, next?.src, ...pictures(next?.song)];
      // Два пункта Индекса могут ссылаться на один MP3. Его уже читает audio.
      const mediaKey = src => lookup(new URL(src, document.baseURI).href);
      const keys = new Set(sources.filter(Boolean).map(mediaKey));
      keys.delete(undefined);
      keys.delete(mediaKey(track.src));
      for (const key of keys) {
        if (background !== job) return;
        await save(key, true);
      }
    }).catch(error => {
      if (background === job) console.warn('TV2: не удалось подготовить медиа песни', error);
    });
  }

  preload.addEventListener('click', async () => {
    if (loading || clearing || !ready) return;
    loading = true;
    const epoch = generation;
    const queue = sizes.keys();
    let done = 0;
    const report = () => {
      status.textContent = 'Прогрузка · ' + done + ' / ' + sizes.size;
      render();
    };
    report();
    try { await navigator.storage?.persist?.(); } catch (_) { /* Optional. */ }
    async function run() {
      while (epoch === generation) {
        const {value, done: empty} = queue.next();
        if (empty) break;
        await save(value);
        if (epoch !== generation) return;
        done++;
        report();
      }
    }
    await Promise.all([run(), run(), run()]);
    if (epoch !== generation) return;
    loading = false;
    status.textContent = failures.size ? 'Не сохранено файлов · ' + failures.size + '. См. «Детали».' :
      'Все медиафайлы сохранены.';
    channel?.postMessage('update');
    await refresh();
  });

  function cancel() {
    stopBackground();
    generation++;
    revision++;
    loading = false;
    clearedAt = performance.now();
    for (const work of pending.values()) work.controller.abort();
    pending.clear();
    failures.clear();
    session.clear();
  }
  clear.addEventListener('click', async () => {
    if (clearing || !ready) return;
    clearing = true;
    cancel();
    channel?.postMessage('cancel');
    status.textContent = 'Очистка…';
    render();
    try {
      await caches.delete(name);
      saved.clear();
      status.textContent = 'Кэш очищен.';
    } catch (_) {
      status.textContent = 'Браузер не смог очистить кэш.';
    } finally {
      clearing = false;
      channel?.postMessage('update');
      await refresh();
    }
  });

  async function start() {
    if (!/^https?:$/.test(location.protocol) || !navigator.serviceWorker || !window.caches) {
      throw new Error('Storage unavailable');
    }
    navigator.serviceWorker.addEventListener('message', ({data}) => {
      if (data?.type !== 'tv2-cache-hit') return;
      record(data.key, true);
      render();
    });
    await navigator.serviceWorker.register('./sw.js?v=a18e67fa7874', {updateViaCache: 'none'});
    try {
      channel = new BroadcastChannel(name);
      channel.onmessage = ({data}) => {
        if (data === 'cancel') {
          cancel();
          status.textContent = '';
          render();
        } else if (data === 'update') refresh();
      };
    } catch (_) { /* Other tabs will refresh when opening settings. */ }
    await refresh();
    document.getElementById('settings-toggle').addEventListener('click', refresh);
    if (!ready) return;
    // Capture before the player's ended handler switches to the next URL.
    audio.addEventListener('ended', () => save(lookup(audio.currentSrc || audio.src)), true);
    audio.addEventListener('playing', () => {
      record(lookup(audio.currentSrc || audio.src), false);
      render();
    });
    function observe(entries) {
      for (const entry of entries) {
        if (entry.startTime <= clearedAt || entry.initiatorType === 'fetch') continue;
        const key = lookup(entry.name);
        if (!key || entry.responseStatus >= 400) continue;
        record(key, false);
        if (!/\.(mp3|wav|flac|ogg|aac|m4a)$/i.test(new URL(key).pathname)) save(key);
      }
      render();
    }
    if (window.PerformanceObserver) {
      new PerformanceObserver(entries => observe(entries.getEntries()))
        .observe({type: 'resource', buffered: true});
    } else observe(performance.getEntriesByType('resource'));
  }

  const initialized = start().catch(() => {
    status.textContent = 'Кэш недоступен. Откройте сайт через HTTPS или localhost и разрешите хранение данных.';
    render();
  });
  window.addEventListener('pagehide', event => {
    if (event.persisted) return;
    cancel();
    channel?.close();
  });
  return {prepare, stopBackground};
})();
