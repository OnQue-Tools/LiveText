'use strict';
// Fetches the dev copy of the Hebrew model that the tests and `npm run eval` use.
// The installer no longer carries a model: users download models from the app.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const BASE = 'https://huggingface.co/ivrit-ai/zipformer2-66m-streaming-he/resolve/main/sherpa-onnx/';
const DIR = path.join(__dirname, '..', 'models', 'he-zipformer2');
const FILES = {
  'encoder.int8.onnx': '6c6febcb74a09435315a1d872a6539f6e7fc2c333533f14c74edc0e85c49ffcd',
  'decoder.int8.onnx': 'feb03e7c8aa761593a9284a6fa1e91259be3702de75f630062256c1a59c5a906',
  'joiner.int8.onnx': '1d2c6d8e6dabc5eb52de52e95718e9bdfbffbfe7ead3808fb5ffd74e83bd9cae',
  'tokens.txt': 'e4ebb5e72a6aeef47437a55fa2308ebbedb7c51c557de7a89bf965c23ea9af4a',
};
const LICENSE = 'Model: ivrit-ai/zipformer2-66m-streaming-he (https://huggingface.co/ivrit-ai/zipformer2-66m-streaming-he). License: CC-BY-4.0 (https://creativecommons.org/licenses/by/4.0/).\n';

function sha256(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}

async function download(name, dest) {
  const res = await fetch(BASE + name, { redirect: 'follow' });
  if (!res.ok) throw new Error('Download failed for ' + name + ': HTTP ' + res.status);
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(dest));
}

async function main() {
  fs.mkdirSync(DIR, { recursive: true });
  let downloaded = 0;
  for (const [name, expected] of Object.entries(FILES)) {
    const file = path.join(DIR, name);
    if (fs.existsSync(file) && (await sha256(file)) === expected) continue;
    console.log('Downloading ' + name + ' ...');
    await download(name, file);
    downloaded++;
    if ((await sha256(file)) !== expected) {
      fs.rmSync(file, { force: true });
      console.error('sha256 mismatch for ' + name);
      process.exit(1);
    }
  }
  fs.writeFileSync(path.join(DIR, 'MODEL-LICENSE.txt'), LICENSE);
  console.log(downloaded === 0
    ? 'All four model files verified, nothing downloaded.'
    : 'Downloaded ' + downloaded + ' file(s); all four model files verified.');
}

main().catch((err) => { console.error(err.message); process.exit(1); });
