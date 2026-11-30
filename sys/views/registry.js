(() => {
  'use strict';
  const designs = new Map();
  const bridges = new Map();
  window.VCardDesigns = Object.freeze({
    register(name, definition) {
      if (!/^[a-z][a-z0-9_-]*$/.test(name) || designs.has(name)
        || !/^[a-z][a-z0-9_-]*$/.test(definition.id)
        || [...designs.values()].some(view => view.id === definition.id)
        || typeof definition.create !== 'function') throw new Error(`Invalid or duplicate design: ${name}`);
      designs.set(name, Object.freeze({...definition, name}));
    },
    all: () => [...designs.values()],
    get: value => designs.get(value === 'text' ? 'list' : value === 'image' ? 'lib' : value)
      || [...designs.values()].find(view => view.id === value),
    ids: () => [...designs.values()].map(view => view.id),
    setBridge: (name, bridge) => bridges.set(name, bridge),
    bridge: name => bridges.get(name),
  });
})();
