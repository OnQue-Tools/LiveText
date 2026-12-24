'use strict';
// Pure logic behind the AI tab's language picker, engine row and Start refusals. UMD: module.exports
// in Node, globalThis.LtAiChoice in the browser (needs LtModelChoice loaded first in the browser).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./model-choice.js'));
  else root.LtAiChoice = factory(root.LtModelChoice);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (LtModelChoice) {
  const { offlineChoices, pickDefaultModel } = LtModelChoice;

  const languageOf = (state, code) =>
    ((state && state.languages) || []).find((l) => l && l.code === code) || null;

  // 'ready' (a usable model covers it), 'download' (a current list entry covers it), else 'online'.
  function languageTag(state, code) {
    const views = (state && state.models) || [];
    if (offlineChoices(views, code).length) return 'ready';
    const covered = views.some((v) => v.entry && v.entry.supported !== false && v.facts && v.facts.languages &&
      Object.prototype.hasOwnProperty.call(v.facts.languages, code));
    return covered ? 'download' : 'online';
  }

  function candidates(views) {
    return views.map((v) => ({ id: v.id, memoryMB: v.facts.memoryMB, speed: v.speed ? v.speed.label : 'unknown' }));
  }

  // What the engine row shows for one language. hints: the lines under the row, in order
  // ('need-one', 'no-backup', 'first-run', 'too-slow').
  // prefs: { engine: { [code]: 'builtin'|'soniox' }, model: { [code]: modelId } }
  function engineRowModel(state, code, prefs, hasKey) {
    const p = prefs || {};
    const views = offlineChoices((state && state.models) || [], code);
    const lang = languageOf(state, code);
    const soniox = !!(lang && lang.soniox);
    const sonioxOn = soniox && !!hasKey;
    const modelId = pickDefaultModel(candidates(views), p.model && p.model[code]);
    const perTier = {};
    for (const v of views) perTier[v.facts.tier] = (perTier[v.facts.tier] || 0) + 1;
    const radios = views.map((v) => ({
      value: v.id,
      tier: v.facts.tier,
      speed: v.speed ? v.speed.label : 'unknown',
      noPunctuation: v.facts.punctuation === false,
      // Named only when another radio has the same tier, so the two labels differ.
      source: perTier[v.facts.tier] > 1 ? (v.facts.source && v.facts.source.name) || null : null,
    }));
    const saved = p.engine && p.engine[code];
    let engine = 'builtin';
    if (!radios.length) engine = 'soniox';
    else if (saved === 'soniox' && sonioxOn) engine = 'soniox';
    const startEnabled = radios.length > 0 || sonioxOn;
    const hints = [];
    if (!startEnabled) hints.push('need-one');
    else if (!radios.length) {
      // Soniox is the only engine: a show on it has no offline backup (spec 5.1, 5.8).
      hints.push('no-backup');
      if (languageTag(state, code) === 'download') hints.push('first-run');
    } else if (engine === 'builtin') {
      const sel = radios.find((r) => r.value === modelId);
      if (sel && sel.speed === 'slow') hints.push('too-slow');
    }
    return { radios, soniox, hints, startEnabled, engine, modelId };
  }

  // Why Start was refused, by the code ai-precheck and ai-start answer with: [Hebrew, English].
  const REFUSAL = {
    'download-busy': ['יש לסיים או לבטל את ההורדה קודם', 'Finish or cancel the download first'],
    'speed-busy': ['בדיקת מהירות פועלת, נסו שוב בעוד רגע', 'A speed check is running, try again in a moment'],
    'no-key': ['אין מפתח Soniox', 'No Soniox key set'],
    'no-model': ['המודל אינו מותקן', "This model isn't installed"],
    'model-unknown': ['המודל אינו מותקן', "This model isn't installed"],
    'model-missing': ['קבצי המודל חסרים, יש להוריד שוב', 'Model files missing, download it again'],
    language: ['המודל לא תומך בשפה שנבחרה', "This model doesn't cover the chosen language"],
  };
  // A refusal's text: its code's copy, else main's error text (or the fallback) in both slots.
  function refusalText(res, fallback) {
    const code = res && res.code;
    if (typeof code === 'string' && Object.prototype.hasOwnProperty.call(REFUSAL, code)) return REFUSAL[code].slice();
    const text = (res && res.error) || fallback;
    return [text, text];
  }

  return { languageTag, engineRowModel, refusalText };
});
