window.VCardDesigns.register('lib', {
  id:'i', label:'Библиотека',
  icon:'<path d="M3 4h6v16H3zM9 4h6v16H9zM15 4h6v16h-6zM5.5 16h1m5 0h1m5 0h1"/>',
  create(context) {
    const surface = document.createElement('section');
    surface.className = 'vcard-image-view'; surface.hidden = true;
    surface.dataset.vcardSurface = 'image';
    const home = document.createElement('div'); home.className = 'vcard-image-home';
    const title = document.createElement('h1'); title.textContent = context.data.title || 'Песни';
    home.append(title);
    for (const list of context.data.playlists || []) {
      const entries = context.catalog.forList(list.id);
      if (!entries.length) continue;
      const group = document.createElement('section');
      const heading = document.createElement('h2'); heading.textContent = list.title || list.id;
      group.append(heading, ...entries.map(context.songLink));
      home.append(group);
    }
    const reel = document.createElement('div'); reel.className = 'vcard-image-reel';
    surface.append(home, reel); document.body.append(surface);
    let scene = null;
    let request = 0;
    let frame = 0;
    let verses = [];
    let times = [];
    let knots = [];
    let currentPage = null;
    const cancel = () => { cancelAnimationFrame(frame); frame = 0; };
    const paint = () => {
      frame = 0;
      if (surface.hidden || currentPage !== 'song' || !knots.length || document.hidden) return;
      const audio = context.audio;
      const time = Math.max(0, audio.currentTime || 0);
      let index = 0;
      while (index + 1 < knots.length && knots[index + 1].time <= time) index++;
      const left = knots[index], right = knots[index + 1];
      const amount = right ? Math.max(0, Math.min(1, (time - left.time) / (right.time - left.time))) : 0;
      reel.style.transform = `translateY(${-(left.offset + (right ? (right.offset - left.offset) * amount : 0))}px)`;
      if (!audio.paused && !audio.ended && !audio.seeking) frame = requestAnimationFrame(paint);
    };
    const geometry = () => {
      if (surface.hidden || currentPage !== 'song') return;
      const height = surface.clientHeight, top = reel.getBoundingClientRect().top;
      const count = Math.min(verses.length, times.length);
      knots = [];
      if (count) {
        knots.push({time:0, offset:verses[0].getBoundingClientRect().top - top - height});
        for (let index = 0; index < count; index++) {
          const end = times[index + 1] ?? context.audio.duration;
          if (!Number.isFinite(end) || end <= knots[knots.length - 1].time) continue;
          knots.push({time:end, offset:Math.max(knots[knots.length - 1].offset,
            verses[index].getBoundingClientRect().bottom - top - height)});
        }
      } else reel.style.transform = 'none';
      cancel(); paint();
    };
    const load = async entry => {
      const revision = ++request;
      if (entry.audioOnly) {
        reel.classList.add('is-audio-only');
        reel.textContent = entry.title;
        reel.style.transform = 'none';
        verses = []; times = []; knots = []; cancel();
        return;
      }
      reel.classList.remove('is-audio-only');
      reel.textContent = 'Загрузка текста…'; reel.style.transform = 'none';
      verses = []; times = []; knots = []; cancel();
      try {
        const song = context.songData(entry);
        const html = await context.loadText(entry);
        if (context.signal.aborted || revision !== request) return;
        reel.replaceChildren();
        const lyrics = context.lyrics(html); reel.append(lyrics);
        verses = [...lyrics.querySelectorAll('.vcard-verse')];
        times = (String(song.track || '').match(/\d+:\d{2}/g) || []).map(value => {
          const [minutes, seconds] = value.split(':').map(Number); return minutes * 60 + seconds;
        });
        geometry();
        document.fonts?.ready.then(() => { if (revision === request && !context.signal.aborted) geometry(); });
      } catch (_) {
        if (revision === request && !context.signal.aborted) reel.textContent = 'Текст не загрузился. Откройте песню ещё раз.';
      }
    };
    const observer = new ResizeObserver(geometry);
    observer.observe(surface); observer.observe(reel);
    for (const name of ['play','pause','seeking','seeked','loadedmetadata','durationchange','ratechange','ended'])
      context.audio.addEventListener(name, geometry, {signal:context.signal});
    document.addEventListener('visibilitychange', () => { cancel(); if (!document.hidden) geometry(); }, {signal:context.signal});
    context.signal.addEventListener('abort', () => { cancel(); observer.disconnect(); request++; }, {once:true});
    return {
      render({page, entry}) {
        currentPage = page; surface.hidden = false;
        home.hidden = page !== 'home'; reel.hidden = page !== 'song';
        context.background(surface, page);
        if (page === 'song' && entry && entry.entryKey !== scene) {
          scene = entry.entryKey; surface.setAttribute('aria-label', entry.title); load(entry);
        } else geometry();
        if (page !== 'song') cancel();
        return true;
      },
      deactivate() { surface.hidden = true; cancel(); },
    };
  },
});
