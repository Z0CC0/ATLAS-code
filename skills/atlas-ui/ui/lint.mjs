#!/usr/bin/env node
// ui lint — the checks of polish.md, motion.md and a11y.md that need no judgement, run by a
// script so nobody reads a tree for them. Each finding names the file and line, what was
// found, and the file of this skill that states the rule. Beside the per-file patterns: the
// tells of a generated page, the copy counted against the budgets of copy.md per page, and
// project tallies that turn the numbers of taste.md (sizes, faces, radii, shadows, accents,
// the space scale) into findings, against the project's own scale where a DESIGN.md, a
// tokens.json or a tokens stylesheet declares one. What the rendered page shows is gates.js's job.
//
//   node lint.mjs <file or folder> [...more] [--json]
//
// It reads and prints; it changes nothing and always exits 0 unless the path is missing (2).
// What it cannot see is everything that needs eyes: hierarchy, rhythm, contrast on a real
// background, whether the motion means anything. A clean run says only that these are absent.
//
// The idea of a deterministic detector with no model behind it after pbakaus/impeccable
// (Apache-2.0), which runs 62 rules of its own. These rules and this code are ours.

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, extname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const EXT = new Set(['.css', '.scss', '.less', '.html', '.htm', '.jsx', '.tsx', '.vue', '.svelte', '.astro']);
const SKIP = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', 'vendor', '.git', '.next', '.nuxt', '.svelte-kit', '.turbo', '.cache']);
const MAX_BYTES = 1024 * 1024;
const MARKUP = new Set(['.html', '.htm', '.jsx', '.tsx', '.vue', '.svelte', '.astro']);

const lineOf = (text, index) => text.slice(0, index).split('\n').length;
const show = (s) => s.replace(/\s+/g, ' ').trim().slice(0, 80);

