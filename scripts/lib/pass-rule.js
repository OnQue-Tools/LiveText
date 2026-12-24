'use strict';
// The pass rule for listing a (model, language) pair. `bar` is the score of the Hebrew model
// (he-ivrit-zipformer2 on he) from the same results folder.
function passes(result, bar) {
  const reasons = [];
  const r = result || {};
  if (!(typeof r.score === 'number' && r.score <= bar)) reasons.push(`score ${r.score} is above the bar ${bar}`);
  if (r.emptyLines !== 0) reasons.push(`${r.emptyLines} empty lines`);
  if (!(typeof r.wrongScriptLines === 'number' && r.wrongScriptLines <= 1)) reasons.push(`${r.wrongScriptLines} wrong-script lines`);
  if (r.forcedBreakLoss !== 0) reasons.push(`forced-break loss ${r.forcedBreakLoss}`);
  if (r.noiseWords !== 0) reasons.push(`${r.noiseWords} noise words`);
  return { ok: reasons.length === 0, reasons };
}

module.exports = { passes };
