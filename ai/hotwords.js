'use strict';
// Helpers that turn the model's tokens.txt and a names list into the files
// sherpa-onnx needs for hotword boosting.

const SPECIAL = new Set(['<blk>', '<sos/eos>', '<unk>']);

// tokens.txt lines are "<piece> <id>"; bpe.vocab lines are "piece\tscore" with score = -id.
function bpeVocabFromTokens(tokensTxt) {
  let out = '';
  for (const line of tokensTxt.split(/\r?\n/)) {
    const cut = line.lastIndexOf(' ');
    if (cut <= 0) continue;
    const piece = line.slice(0, cut);
    const id = Number(line.slice(cut + 1));
    if (SPECIAL.has(piece) || !Number.isFinite(id)) continue;
    out += piece + '\t' + (id === 0 ? 0 : -id) + '\n';
  }
  return out;
}

// One name per line, trimmed, no empties, no exact duplicates.
function hotwordsText(names) {
  const seen = new Set();
  let out = '';
  for (const raw of names) {
    const name = String(raw).trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out += name + '\n';
  }
  return out;
}

module.exports = { bpeVocabFromTokens, hotwordsText };