// One rule: a name, the file that states it, what to do, and a finder over one file's text.
// A tag of JSX may hold an arrow function: `=>` is not the end of the tag.
const RULES = [
  { id: 'transition-all', see: 'polish.md', fix: 'name the properties that change',
    find: (t) => all(t, /\btransition(?:-property)?\s*:\s*all\b[^;}\n]*|(?<![\w-])transition-all(?![\w-])/g) },
  { id: 'scale-zero', see: 'motion.md', fix: 'enter from about 0.95, never from 0',
    find: (t) => all(t, /\bscale\(\s*0(?:\.0+)?\s*\)|\bscale\s*:\s*0(?:\.0+)?\s*[,}]/g) },
  { id: 'vh-100', see: 'polish.md', fix: 'use svh or dvh: 100vh is taller than a phone screen',
    find: (t) => all(t, /(?<![\w.])100vh\b/g) },
  { id: 'layout-animated', see: 'motion.md', fix: 'animate transform or opacity: these lay the page out on every frame',
    find: (t) => all(t, /\btransition(?:-property)?\s*:[^;}\n]*\b(?:width|height|top|left|right|bottom|margin|padding)\b[^;}\n]*/g) },
  { id: 'loops-forever', see: 'polish.md', fix: 'a pulse, bounce or ping runs while a state lasts, then stops',
    find: (t) => all(t, /\banimation(?:-iteration-count)?\s*:[^;}\n]*\binfinite\b[^;}\n]*|(?<![\w-])animate-(?:pulse|bounce|ping)(?![\w-])/g)
      .filter((m) => !/spin|rotate|progress|load/i.test(m.text)) },
  { id: 'zoom-disabled', see: 'a11y.md', fix: 'zoom is never disabled (1.4.4)',
    find: (t) => all(t, /user-scalable\s*=\s*(?:no|0)|maximum-scale\s*=\s*1(?:\.0)?(?![\d.])/g) },
  { id: 'img-no-alt', see: 'a11y.md', fix: 'alt says what the image is for; decoration gets alt="" (1.1.1)', markup: true,
    find: (t) => all(t, /<(?:img|Image)\b(?:=>|[^>])*>/g).filter((m) => !/\balt\s*=|\{\s*\.\.\./.test(m.text)) },
  { id: 'click-on-div', see: 'a11y.md', fix: 'a button, or role and tabIndex and a key handler (2.1.1)', markup: true,
    find: (t) => all(t, /<(?:div|span|li|td|p)\b(?:=>|[^>])*?\b(?:onClick|@click|on:click)\b(?:=>|[^>])*>/g).filter((m) => !/\brole\s*=/.test(m.text) || !/tabindex/i.test(m.text)) },
  { id: 'html-no-lang', see: 'a11y.md', fix: 'lang on the document (3.1.1)', markup: true,
    find: (t) => all(t, /<html\b[^>]*>/g).filter((m) => !/\blang\s*=/.test(m.text)) },
  { id: 'heading-skipped', see: 'a11y.md', fix: 'headings in order, without skipping a level', markup: true,
    find: (t) => {
      const out = [];
      let prev = 0;
      for (const m of all(t, /<h([1-6])\b/g)) {
        const level = Number(m.text[2]);
        if (prev && level > prev + 1) out.push({ ...m, text: `h${prev} then h${level}` });
        prev = level;
      }
      return out;
    } },
  { id: 'two-h1', see: 'a11y.md', fix: 'one h1 on a page', markup: true,
    find: (t) => all(t, /<h1\b/g).slice(1).map((m) => ({ ...m, text: 'a second h1' })) },
  { id: 'outline-removed', see: 'a11y.md', fix: 'a focus style of its own in the same file, or the outline stays (2.4.7)',
    find: (t) => (/:focus-visible|:focus\b|focus-visible:|focus:/.test(t) ? [] : all(t, /\boutline\s*:\s*(?:none|0)\b|(?<![\w:-])outline-none(?![\w-])/g)) },

  // The tells of a generated page that the source already shows.
  { id: 'gradient-text', see: 'taste.md', fix: 'text in one solid colour from the palette; a gradient fill is the stock generated headline',
    find: (t) => all(t, /(?:-webkit-)?background-clip\s*:\s*text\b|(?<![\w-])bg-clip-text(?![\w-])/g) },
  { id: 'hosted-font', see: 'taste.md', fix: 'serve woff2 files from the project: a hosted stylesheet adds a connection and hands the visitor to a third party',
    find: (t) => all(t, /\b(?:fonts\.googleapis\.com|fonts\.bunny\.net|use\.typekit\.net|api\.fontshare\.com|fast\.fonts\.net)\b[^"')\s]*/g) },
  { id: 'z-index-raw', see: 'tokens.md', fix: 'a named layer token; the layer scale stops at 600',
    find: (t) => all(t, /\bz-index\s*:\s*(\d+)|(?<![\w-])z-\[(\d+)\]|\bzIndex\s*:\s*(\d+)/g).filter((m) => Number(m.text.match(/\d+/)[0]) > 600) },
  { id: 'img-no-size', see: 'method.md', fix: 'width and height on the image, or an aspect ratio, so it reserves its space before it loads', markup: true,
    // The attribute names are read outside quoted values: a data URI may say width= too.
    find: (t) => all(t, /<img\b(?:=>|[^>])*>/g).filter((m) => { const a = m.text.replace(/"[^"]*"|'[^']*'/g, '""'); return !(/\swidth\s*=/.test(a) && /\sheight\s*=/.test(a)) && !/aspect-|aspect-ratio|\{\s*\.\.\./.test(m.text); }) },
  { id: 'vw-100', see: 'method.md', fix: 'width: 100% (or none): 100vw counts the scrollbar and pushes the page sideways',
    find: (t) => all(t, /\b(?:min-|max-)?width\s*:\s*100vw\b|(?<![\w-])w-screen(?![\w-])/g) },
  { id: 'bottom-bar-unsafe', see: 'shell.md', fix: 'pad the bar with env(safe-area-inset-bottom), or it sits under the home indicator',
    find: (t) => [
      ...blocks(t).filter((b) => /\bposition\s*:\s*fixed\b/.test(b.body) && /\bbottom\s*:\s*0(?:px)?\b/.test(b.body) && !/safe-area-inset/.test(b.body)),
      ...all(t, /\bclass(?:Name)?\s*=\s*["'`][^"'`]*["'`]/g).filter((m) => /(?<![\w-])fixed(?![\w-])/.test(m.text) && /(?<![\w-])bottom-0(?![\w-])/.test(m.text) && !/safe/.test(m.text)),
    ].map((m) => ({ index: m.index, text: m.text.split('{')[0].trim() || m.text })) },
  { id: 'input-small-text', see: 'shell.md', fix: 'text in fields at 16 px or more, or iOS zooms the page on focus',
    find: (t) => [
      ...blocks(t).filter((b) => /(?:^|[\s,>+~(])(?:input|select|textarea)\b/.test(b.head) && small(b.body)),
      ...all(t, /<(?:input|select|textarea)\b(?:=>|[^>])*>/g).filter((m) => /(?<![\w-])text-(?:xs|sm)(?![\w-])|text-\[(?:1[0-5]|[0-9])px\]|font-size\s*:\s*(?:1[0-5]|[0-9])px/.test(m.text)),
    ].map((m) => ({ index: m.index, text: m.head ? m.head.trim() : m.text })) },
  { id: 'glow-shadow', see: 'taste.md', fix: 'a shadow lifts, it does not glow: an offset, low opacity, a neutral or slightly tinted colour',
    find: (t) => all(t, /\bbox-shadow\s*:\s*0(?:px)?\s+0(?:px)?\s+[1-9]\d*px(?:\s+-?\d+px)?\s+(#[0-9a-f]{3,8}\b|(?:rgba?|hsla?)\([^)]*\))/gi).filter((m) => saturated(m.text.match(/(#[0-9a-f]{3,8}\b|(?:rgba?|hsla?)\([^)]*\))\s*$/i)[1])) },
  { id: 'offset-shadow', see: 'taste.md', fix: 'a hard offset shadow belongs to a design that is brutalist on purpose; otherwise soft and low',
    find: (t) => all(t, /\bbox-shadow\s*:\s*-?[1-9]\d*px\s+-?[1-9]\d*px\s+0(?:px)?(?![\d.])[^;}\n]*/g) },
  { id: 'side-stripe', see: 'taste.md', fix: 'a coloured side border thicker than a pixel is on the refuse list; a tone step or an icon says the kind',
    find: (t) => all(t, /\bborder-(?:left|inline-start)\s*:\s*(?:[2-9]|\d{2,})px\s+solid\b[^;}\n]*|(?<![\w-])border-l-(?:[2-8]|\[\d+px\])(?![\w-])/g) },
  { id: 'border-and-shadow', see: 'taste.md', fix: 'a border or a shadow, not both on one element: two answers to one question',
    find: (t) => [
      ...blocks(t).filter((b) => /\bborder\s*:\s*1px\s+solid\b/.test(b.body) && /\bbox-shadow\s*:\s*(?!none|inset|0\s+0\s+0)-?\d+(?:px)?\s+-?\d+(?:px)?\s+(?:[4-9]|\d{2,})px/.test(b.body) && !/:focus/.test(b.head)),
      ...all(t, /\bclass(?:Name)?\s*=\s*["'`][^"'`]*["'`]/g).filter((m) => /(?<![\w:-])border(?![\w-])/.test(m.text) && /(?<![\w:-])shadow-(?:md|lg|xl|2xl)(?![\w-])/.test(m.text)),
    ].map((m) => ({ index: m.index, text: m.head ? m.head.trim() : m.text })) },
  { id: 'marquee', see: 'taste.md', fix: 'a row that scrolls by itself is read by nobody; a still row, or nothing',
    find: (t) => all(t, /<marquee\b|@keyframes\s+[\w-]*(?:marquee|ticker)[\w-]*|(?<![\w-])animate-(?:marquee|ticker)(?![\w-])/gi) },
  { id: 'section-numbers', see: 'taste.md', fix: 'numbers 01, 02, 03 over sections say nothing; a heading that names the step does', markup: true,
    find: (t) => { const m = all(t, />\s*0[1-9]\s*[./]?\s*</g); return m.length >= 3 ? m.slice(2).map((x) => ({ ...x, text: 'section number ' + x.text.replace(/[<>\s]/g, '') })) : []; } },
];

// CSS rule blocks: in a stylesheet the whole text, in markup only what sits inside <style>.
// A block is the innermost `selector { declarations }`, so rules inside @media are found too.
function blocks(text) {
  const out = [];
  const zones = /<style\b[^>]*>([\s\S]*?)<\/style>/gi.test(text)
    ? [...text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => ({ at: m.index + m[0].indexOf(m[1]), css: m[1] }))
    : /<[a-z][\w-]*[\s>]/i.test(text) ? [] : [{ at: 0, css: text }];
  for (const z of zones) for (const m of z.css.matchAll(/([^{};]*)\{([^{}]*)\}/g)) out.push({ index: z.at + m.index + (m[1].length - m[1].trimStart().length), head: m[1], body: m[2], text: m[0] });
  return out;
}

// A font size under 16 px in a block of declarations.
function small(body) {
  const m = /\bfont-size\s*:\s*([\d.]+)(px|rem|em)\b/.exec(body);
  return !!m && (m[2] === 'px' ? Number(m[1]) < 16 : Number(m[1]) < 1);
}

// Colour literal to hue, saturation, lightness; null when it cannot be read.
function hsl(c) {
  let r, g, b;
  const hex = /^#([0-9a-f]{3,8})$/i.exec(c);
  if (hex) {
    let h = hex[1]; if (h.length <= 4) h = [...h].map((x) => x + x).join('');
    [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  } else {
    const fn = /^(rgba?|hsla?)\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%?[\s,]+([\d.]+)%?/i.exec(c);
    if (!fn) return null;
    if (/^hsl/i.test(fn[1])) return { h: Number(fn[2]) % 360, s: Number(fn[3]) / 100, l: Number(fn[4]) / 100 };
    [r, g, b] = [fn[2], fn[3], fn[4]].map(Number);
  }
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s, l };
}
const saturated = (c) => { const x = hsl(c); return !!x && x.s >= 0.3 && x.l >= 0.15 && x.l <= 0.85; };

// Project tallies: the numbers taste.md writes, as limits. A value is counted once however
// often it is used; custom properties of a scale count as its values.
const TALLY = { sizes: 6, families: 2, radii: 3, shadows: 2, accents: 1 };
const SPACE = new Set([0, 1, 2, 4, 8, 12, 16, 24, 32, 48, 64]);
const toPx = (v) => { const m = /^(-?[\d.]+)(px|rem)$/.exec(String(v).trim()); return m ? Math.abs(Number(m[1])) * (m[2] === 'rem' ? 16 : 1) : null; };
const GENERIC = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-sans-serif', 'ui-serif', 'ui-monospace', 'ui-rounded', 'emoji', 'math', 'inherit', 'initial', 'unset', '-apple-system', 'blinkmacsystemfont', 'apple color emoji', 'segoe ui emoji', 'segoe ui symbol', 'noto color emoji']);
const firstFamily = (list) => String(list).split(',').map((x) => x.trim().replace(/^["']|["']$/g, '').toLowerCase()).find((x) => x && !GENERIC.has(x) && !x.startsWith('var('));
const sizeKey = (v) => { v = String(v).trim(); return toPx(v) ?? (/^clamp\(/.test(v) ? v.replace(/\s+/g, '') : null); };
const radiusKey = (v) => { v = String(v).trim(); return /^(?:0(?:px)?|50%|100%|9{3,}px|inherit|var\(.*)$/.test(v) ? null : toPx(v) ?? v; };
const shadowKey = (v) => { v = String(v).trim().replace(/\s+/g, ' '); return /^(?:none|inherit|var\(|inset|0 0 0 )/.test(v) ? null : v; };

// The scale a project declares for itself: a DESIGN.md frontmatter, a tokens.json, or custom
// properties of a kind in a tokens stylesheet. A kind it declares takes its limit from the count
// of its values, because the house file wins over taste.md (house.md); a kind it does not
// declare keeps the default.
export const SCALE_FILE = /(?:^|[\\/])(?:design\.md|tokens(?:\.[\w-]+)?\.json|[\w-]+\.tokens\.json)$/i;
function declared(files) {
  const kinds = { sizes: new Set(), families: new Set(), radii: new Set(), shadows: new Set() }, from = { sizes: new Set(), families: new Set(), radii: new Set(), shadows: new Set() };
  // One token by the path of names that leads to it, as DESIGN.md and tokens.json both nest them.
  const put = (file, path, value) => {
    const p = path.join('.').toLowerCase(), last = path[path.length - 1].toLowerCase();
    const k = /radi|round|corner/.test(p) ? 'radii' : /shadow|elevation/.test(p) ? 'shadows'
      : /^font-?famil|^family$/.test(last) || /font-?famil|(?:^|\.)fonts(?:\.|$)/.test(p) ? 'families'
      : /^font-?size$|^size$/.test(last) || /font-?sizes|type-?scale/.test(p) ? 'sizes' : null;
    if (!k) return;
    const v = typeof value === 'object' ? JSON.stringify(value) : String(value).replace(/^["']|["']$/g, '');
    const key = k === 'radii' ? radiusKey(v) : k === 'shadows' ? (/\d/.test(v) ? shadowKey(v) : null) : k === 'families' ? firstFamily(v) : sizeKey(v);
    if (key != null) { kinds[k].add(key); from[k].add(file); }
  };
  for (const f of files) {
    const name = f.path.split(/[\\/]/).pop();
    if (/\.json$/i.test(name)) {
      let data; try { data = JSON.parse(f.text); } catch { continue; }
      const walk = (o, path) => {
        if (o && typeof o === 'object' && ('$value' in o || 'value' in o)) return put(name, path, o.$value ?? o.value);
        if (o && typeof o === 'object') { for (const [k, v] of Object.entries(o)) if (!k.startsWith('$')) walk(v, [...path, k]); return; }
        if (path.length) put(name, path, o);
      };
      walk(data, []);
    } else if (/\.md$/i.test(name)) {
      const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(f.text); if (!fm) continue;
      const stack = [];
      for (const line of fm[1].split(/\r?\n/)) {
        const m = /^(\s*)(?:-\s+)?["']?([\w.-]+)["']?\s*:\s*(.*)$/.exec(line); if (!m) continue;
        while (stack.length && stack[stack.length - 1].indent >= m[1].length) stack.pop();
        stack.push({ indent: m[1].length, key: m[2] });
        if (m[3].trim() && !m[3].trim().startsWith('#')) put(name, stack.map((s) => s.key), m[3].replace(/\s+#.*$/, '').trim());
      }
    } else if (/token|theme|variables|vars/i.test(name)) {
      // Only a stylesheet kept for tokens declares a scale: one `--radius` in a page's CSS is
      // a value, not a decision about how many there may be.
      for (const m of f.text.matchAll(/--(radius[\w-]*|rounded[\w-]*|shadow[\w-]*|elevation[\w-]*|font-size[\w-]*|fs[\w-]*|text[\w-]*|type[\w-]*|font-(?:family|sans|serif|mono|display|body|heading|text|base)[\w-]*)\s*:\s*([^;}"\n]+)/g)) {
        const n = m[1], v = m[2].trim();
        const k = /^(?:radius|rounded)/.test(n) ? 'radii' : /^(?:shadow|elevation)/.test(n) ? 'shadows' : /^font-(?:family|sans|serif|mono|display|body|heading|text|base)/.test(n) ? 'families' : 'sizes';
        const key = k === 'radii' ? radiusKey(v) : k === 'shadows' ? shadowKey(v) : k === 'families' ? firstFamily(v) : sizeKey(v);
        if (key != null) { kinds[k].add(key); from[k].add(name); }
      }
    }
  }
  const limits = {};
  for (const k of Object.keys(kinds)) limits[k] = kinds[k].size ? { limit: kinds[k].size, source: [...from[k]].join(', ') } : { limit: TALLY[k], source: 'taste.md default' };
  return limits;
}

function tallies(files, limits = declared(files)) {
  const sizes = new Map(), families = new Map(), radii = new Map(), shadows = new Map(), stray = new Map(), hues = [];
  const add = (map, v) => map.set(v, (map.get(v) || 0) + 1);
  for (const f of files) {
    const t = f.text;
    // A length or a clamp() is a size; `--text-primary: #111` is a colour and is not.
    for (const m of t.matchAll(/(?:\bfont-size|--(?:font-size|fs|text|type)[\w-]*)\s*:\s*([^;}"'\n]+)/g)) { const k = sizeKey(m[1]); if (k != null) add(sizes, k); }
    for (const m of t.matchAll(/(?<![\w-])text-\[(\d+(?:\.\d+)?(?:px|rem))\]/g)) add(sizes, toPx(m[1]));
    for (const m of t.matchAll(/\bfont-family\s*:\s*([^;}\n]+)/g)) { const first = firstFamily(m[1]); if (first) add(families, first); }
    for (const m of t.matchAll(/(?:\bborder-radius|--radius[\w-]*)\s*:\s*([^;}"'\n]+)/g)) { const k = radiusKey(m[1]); if (k != null) add(radii, k); }
    for (const m of t.matchAll(/(?:\bbox-shadow|--shadow[\w-]*)\s*:\s*([^;}\n]+)/g)) { const k = shadowKey(m[1]); if (k != null) add(shadows, k); }
    for (const m of t.matchAll(/\b(?:margin|padding|gap|row-gap|column-gap)(?:-(?:top|right|bottom|left|block|inline)(?:-start|-end)?)?\s*:\s*([^;}"'\n]+)/g))
      for (const part of m[1].trim().split(/\s+/)) { const n = toPx(part); if (n != null && !SPACE.has(n) && !(n > 64 && n % 8 === 0)) add(stray, n); }
    for (const m of t.matchAll(/(?<![\w-])(?:p|m|gap|px|py|pt|pb|pl|pr|mx|my|mt|mb|ml|mr)-\[(\d+(?:\.\d+)?(?:px|rem))\]/g)) { const n = toPx(m[1]); if (!SPACE.has(n) && !(n > 64 && n % 8 === 0)) add(stray, n); }
    for (const m of t.matchAll(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b|(?:rgba?|hsla?)\([^)]*\)/gi)) { const x = hsl(m[0]); if (x && x.s >= 0.3 && x.l >= 0.2 && x.l <= 0.8) hues.push(x.h); }
  }
  // Hues within 20 degrees are one colour; red, amber and green are the semantic ones.
  hues.sort((a, b) => a - b);
  const groups = [];
  for (const h of hues) { const g = groups[groups.length - 1]; if (g && h - g[g.length - 1] < 20) g.push(h); else groups.push([h]); }
  if (groups.length > 1 && 360 - groups[groups.length - 1].at(-1) + groups[0][0] < 20) groups[0].push(...groups.pop());
  const semantic = (h) => h >= 345 || h < 15 || (h >= 30 && h < 55) || (h >= 90 && h < 160);
  const accents = groups.map((g) => g[Math.floor(g.length / 2)]).filter((h) => !semantic(h)).map((h) => `${Math.round(h)}°`);

  const out = [];
  const list = (map) => [...map].sort((a, b) => b[1] - a[1]).map(([v, n]) => `${typeof v === 'number' ? v + 'px' : v} ×${n}`).join(', ');
  // The limit says where it came from, so a pass or a fail against the project's own scale is
  // not read as one against taste.md.
  const over = (id, map, l, fix) => {
    if (map.size <= l.limit) return;
    const own = l.source !== 'taste.md default';
    out.push({ rule: id, found: `${map.size} (limit ${l.limit}, ${own ? `declared in ${l.source}` : l.source}): ${list(map)}`.slice(0, 200), fix: own ? 'values outside the declared scale: map each to a token of it' : fix, see: own ? 'house.md' : 'taste.md' });
  };
  over('too-many-sizes', sizes, limits.sizes, 'one type scale: fold the near ones into its steps');
  over('too-many-families', families, limits.families, 'one face for text, at most one more for display or code');
  over('too-many-radii', radii, limits.radii, 'one radius for controls, one larger for cards and dialogs');
  over('too-many-shadows', shadows, limits.shadows, 'two levels of elevation, resting and raised');
  if (accents.length > TALLY.accents) out.push({ rule: 'too-many-accents', found: `${accents.length} hues besides red, amber and green: ${accents.join(', ')}`, fix: 'one accent for what can be acted on; a brand that is red, amber or green is not seen here', see: 'taste.md' });
  if (stray.size) out.push({ rule: 'space-off-scale', found: `${[...stray.values()].reduce((a, b) => a + b, 0)} values: ${list(stray)}`.slice(0, 200), fix: 'the space scale 4 8 12 16 24 32 48 64, then steps of 8', see: 'taste.md' });
  return out.map((f) => ({ file: 'project', line: 0, ...f }));
}

// The tells of generated copy, counted on the visible text of one page against copy.md's
// budgets. Over budget is a finding; over twice the budget plus one, the copy fails.
// The word patterns exist per language, English and Italian; a page in another language gets
// a note that its copy was not counted, because zeros there would read as a pass. Headings of
// two fragments, em dashes and eyebrows are punctuation and markup, counted in any language.
// The Italian ones bound a word by any letter (`\p{L}`), since `\b` ends a word at an accent.
const COPY = [
  { id: 'copy-two-fragments', budget: 1, what: 'headings of two short fragments', heads: true, re: /^[^.!?]{1,30}\.\s+[^.!?]{1,30}\.$/ },
  { id: 'copy-contrast-frame', budget: 2, what: 'contrast frames', re: {
    en: /\b[Nn]ot\s+(?:just\s+)?[\w'-]+(?:\s+[\w'-]+){0,3},?\s+(?:but|it's|it is)\b|\b[Rr]ather than\b|\b[Ii]nstead of\b|\bNot\s+[\w'-]+(?:\s+[\w'-]+){0,3}\.\s+[A-Z][\w'-]*(?:\s+[\w'-]+){0,4}\./g,
    it: /(?<!\p{L})[Nn]on\s+(?:(?:solo|soltanto|è)\s+)?[\p{L}'’-]+(?:\s+[\p{L}'’-]+){0,3},?\s+(?:ma|bensì|è)(?!\p{L})|(?<!\p{L})(?:[Ii]nvece di|[Aa]nziché|[Pp]iuttosto che)(?!\p{L})|(?<!\p{L})Non\s+[\p{L}'’-]+(?:\s+[\p{L}'’-]+){0,3}\.\s+\p{Lu}[\p{L}'’-]*(?:\s+[\p{L}'’-]+){0,4}\./gu } },
  { id: 'copy-negation-run', budget: 1, what: 'runs of negation', re: {
    en: /\bNo\s+[\w'-]+\.\s+No\s+[\w'-]+\./g,
    it: /(?<!\p{L})(?:Nessun[oa]?\s+|Nessun['’]|Niente\s+|Zero\s+|Senza\s+)[\p{L}'’-]+\.\s+(?:Nessun[oa]?\s+|Nessun['’]|Niente\s+|Zero\s+|Senza\s+)[\p{L}'’-]+\./gu } },
  { id: 'copy-praise', budget: 0, what: 'words of praise about ourselves', re: {
    en: /\b(?:seamless(?:ly)?|effortless(?:ly)?|unlock|elevate|supercharge|revolutioni[sz]e|game[- ]chang\w*|cutting[- ]edge|world[- ]class|best[- ]in[- ]class|next[- ]level)\b/gi,
    it: /(?<!\p{L})(?:senza (?:interruzioni|sforzo|soluzione di continuità)|sblocca(?:re)?|eleva(?:re)?|rivoluziona(?:re|rio|ria|ri|rie)?|cambia le regole del gioco|all['’]avanguardia|di (?:classe|livello) mondiale|(?:il|la) miglior[ea]? della categoria|di nuova generazione)(?!\p{L})/giu } },
  { id: 'copy-stock-line', budget: 0, what: 'stock lines', re: {
    en: /\b(?:built for teams|loved by (?:developers|teams|thousands)|join thousands|trusted by (?:thousands|millions|teams)|the platform (?:you|your team) deserves?)\b/gi,
    it: /(?<!\p{L})(?:pensat[oa] per i team|amat[oa] da (?:sviluppatori|team|migliaia)|unisciti a migliaia|scelt[oa] da (?:migliaia|milioni|team)|la piattaforma che (?:meriti|il tuo team merita))(?!\p{L})/giu } },
  { id: 'copy-sample-name', budget: 0, what: 'sample names every generator picks', re: {
    en: /\b(?:Acme(?: Corp| Inc)?|Jane Doe|John Doe|John Smith|Lorem ipsum)\b/g,
    it: /\b(?:Acme(?: Corp| Inc| S\.?p\.?A\.?| S\.?r\.?l\.?)?|Mario Rossi|Paolo Bianchi|Jane Doe|John Doe|Lorem ipsum)\b/g } },
  { id: 'copy-vague-label', budget: 0, what: 'labels that do not say what happens', labels: true, re: {
    en: /^(?:get started|learn more|submit|click here|ok|yes|read more)$/i,
    it: /^(?:inizia(?: ora| subito)?|comincia|scopri(?: di più)?|per saperne di più|maggiori informazioni|invia|clicca qui|ok|sì|leggi (?:di più|tutto))$/iu } },
];
const COUNTED = new Set(['en', 'it']);
// The language of a page: its `<html lang>`, else the one of the project, else English, which
// is what a component with no document of its own was counted in before.
const langOf = (text) => { const m = /<html\b[^>]*\blang\s*=\s*["']?([A-Za-z]{2,3})/i.exec(text); return m ? m[1].toLowerCase() : null; };

function copyFindings(path, text, fallback = 'en') {
  const lang = langOf(text) || fallback;
  const body = text.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, (m) => m.replace(/[^\n]/g, ' '));
  const pieces = [...body.matchAll(/>([^<>{}]+)</g)].map((m) => ({ index: m.index + 1, text: m[1].replace(/\s+/g, ' ').trim() })).filter((p) => /\p{L}/u.test(p.text));
  const chars = pieces.reduce((n, p) => n + p.text.length, 0);
  if (!pieces.length) return [];
  const heads = [...body.matchAll(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/gi)].map((m) => ({ index: m.index, text: m[1].replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim() }));
  const labels = [...body.matchAll(/<(?:button|a)\b[^>]*>([\s\S]*?)<\/(?:button|a)>/gi)].map((m) => ({ index: m.index, text: m[1].replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim() }));
  const out = [];
  if (!COUNTED.has(lang)) out.push({ file: path, line: 0, note: `copy: not counted (language ${lang})` });
  const judge = (id, what, budget, hits) => {
    if (hits.length <= budget) return;
    const fails = hits.length > budget * 2 + 1;
    out.push({ file: path, line: lineOf(text, hits[budget].index), rule: id, found: `${hits.length} ${what} (budget ${budget}${fails ? ', fails the pass' : ''}): ${show(hits.slice(0, 3).map((h) => `"${h.text}"`).join(' '))}`, fix: 'rewrite from the fact sheet until within the budget', see: 'copy.md' });
  };
  for (const c of COPY) {
    const re = c.re instanceof RegExp ? c.re : c.re[lang];
    if (!re) continue;
    if (c.heads) judge(c.id, c.what, c.budget, heads.filter((h) => re.test(h.text)));
    else if (c.labels) judge(c.id, c.what, c.budget, labels.filter((l) => re.test(l.text)));
    else judge(c.id, c.what, c.budget, pieces.flatMap((p) => [...p.text.matchAll(re)].map((m) => ({ index: p.index, text: m[0] }))));
  }
  const dashes = pieces.flatMap((p) => [...p.text.matchAll(/—/g)].map(() => ({ index: p.index, text: '—' })));
  judge('copy-em-dash', `em dashes in ${chars} characters`, Math.floor(chars / 500), dashes);
  // Small uppercase labels: an eyebrow class, or uppercase with a tiny size on one element.
  const eyebrows = [...body.matchAll(/<[a-z][\w-]*\b[^>]*\bclass(?:Name)?\s*=\s*["'`]([^"'`]*)["'`][^>]*>([^<]{1,40})</gi)]
    .filter((m) => /(?<![\w-])(?:eyebrow|kicker|overline)(?![\w-])/.test(m[1]) || (/(?<![\w-])uppercase(?![\w-])/.test(m[1]) && /(?<![\w-])text-(?:xs|\[1[0-2]px\])(?![\w-])/.test(m[1])))
    .map((m) => ({ index: m.index, text: m[2].trim() }));
  judge('copy-eyebrow', 'small uppercase labels', 2, eyebrows);
  return out;
}

function all(text, re) {
  const out = [];
  for (const m of text.matchAll(re)) out.push({ index: m.index, text: m[0] });
  return out;
}

// Comments say what not to do; they are not findings.
function uncomment(text) {
  return text.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' ')).replace(/^\s*\/\/.*$/gm, (c) => ' '.repeat(c.length));
}

/** Findings for a list of `{ path, text }`; the project-level one comes last. The array also
 * carries `notes` (what was not counted) and `limits` (each tally's limit and its source). */
export function lint(files) {
  const findings = [], read = [], notes = [], scale = [];
  let animated = 0, reduced = false;
  const lang = files.map((f) => MARKUP.has(extname(f.path).toLowerCase()) && langOf(f.text)).find(Boolean) || 'en';
  for (const f of files) {
    // A DESIGN.md or a tokens.json declares the scale; it is read for that and nothing else.
    if (SCALE_FILE.test(f.path)) { scale.push(f); continue; }
    const ext = extname(f.path).toLowerCase();
    const text = uncomment(f.text);
    read.push({ path: f.path, text });
    if (MARKUP.has(ext)) for (const x of copyFindings(f.path, text, lang)) (x.note ? notes : findings).push(x);
    if (/prefers-reduced-motion|useReducedMotion|motion-reduce:|motion-safe:/.test(text)) reduced = true;
    animated += (text.match(/\b(?:transition|animation)\s*:|@keyframes\b|(?<![\w-])animate-[a-z]/g) || []).length;
    for (const rule of RULES) {
      if (rule.markup && !MARKUP.has(ext)) continue;
      const lines = new Set(); // one finding per rule and line: `-webkit-x` beside `x` is one fault
      for (const m of rule.find(text)) {
        const line = lineOf(text, m.index);
        if (lines.has(line)) continue;
        lines.add(line);
        findings.push({ file: f.path, line, rule: rule.id, found: show(m.text), fix: rule.fix, see: rule.see });
      }
    }
  }
  findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  const limits = declared([...scale, ...read]);
  findings.push(...tallies(read, limits));
  if (animated && !reduced) findings.push({ file: 'project', line: 0, rule: 'no-reduced-motion', found: `${animated} animated declarations, prefers-reduced-motion nowhere`, fix: 'honour reduced motion everywhere, in CSS and in script', see: 'motion.md' });
  return Object.assign(findings, { notes, limits });
}

export function report(findings, count, limit = 60) {
  const head = `ui lint: ${count} file${count === 1 ? '' : 's'} read, ${findings.length} finding${findings.length === 1 ? '' : 's'}`;
  // What was not counted, and the limits the tallies were held to, so a quiet run says why.
  const tail = (findings.notes || []).map((n) => `${n.file}  ${n.note}`);
  if (findings.limits) {
    const by = new Map();
    for (const [k, l] of Object.entries(findings.limits)) { const s = l.source === 'taste.md default' ? 'taste.md defaults' : `declared in ${l.source}`; by.set(s, [...(by.get(s) || []), `${k} ${l.limit}`]); }
    tail.push(`limits  ${[...by].map(([s, ks]) => `${ks.join(', ')} (${s})`).join('; ')}`);
  }
  if (!findings.length) return [`${head}\nnone of the checks a script can make; what needs eyes was not looked at`, ...tail].join('\n');
  const lines = findings.slice(0, limit).map((f) => `${f.line ? `${f.file}:${f.line}` : f.file}  ${f.rule}  ${f.found}  → ${f.fix} (${f.see})`);
  if (findings.length > limit) lines.push(`(${findings.length - limit} more, the same kinds; narrow the path)`);
  return [head, ...lines, ...tail].join('\n');
}

function walk(path, out) {
  const s = statSync(path);
  if (s.isDirectory()) { for (const n of readdirSync(path)) if (!SKIP.has(n)) walk(join(path, n), out); return; }
  if ((EXT.has(extname(path).toLowerCase()) || SCALE_FILE.test(path)) && s.size <= MAX_BYTES) out.push(path);
}

// Nothing runs on import: a test that loads this file must not read a tree.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const paths = args.filter((a) => !a.startsWith('--'));
  if (!paths.length || paths.some((p) => !existsSync(p))) {
    console.error('usage: node lint.mjs <file or folder> [...more] [--json]');
    process.exit(2);
  }
  const list = [];
  for (const p of paths) walk(resolve(p), list);
  const files = list.map((p) => ({ path: relative(process.cwd(), p).replace(/\\/g, '/') || p, text: readFileSync(p, 'utf8') }));
  const findings = lint(files);
  process.stdout.write((args.includes('--json') ? JSON.stringify({ files: files.length, findings, notes: findings.notes, limits: findings.limits }, null, 2) : report(findings, files.length)) + '\n');
}
