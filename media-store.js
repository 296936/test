// coll/media.js supplies the same index to the player and its service worker.
const tv2Media = (() => {
  const {instance, files} = tv2MediaIndex;
  const base = new URL('.', location.href);
  const name = 'tv2:' + encodeURIComponent(instance) + ':' + base.pathname + ':media-v1';
  const sizes = new Map();
  const byPath = new Map();
  for (const [source, entry] of Object.entries(files)) {
    const url = new URL(source, base);
    // Local catalogs store revisions separately. Deploy already versioned the keys.
    if (entry.version) url.searchParams.set('v', entry.version);
    sizes.set(url.href, entry.size ?? entry);
    byPath.set(url.origin + url.pathname, url.href);
  }
  // An unversioned image embedded in collection HTML uses the current version.
  // Never substitute another version for an explicit URL from an older tab.
  function lookup(url) {
    return sizes.has(url) ? url : byPath.get(url);
  }
  function complete(response) {
    return response?.status === 200 && !response.headers.has('Content-Range');
  }
  return {name, sizes, lookup, complete};
})();
