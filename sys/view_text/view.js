window.VCardDesigns.register('list', {
  id:'t', label:'Список',
  icon:'<path d="M5 3h14v18H5zM11 8h5m-5 4h5m-5 4h5M8 8h.01M8 12h.01M8 16h.01"/>',
  create(context) {
    let frame = null;
    window.VCardDesigns.setBridge('list', Object.freeze({...context.player,
      dock: context.dock,
      background: page => context.media(page)[0] || '',
    }));
    return {
      render({follow}) {
        if (!frame) {
          frame = document.createElement('iframe');
          frame.className = 'vcard-text-view'; frame.title = 'Список';
          frame.src = new URL('m/index.html', document.baseURI).href;
          document.body.append(frame);
        }
        if (follow) {
          if (frame.contentWindow.VCardList) frame.contentWindow.VCardList.follow(follow);
          else frame.addEventListener('load', () => frame.contentWindow.VCardList?.follow(follow),
            {once:true, signal:context.signal});
        }
        frame.hidden = false;
        return true;
      },
      deactivate() { if (frame) frame.hidden = true; },
      reselect() { frame?.contentWindow.VCardList?.show(); },
    };
  },
});
