'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
// [selector, body] for every CSS rule (no nesting in these files)
function rules(css) {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(css.replace(/\/\*[\s\S]*?\*\//g, '')))) out.push([m[1].trim(), m[2]]);
  return out;
}
function cssOf(file) {
  const src = read(file);
  return file.endsWith('.html') ? [...src.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((x) => x[1]).join('\n') : src;
}

for (const file of ['control.css', 'about.html']) {
  test(`${file}: span.lang-he is right-to-left and isolated`, () => {
    const hit = rules(cssOf(file)).find(([sel, body]) => sel.split(',').map((s) => s.trim()).includes('span.lang-he')
      && /direction\s*:\s*rtl/.test(body) && /unicode-bidi\s*:\s*isolate/.test(body));
    assert.ok(hit, 'missing span.lang-he { direction: rtl; unicode-bidi: isolate }');
  });
  test(`${file}: direction is never set on body.lang-he or an unqualified .lang-he`, () => {
    for (const [sel, body] of rules(cssOf(file))) {
      if (!/(^|[^-\w])direction\s*:/.test(body)) continue;
      for (const s of sel.split(',').map((x) => x.trim())) {
        assert.ok(!/body\.lang-he/.test(s), `direction on ${s}`);
        const last = s.split(/\s+/).pop();
        if (/\.lang-he\b/.test(last)) assert.ok(/^span\.lang-he/.test(last), `unqualified .lang-he: ${s}`);
      }
    }
  });
}

test('pitch title keeps the Hebrew word and the slash inside one Hebrew span', () => {
  const html = read('control.html');
  const m = html.match(/<span id="pitch-bar-title">([\s\S]*?)<\/span>\s*<\/span>|<span id="pitch-bar-title">(.*)/);
  assert.ok(/<span class="lang-he">מהירות \/ Pitch<\/span><span class="lang-en">Pitch<\/span>/.test(html));
});

test('control.js announces the UI language switch', () => {
  assert.match(read('control.js'), /new CustomEvent\('livetext:ui-lang', \{ detail: lang \}\)/);
});
