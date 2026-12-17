'use strict';

// The tvc DUO palette, in its original order for equal contrast scores.
const duoColors = [
  '#ffa6c1', '#00e3c8', '#ecbe24', '#adc2ff', '#ffae89', '#5ed4ff', '#95db6c', '#e4a9ff',
  '#ffaaa6', '#00deeb', '#c6ce3f', '#c6b9ff', '#ffb259', '#92caff', '#55e39b', '#ff9fe5',
  '#ffa8b3', '#00e0da', '#dbc62d', '#b9beff', '#ffb076', '#7ecfff', '#78df83', '#f99dfb',
  '#ffac98', '#00dbfc', '#afd555', '#d3b2ff', '#fbb62b', '#a1c6ff', '#20e4b2', '#ffa3d1',
];

function chooseDuoColors() {
  const linear = channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
  const colors = duoColors.map(hex => {
    const [red, green, blue] = [1, 3, 5].map(offset => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255);
    const max = Math.max(red, green, blue);
    const min = Math.min(red, green, blue);
    const delta = max - min;
    const lightness = (max + min) / 2;
    let segment = 0;
    if (delta) {
      if (max === red) segment = (green - blue) / delta;
      else if (max === green) segment = (blue - red) / delta + 2;
      else segment = (red - green) / delta + 4;
    }
    return {
      hex,
      hue: (60 * segment + 360) % 360,
      saturation: delta ? delta / (1 - Math.abs(2 * lightness - 1)) : 0,
      lightness,
      luminance: .2126 * linear(red) + .7152 * linear(green) + .0722 * linear(blue),
    };
  });

  function contrast(page, accent) {
    const distance = Math.abs(page.hue - accent.hue);
    const spectralDistance = Math.min(distance, 360 - distance) / 180;
    return 4 * spectralDistance + Math.abs(page.luminance - accent.luminance);
  }

  const pairs = colors.flatMap(page => colors
    .filter(accent => accent !== page)
    .sort((left, right) => contrast(page, right) - contrast(page, left))
    .slice(0, 3)
    .map(accent => ({page, accent, key: `${page.hex}/${accent.hex}`})));
  const storageKey = `tv2:duo:${location.pathname}`;
  let previous;
  try { previous = sessionStorage.getItem(storageKey); } catch (_) { /* Selection still works. */ }
  const candidates = pairs.filter(pair => pair.key !== previous);
  const {page, accent, key} = candidates[Math.floor(Math.random() * candidates.length)];
  try { sessionStorage.setItem(storageKey, key); } catch (_) { /* Selection still works. */ }
  return {
    ink: page.hex,
    accent: `hsl(${accent.hue} ${accent.saturation * 100}% ${accent.lightness * 90}%)`,
  };
}
