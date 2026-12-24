'use strict';
// Pure row models for the "Offline languages" panel: one section per language, one row per model
// that covers it. UMD: module.exports in Node, globalThis.LtModelRows in the browser.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./languages.js'));
  else root.LtModelRows = factory(root.LtLanguages);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (LtLanguages) {
  // Remove comes first: the group is right-aligned, so its wider armed label ("Click again to
  // remove") grows into free space on the left and never moves another button under the pointer.
  const ACTIONS = {
    available: ['download'],
    installed: ['remove', 'check'],
    update: ['remove', 'update', 'check'],
    broken: ['remove', 'download'],
    withdrawn: ['remove'],
    unsupported: [],
  };

  function memoryText(memoryMB) {
    return memoryMB < 1000 ? memoryMB + ' MB' : (memoryMB / 1000).toFixed(1) + ' GB';
  }

  // A current, supported list entry with another version than the installed one.
  const replacement = (view) => !!(view.entry && view.entry.supported !== false && view.installed
    && view.entry.version !== view.installed.version);

  function noteFor(view) {
    if (view.status === 'withdrawn') return { kind: 'withdrawn', text: view.withdrawnNote || '' };
    if (view.status === 'unsupported') return { kind: 'newer', text: '' };
    if (view.status === 'broken') return { kind: 'broken', text: '' };
    return null;
  }

  function rowFor(view, code, busy) {
    const f = view.facts;
    const downloading = !!busy && busy.kind === 'download' && busy.id === view.id;
    const checking = !!busy && busy.kind === 'speed' && busy.id === view.id;
    let actions = (ACTIONS[view.status] || []).slice();
    // OnQue withdrew this version and lists another: offer the Update instead of Remove-then-Download.
    if (view.status === 'withdrawn' && replacement(view)) actions.push('update');
    if (downloading) actions = ['cancel'];
    const disabled = [];
    if (busy && !downloading) {
      for (const a of actions) if (a === 'download' || a === 'update' || a === 'check') disabled.push(a);
      if (checking && actions.includes('remove')) disabled.push('remove'); // the engine refuses it
    }
    const s = f.score && f.score[code];
    return {
      id: view.id,
      tierWord: f.tier,
      sourceName: f.source ? f.source.name : '',
      sourceUrl: f.source ? f.source.url : '',
      noPunctuation: f.punctuation === false,
      downloadMB: f.downloadMB,
      memoryText: memoryText(f.memoryMB),
      score: s ? { value: s.value, unit: LtLanguages.scoreUnit(code), test: s.test } : null,
      realShow: !!(f.realShowTested && f.realShowTested[code] === true),
      licenceName: f.licence ? f.licence.name : '',
      licenceUrl: f.licence ? f.licence.url : '',
      speed: view.speed ? view.speed.label : 'unknown',
      alsoAdds: Object.keys(f.languages || {}).filter((c) => c !== code),
      status: view.status,
      actions,
      disabled,
      progress: downloading ? { doneBytes: busy.doneBytes || 0, totalBytes: busy.totalBytes || 0 } : null,
      checking,
      note: noteFor(view),
    };
  }

  function sections(state, focusCode) {
    const languages = (state && state.languages) || LtLanguages.LANGUAGES;
    const views = (state && state.models) || [];
    const busy = (state && state.busy) || null;
    const byCode = new Map();
    for (const v of views) {
      for (const code of Object.keys((v.facts && v.facts.languages) || {})) {
        if (!byCode.has(code)) byCode.set(code, []);
        byCode.get(code).push(v);
      }
    }
    if (focusCode && !byCode.has(focusCode)) byCode.set(focusCode, []);
    const out = [];
    for (const [code, vs] of byCode) {
      const lang = languages.find((l) => l.code === code);
      out.push({
        code,
        english: lang ? lang.english : code,
        title: lang ? LtLanguages.displayName(lang) : code,
        rows: vs.map((v) => rowFor(v, code, busy)),
        onlineOnly: vs.length === 0,
      });
    }
    out.sort((a, b) => (a.code === focusCode ? -1 : b.code === focusCode ? 1 : 0)
      || a.english.localeCompare(b.english) || (a.code < b.code ? -1 : 1));
    return out.map(({ english, ...s }) => s);
  }

  // Megabytes as the list, the row and the disk error count them: 1,000,000 bytes.
  const megabytes = (bytes) => Math.round(bytes / 1e6);

  return { sections, memoryText, megabytes };
});
