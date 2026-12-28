# AI captions: release checks

Spec reference: `docs/specs/2026-11-14-ai-captions-design.md` section 7.

**Release order (language packs, spec section 5.7):** these checks run once, on the combined build that includes the language-pack work. Do not run them on an earlier build and again later.

Machine for the automated runs: Windows 11 Pro, Intel Core i7-11800H (8 cores, 16 threads), 32 GB RAM, Node 26.7.0, packaged build `release/win-unpacked/LiveText.exe` (installer `release/livetext-setup-win.exe`, 140 MB), branch `ai-captions`.

"Live mic" in the automated runs means Chromium's fake capture looping `test-assets/show-16k.wav` (the owner's recording), not a person speaking.

## Results

The soak, crash-recovery and 1-thread numbers below were measured on commit 7c4b2bb (version 1.0.1), before the fix wave. The fix wave is commits 175725d..bd1cda9 (version 1.1.0). After it, `npm test` is 115/115 and `npm run eval` gave WER 0.04, RTF 0.024, median lag 0.3 s, p90 lag 0.96 s; these figures come from the fix report and were not re-run here.

**Maintainer note:** the installer in `release/` was built from 7c4b2bb. Rebuild it with `npm run dist:win` (which now runs fetch-model, tests and eval first) before release, and run the owner checks on the rebuilt installer.

| # | Check | Date | Machine | Result |
|---|-------|------|---------|--------|
| A1 | `npm test` (on 7c4b2bb) | 2026-11-14 | Windows 11, i7-11800H | PASS: 98 tests, 0 failed |
| A1 | `npm test` (after fix wave, bd1cda9) | 2026-11-14 | Windows 11, i7-11800H | PASS: 115/115 (from fix report) |
| A1 | `npm run eval` (on 7c4b2bb) | 2026-11-14 | Windows 11, i7-11800H | PASS: WER 0.04, rtf 0.027, lag 0.3 / 0.96 s |
| A1 | `npm run eval` (after fix wave) | 2026-11-14 | Windows 11, i7-11800H | PASS: WER 0.04, rtf 0.024, lag 0.3 / 0.96 s (from fix report) |
| A2 | 30-minute run, packaged build, fake-mic feed (on 7c4b2bb) | 2026-11-14 | Windows 11, i7-11800H | PASS: engine memory flat, captions never froze, editor bounded at 50 |
| A3 | Engine crash (utility process killed once, on 7c4b2bb) | 2026-11-14 | Windows 11, i7-11800H | PASS with note: 1.5 s vs about 1 s target (200 ms polling, so about +/-0.2 s); text on screen kept |
| A6 | `eval-recording.js --threads 1` (reference only, on 7c4b2bb) | 2026-11-14 | Windows 11, i7-11800H | rtf 0.03 |

Owner checks (fill in as you go; details in "Checks for the owner"):

| # | Check | Date | Machine | Result |
|---|-------|------|---------|--------|
| O1 | Soniox stays up through silence | | | |
| O2 | Network loss falls back (step 4) | | | |
| O3 | Input device unplugged (step 5) | | | |
| O4 | Slowest laptop, `--threads 2` (step 6) | | | |
| O5 | Install 1.1.0 over 1.0.1 upgrades in place | | | |
| O6 | Real mic or venue feed, 10 minutes | | | |
| O7 | Linux AppImage, 10 minutes (step 7) | | | |
| O8 | Landing page card size (step 8) | | | |
| O9 | Publish the list and licences | 2026-11-21 | S3 `app.onque.io/downloads/` | DONE: `livetext-models.json` (schema 1, 60 languages, 4 models; `no-cache`) and `livetext-licence-{apache-2.0,cc-by-4.0,openmdw-1.1}.txt` uploaded, CloudFront invalidated; https://onque.io/downloads/livetext-models.json serves `application/json`, byte-identical to `model-list/livetext-models.json`. Found because LiveText on the Mac listed no models (onque.io had served its home page for the missing file) |
| O10 | Network drop mid-download | | | |
| O11 | Native-speaker checks | | | |
| O12 | Voice follow rehearsal with a real presenter | | | |
| O13 | `toggleFollow` on a MIDI note | | | |

### Step 1: eval summary

Both commands exit 0.

Default threads (`npm run eval`):

```json
{ "wer": 0.04, "errors": 7, "words": 175, "rtf": 0.027, "lagMedian": 0.3, "lagP90": 0.96, "segments": 31, "maxSegmentSec": 10.4 }
```

Thresholds: WER <= 0.05, rtf <= 0.2, median lag <= 1.0 s, p90 lag <= 1.5 s. All met.

One thread (`node scripts/eval-recording.js test-assets/show-16k.wav test-assets/show-reference.txt --threads 1`):

```json
{ "wer": 0.04, "errors": 7, "words": 175, "rtf": 0.03, "lagMedian": 0.28, "lagP90": 0.92, "segments": 31, "maxSegmentSec": 10.4 }
```

This machine runs the model at about 33x real time on one thread. Use it as the reference when measuring the slow laptop.

### Step 2: 30-minute run

Built-in engine, started from the AI tab, fake capture looping the recording. The engine is the utility process (`--type=utility`, NodeService). Working set in MB, CPU time is cumulative seconds. "Captions changed" compares the output window text against the previous sample.

| Minute | Engine memory (MB) | Engine CPU time (s) | Main (MB) | Renderers (MB) | Captions changed | Editor children |
|-------:|-------------------:|--------------------:|----------:|---------------:|:----------------:|----------------:|
| 0 | 236.8 | 1.8 | 96.0 | 91.4, 67.5 | n/a (first) | 1 |
| 5 | 252.9 | 51.0 | 94.9 | 109.2, 72.2 | yes | 50 |
| 10 | 250.7 | 100.3 | 95.7 | 111.7, 75.3 | yes | 50 |
| 15 | 255.9 | 150.3 | 96.3 | 112.6, 78.4 | yes | 50 |
| 20 | 252.8 | 198.5 | 96.4 | 115.3, 81.9 | yes | 50 |
| 25 | 248.1 | 247.3 | 96.4 | 115.7, 82.0 | yes | 50 |
| 30 | 249.1 | 296.8 | 96.5 | 115.8, 82.0 | yes | 50 |

- Engine memory rose about 16 MB in the first 5 minutes (model warm-up), then stayed between 248 and 256 MB. No steady climb.
- Engine CPU is about 49.5 s per 5 minutes, a steady 16% of one core, with no growth over time.
- Main process flat at about 96 MB. Renderers grew slowly (control 91 to 116 MB, output 68 to 82 MB), most of it in the first 20 minutes and flattening by minute 25 to 30. Worth a glance on a longer run, but not a leak signal at this length.
- The editor reaches its cap of 50 children by minute 5 and stays there, so it is bounded (limit in the brief: 50).
- Captions changed at every sample. The status line read "listening, built-in engine" throughout.

### Step 3: engine crash

After the 30-minute sampling, the engine utility process (pid 26052) was killed with `taskkill /F` while captions were running. Status and output text were polled every 200 ms for 15 s.

| Time after kill | Status line | Output window |
|----------------:|-------------|---------------|
| 0 ms | listening, built-in engine | text unchanged |
| about 300 ms | "starting..." (the restart state) | text unchanged |
| about 1.5 s | listening, built-in engine (new engine pid 34720) | text unchanged |

- Recovered to listening within 1.5 s of the kill (target was about 1 s; polling every 200 ms, so about +/-0.2 s; about 1.2 s after the restart state appeared).
- The caption text on screen before the kill stayed on screen through the restart. AI was still running afterwards.
- Note: the restart state is shown as "starting..." in Hebrew (the status text the app uses), not the word "restarting".
- No console exceptions or errors were recorded in either window during the run.

## Automated results: language packs

Date 2026-11-15. Machine: Windows 11 Pro, Intel Core i7-11800H (8 cores, 16 threads), 32 GB RAM, Node 26.7.0. Branch `language-packs`, commit c0f3dc3.

**Which build ran each check.** The model list is not on onque.io yet (owner check O9), so the packaged app cannot list models. Every check that needs the list (L1 to L11) ran in the **dev app**: `LIVETEXT_MODEL_LIST=model-list/livetext-models.json npx electron .` (not packaged). The **packaged build** `release/win-unpacked/LiveText.exe` (from `npm run pack` on c0f3dc3, `LIVETEXT_MODEL_LIST` unset) ran L12 and L13, with the models the dev app had installed.

**How.** As for v1.1.0: Chromium's fake capture (`--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=<wav>`, which loops the file), the windows driven and read over the Chrome DevTools Protocol, screenshots taken from the windows. Two more Chromium flags, `--disable-features=CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows`: without them a LiveText window covered by another window stops painting and screenshots hang. Dev runs used a Spanish feed: 7 different es_419 FLEURS clips joined with 0.8 s of silence (80 s, 16 kHz). The packaged run used `test-assets/show-16k.wav`. No Soniox key was set, and the Soniox engine was never selected.

**Models folder** `%LOCALAPPDATA%\LiveText\models`. Before: did not exist. After: `he-ivrit-zipformer2/1/` (6 files, 72,337,319 bytes), `nemotron35-560ms-int8/1/` (6 files, 682,220,947 bytes) and `speed.json`, 754,558,558 bytes (720 MiB) in all. Both models stay installed (remove them in the panel if not wanted).

| # | Check | Date | Machine | Result |
|---|-------|------|---------|--------|
| L1 | AI tab before any download: language picker, hint, Start (dev app) | 2026-11-15 | Windows 11, i7-11800H | PASS: the picker lists 60 languages, Hebrew selected as "עברית / Hebrew · זמין להורדה" (download available). With no model and no key, the need-one hint "Download a language or enter a Soniox key" shows and Start is disabled |
| L2 | Direction from the picker, before and after downloads (step 3, dev app) | 2026-11-15 | Windows 11, i7-11800H | PASS: English gives the output `ltr`, Arabic `rtl`, English `ltr` again (computed `direction` and `dir` of the output text box). Same after the downloads, when Arabic is "offline ready" |
| L3 | Offline languages panel renders (dev app) | 2026-11-15 | Windows 11, i7-11800H | PASS: 13 sections, Hebrew first. One row per model with tier, source link, size, memory, score, licence, "tested on a real show" (Hebrew) and "Also adds: … (11 languages)" (NVIDIA) |
| L4 | Step 1: Hebrew download through the panel, then the automatic speed check (dev app) | 2026-11-15 | Windows 11, i7-11800H | PASS: "Downloading… 0% (0 of 69 MB)", "97% (67 of 69 MB)", "✓ Installed" about 3 s after Download, speed ratio 0.024: "fits this computer". The AI tab then shows "Offline · Light" with "fits this computer", tag "offline ready", Start enabled |
| L5 | Step 1: NVIDIA download through the panel, then the automatic speed check (dev app) | 2026-11-15 | Windows 11, i7-11800H | PASS: 682,218,072 bytes, downloaded and verified in 14 s, speed ratio 0.240: "fits this computer". "✓ Installed" in all 12 of its language sections. See note 1 on the MB count |
| L6 | Escape while the panel is open (dev app) | 2026-11-15 | Windows 11, i7-11800H | PASS: Escape is bound to Hide, and without the panel it blanks the output. With a typed line on the output and the panel open, a real Escape key press closes the panel and the line stays on the output |
| L7 | Step 2: Spanish captions, NVIDIA (dev app) | 2026-11-15 | Windows 11, i7-11800H | PASS: Spanish text with punctuation on the output for 75 s, status "Listening, offline engine", session log line `(AI: Spanish · NVIDIA Accurate)` |
| L8 | Step 4: corrupt file (dev app) | 2026-11-15 | Windows 11, i7-11800H | PASS: `decoder.int8.onnx` of the Hebrew model truncated to 0 bytes while LiveText ran. Start with Hebrew refused: "Error: Model files missing, download it again" (badge "AI STOPPED: …"). The panel shows the row without "✓ Installed", with the note "Model files missing, download it again" and Download / Remove. Download put it back ("✓ Installed", speed 0.027 "fits") in about 5 s |
| L9 | Step 5: panel actions while captions run (dev app) | 2026-11-15 | Windows 11, i7-11800H | PASS: during Spanish captions the Manage button, picker and engine radios are disabled. With the panel open when captions start (the toggle-AI key path), within one 2 s refresh all 28 row buttons are disabled and the panel shows "Not available while captions run". Download, Remove and Check speed sent over IPC are refused with `running` |
| L10 | Step 5: Start while a download runs (dev app) | 2026-11-15 | Windows 11, i7-11800H | PASS: during the NVIDIA download (L5, at 157 of 682 MB), Start with Hebrew is refused: "Error: Finish or cancel the download first" (badge "AI STOPPED: Finish or cancel the download first"). The download carried on |
| L11 | About window, speech-model row (dev app) | 2026-11-15 | Windows 11, i7-11800H | PASS with note: the Hebrew and English sentences are stacked and legible. See note 3 |
| L12 | Packaged: panel when the list can't be fetched, and Check speed on Hebrew | 2026-11-15 | Windows 11, i7-11800H | PASS: list fetch failed (`unreachable`), the panel shows "Couldn't reach OnQue to list more languages" and still lists both installed models in their 13 sections. Check speed: "Checking speed…" for about 2 s, then "fits this computer", ratio 0.026 (new result written to `speed.json`). So the speed check reads the clip from inside `app.asar` |
| L13 | Step 6: Hebrew regression, 2 minutes (packaged) | 2026-11-15 | Windows 11, i7-11800H | PASS: captions as in v1.1.0 (details below) |

### L7: Spanish session log (dev app)

```
[11:51:36] (AI: Spanish · NVIDIA Accurate)
[11:51:41] En la Tierra no se percibe su movimiento, ¿cierto?
[11:51:56] Destruimos nuestras casas a partir de las plantas y con ellas también fabricamos ropa. La mayoría de los alimentos que ingerimos son plantas. Sin ellas, los animales no sobrevivirían
[11:52:05] Durante esta fase de la historia de Europa, la iglesia católica, que había acumulado riqueza y poder, fue cuestionada
[11:52:13] Las escenas se proyectan en las pirámides y todas ellas son iluminadas
```

The feed was already playing when Start was pressed, so the first sentence starts part-way through.

### L13: Hebrew regression (packaged)

Hebrew, "Offline · Light" (ivrit.ai), Start, 2 minutes, then Stop.

- Log line `(AI: Hebrew · ivrit.ai Light)`, then 19 finals. The status read "Listening, offline engine" and the badge "AI ON AIR" at every 5-second sample. The output text changed at every sample.
- First text on the output 5.5 s after Start. The feed was already playing, so this depends on where in the recording Start falls (v1.1.0: 2.8 s).
- Word error rate of the logged finals against `test-assets/show-reference.txt`, aligned to the matching stretch: 9 errors in 109 words (0.083). The v1.1.0 live check's log, scored the same way: 8 in 66 (0.12). Fake capture goes through Chromium's audio path, so it scores below `npm run eval` (0.04).
- Same text as v1.1.0, word for word, for example: "אני אתחיל להגיד כל מיני שטויות עכשיו, כמו הבוכים הבאים, גבירותיי ורבותיי", "גיא זו ארץ, מה שלומך היום? האם אתה מוכן להתחיל את התוכנית", "אז גבירותיי ורבותיי, ברוכים הבאים לטקס".
- After Stop the editor is editable again.

### Notes from the automated run

1. **MB in the progress line.** The panel row says "682 MB" (and "72 MB" for Hebrew), but the progress line counts in MiB: "of 651 MB" (and "of 69 MB"). The bytes are right (682,218,072). To match, `ai/models-panel.js` line 81 (`mb`) would divide by 1,000,000. Cosmetic.
2. **A broken model's language reads "online only".** While the Hebrew model was broken (L8), the picker showed "עברית / Hebrew · מקוון בלבד" (online only), not "download available", although the panel offers Download. `languageTag` in `ai/ai-choice.js` (lines 14 to 20) counts only models with status `available`. Cosmetic, until the model is downloaded again.
3. **About window: the top of the logo is cut off.** The About content is 559 px tall in a 523 px window (popup 460 x 560, `main.js` line 597). The body is a centred flex column (`about.html` lines 13 to 21), so the extra 36 px go above the top: the logo badge starts at -36 px and can't be scrolled to. The new speech-model row made the content taller. Cosmetic.
4. A refused Start (L8, L10) puts "Error: …" on the status line and a red "AI STOPPED: …" badge that stays until it is clicked or Start is pressed again, even after the download has finished. This is how every refusal shows; recorded, not a failure.
5. Not done here: network drop mid-download (owner check O10), the list on onque.io (O9).

## Voice follow evaluation

Date 2026-11-15. Machine: Windows 11 Pro for Workstations, Intel Core i7-11800H (8 cores, 16 threads), 32 GB RAM, Node 26.7.0. Branch `voice-follow`.

This is the gate in spec `docs/specs/2026-11-15-voice-follow-design.md` section 6. It was revised during Task 3; see "How the gate changed" below.

**How.** `scripts/eval-follow.js` runs the app's offline engine in Node, with 2 threads and levelling on, as in the app. It feeds the engine's partials and finals to the voice follow aligner (`ai/follow-align.js`).
- **Timing:** events are timed by the seconds of audio fed so far, not by wall clock, so the engine's compute latency isn't modelled. The model's own output rhythm is in the timing: the ivrit model emits text every 1.28 s of audio, and NVIDIA every 0.56 s.
- **Scenarios:**
  - Each script is 12 different FLEURS sentences (FLEURS repeats are dropped), joined with 0.6 s of silence. Each sentence counts from its speech onset inside its clip.
  - Skip: the script has 3 extra sentences that the audio leaves out.
  - Ad-lib: the audio adds 2 sentences that aren't in the script, after sentence 5.
  - Repeat: the audio says sentence 7 twice.
- **Gates:**
  - Straight read: on the spoken sentence for at least 90% of speech time, allowing 2.5 s of lag.
  - Recovery after a skip, an ad-lib or a repeat: within 4 s.
  - No moves during an ad-lib, and no false jumps. During an ad-lib, including the silence before it, the cursor must stay within 2 words of the word it held when the ad-lib began. Consecutive ad-libs count as one. So a cursor that creeps 2 words at a time fails.
  - Show recording: reaches at least 95% of the script and never jumps back more than 3 words. It also reaches 25%, 50%, 75% and 95% of the script no later than that share of the audio plus 15 s, so a cursor that sticks and then jumps near the end fails.
  - An engine limit on the straight read's onRatio counts only while the left-out samples are at most 10% of the speech samples. Above that it is a FAIL.

The last three rules were tightened after the final review (2026-11-15). They are tested in `test/follow-score.test.js`: a creeping cursor, an engine that goes quiet for good, and a cursor that jumps near the end and holds all FAIL.

```
node scripts/eval-follow.js --model he-ivrit-zipformer2 --lang he
node scripts/eval-follow.js --model nemotron35-560ms-int8 --lang en
node scripts/eval-follow.js --model nemotron35-560ms-int8 --lang es
node scripts/eval-follow.js --show
```

Each run writes `test-data/eval-follow/<model>__<lang>.json` (not committed), which holds every engine event and the aligner's answer to it. `--write-wav <dir>` also writes each scenario's audio and script (`<lang>-<scenario>.wav` and `.txt`), for the live check.

| Run | Straight onRatio | Skip recovery | Ad-lib recovery | Repeat recovery | Ad-lib moves | False jumps | Result |
|---|---|---|---|---|---|---|---|
| Hebrew, ivrit.ai (`he-ivrit-zipformer2`) | 0.924 | 1.96 s | 4.62 s, known limit (ceiling 6 s) | 2.00 s | 0 | 0 | PASS with 1 known limit |
| English, NVIDIA (`nemotron35-560ms-int8`) | 0.995 | 2.46 s | 1.70 s | 2.56 s | 0 | 0 | PASS |
| Spanish, NVIDIA (`nemotron35-560ms-int8`) | 0.962 | 3.70 s | 2.96 s | 1.92 s | 0 | 0 | PASS |
| Hebrew show recording (`test-assets/show-16k.wav`, 175 script words) | reached 0.994 (word 174 of 175); quarters at 32.2, 66.8, 110.3 and 176.8 s (limits 63.45, 111.90, 160.34 and 199.10 s) | | | | | largest backward move: 0 words | PASS |

The ad-lib moves and false jumps columns count all four scenarios of each run.

**Re-run after the final-review fixes** (2026-11-15, same machine). The aligner changed (the speech-in-flight barrier) and the gate was tightened (above), so all four runs were repeated. Every result is as in the table. Every track and every engine event log is identical to the first run's: the evaluation never moves the script by hand, so the barrier is never set. The tightened rules pass: 0 ad-lib moves with the silence before each ad-lib counted, no engine limit used, and the show's quarters are in time.

**Final aligner constants** (`DEFAULTS` in `ai/follow-align.js`, unchanged from Task 2): `{ tail: 8, back: 40, ahead: 300, nearMax: 12, nearStrong: 2, farStrong: 4, reviseMin: -3, strongLen: 3 }`.
- Tuning was tried by replaying the recorded engine events: every constant one at a time, plus a 1440-combination grid on the first gate.
- On the final gate, only nearMax 30 or farStrong 3 (or 2) clear the Hebrew ad-lib. Both loosen the far-jump guard, so they were rejected.
- Other changes left the result as it was or made it worse. For example, nearStrong 1 caused ad-lib moves in English and Spanish.

**Engine limits.** None in the final runs. No gate miss had an engine-silent window.

**Known limits** (ruled, spec section 6):
1. **Hebrew ad-lib recovery: 4.62 s.** The gate is 4 s, and the ruled ceiling is 6 s. It is listed in `KNOWN_LIMITS` in `scripts/eval-follow.js`, so anything above 6 s fails. Evidence from the event log:
   - The engine emitted nothing for script sentence 5 (clip 51.18-57.06 s): there are no events from 52.70 s to 60.40 s. Voice follow stayed at the end of sentence 4 (word 105).
   - It emitted nothing again from 68.00 s to 77.00 s, across the second ad-lib and the start of sentence 6 (speech onset 73.68 s).
   - The only event in the measured window (73.68-77.68 s) is a partial at 77.00 s, "ולאחר מכן עוברת לב".
     - It holds 3 strong words. The match is about 25 words ahead, because the first dropout left voice follow a sentence behind.
     - That makes it a far jump, which needs 4 strong words, so voice follow held.
   - At 78.30 s the next partial completed the clause, and voice follow jumped to the end of sentence 6.
   - The same dropout of sentence 5 happens in the straight and skip runs, which still pass.
2. **Hebrew output rhythm.** The ivrit model emits text every 1.28 s of audio. So Hebrew voice follow moves in steps of about 1.3 s, and in the straight read it entered each new sentence 0.6 to 3.2 s after its speech started (median about 1.7 s). The 2.5 s lag allows for this.

**How the gate changed during Task 3** (spec section 6). The first gate failed Hebrew, English and Spanish, and no aligner constants passed it. The reasons:
- It took FLEURS recordings by index, and FLEURS records each sentence 2 to 3 times.
- It timed each sentence from its clip's first sample, which can be up to about 1.5 s of silence.
- It allowed 1.5 s of lag.
- It counted a correct but late move as a false jump.
- It measured repeat recovery as 0 by construction.

The rulings:
- different sentences, timed from speech onset;
- a 2.5 s lag for both the on-sentence ratio and false jumps;
- repeat recovery timed until the move back;
- engine limits, and known limits with a ceiling.

## Automated results: voice follow, live

Date 2026-11-15. Machine: Windows 11 Pro for Workstations, Intel Core i7-11800H, 32 GB RAM, Node 26.7.0. Branch `voice-follow`. Dev app (`npx electron .`), Hebrew UI, prompter mode, the offline Hebrew engine ("Offline · Light", `he-ivrit-zipformer2`), never Soniox. The microphone was Chromium's fake capture (`--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=<wav>`), the windows were driven and read over the Chrome DevTools Protocol. Times are seconds from the click on Start. The fake file starts looping when the stream opens, so allow about 1 s of skew against the clip's own time. The ad-lib and skip audio and scripts were regenerated with `node scripts/eval-follow.js --model he-ivrit-zipformer2 --lang he --write-wav <dir>`, which passed again (ad-lib recovery 4.62 s, the known limit above).

| # | Check | Date | Machine | Result |
|---|-------|------|---------|--------|
| V1 | Hebrew show recording, `show-16k.wav` (193.8 s) with `show-reference.txt` (175 words) (Step 1) | 2026-11-15 | Windows 11, i7-11800H | PASS: the cursor reached 25% at 33.1 s, 50% at 67.1 s, 75% at 107.4 s and 95% at 176.5 s, and the last word (174 of 0-174) at 195.5 s. It never went back (largest step back 0 words; the gate allows 3). The status read "עוקב אחרי הדובר" (following) in 194 of 194 once-a-second samples, never "holding". The output reading-line word trailed the cursor by 0 to 4 words. Gliding: output offset sampled every frame for 4 s at 30 s and at 90 s (241 frames each, 17 ms frame gap). Largest step in a frame 2.66 px and 3.42 px against a line height of 61.98 px, that is 0.043 and 0.055 of a line, so no line snaps. The script stays where it is after Stop. |
| V2 | Ad-lib (`he-adlib`, 230 words) (Step 2) | 2026-11-15 | Windows 11, i7-11800H | PASS with the known limit: the cursor stopped at word 105 and held through the ad-lib (59 to 74 s of audio); the status turned to "holding" at 68 s and the output did not move. It resumed at 79.2 s on word 135, which is 4.7 s after the speech onset of the next script sentence (74.5 s), the same as the evaluation (4.62 s, known limit, ceiling 6 s). The cause is the engine's dropout for sentence 5 (the cursor sat at word 105 from 53 s), as recorded above. It reached word 229 of 229 and never went back. |
| V3 | Skip (`he-skip`, 279 words) (Step 2) | 2026-11-15 | Windows 11, i7-11800H | PASS: the audio leaves out script words 124 to 172. The cursor held at word 105 (the engine dropout again), then jumped to word 177 at 61.1 s, 1.9 s after the next sentence's speech onset (59.2 s; the evaluation measured 1.96 s), and followed to word 278 of 278. No false jump, never went back. |
| V4 | Manual override with speech in flight (re-run after the final-review fixes) | 2026-11-15 | Windows 11, i7-11800H | PASS. **Audio:** `show-16k.wav` from 0 to 60 s, then 0.5 s of silence, then from 120.64 s to the end (133.7 s). 120.64 s is a pause just before script word 141, "כמו". **Script:** `show-reference.txt` with a marker before word 141. At 60 s the presenter is mid-phrase ("אני אתחיל להגיד כל מיני שטויות"). The engine carried that phrase across the cut: its next partials repeated those words along with the new ones ("... כמו שמות אלון"). **Marker Out button** at 60.5 s (session word 81, output word 79): the output jumped from offset 1794.6 to 3437.7 in one frame (reading-line word 141). Then it followed forward from there: 142 at 66 s, 148 at 76 s, 172 at 128.8 s. Session and output words never went below 141, the offset never went below the jump target, and no frame moved the script back (largest backward step 0.00 px). **Pitch slider** at 10 from 60.3 s until the reading line reached the marker (word 140 at 67.1 s), then released. The status read "מושהה, שליטה ידנית" while held. After the release, the words never went below 141, no frame moved back, and it followed on from 145 at 68 s to 172. Words 74 to 85 are more than 40 words behind 141, outside the aligner's search window, so these two runs can't show the fix alone. **Marker inside the search window** (an extra run): audio from 72.10 s after the cut, marker before word 95. At the Out click (60.5 s) a 9-word phrase was in flight. The words never went below 96, no frame moved back, and it followed on to 151. The same splice through the offline engine, replayed through the code before this fix, sends word 81 (the drag back) 0.1 s after the jump; this code's first send is 99. **Follow off** twice (100 s and 116 s, 3 s each): the status read "כבוי" and the offset didn't change (3882.1 and 4036.2). **Follow on:** it re-anchored at the reading-line word (158 and 165), the offset stayed put (0 px back in the next 3 s), and following went on. Before this wave's hold rule, the same toggle glided the script back 28 px (0.45 of a line). |
| V6 | Typed prompter mode on long scripts: layout cost (final review I1) | 2026-11-15 | Windows 11, i7-11800H | PASS. Prompter mode, no AI run, pitch 1, 64 characters typed into the inline editor 120 ms apart (one every 6th a space). Scripts are `show-reference.txt` repeated (5,001 and 20,001 words). A wrapper installed over the DevTools Protocol (no source change) counted and timed every output layout rebuild. **Before** (b74d479): 5k words, 64 rebuilds of 26 to 40 ms (median 27), worst frame gap 33 ms. 20k words, 58 rebuilds of 168 to 199 ms (median 181), the output ran at about 11 frames a second, worst frame gap 233 ms, 58 frames over 100 ms. 10 follow-state reports a second reached control. **After:** typed mode builds nothing. 5k and 20k words, 0 rebuilds and 0 follow-state reports. The worst frame gap was 17 ms (5k) and 67 ms (20k, 0 over 100 ms); what is left is the existing re-render of the whole script on each keystroke. **Armed** (a voice-follow run): one rebuild per typing burst, 250 ms after the text settles. That was 1 rebuild in each run (29 ms on 5k, 127 ms on 20k), and none after Stop. One rebuild called directly on a settled page costs 26 to 39 ms on 5k words and 104 to 141 ms on 20k words, before and after (it is the same work). |
| V7 | "Prompter screen not responding" (final review M6) | 2026-11-15 | Windows 11, i7-11800H | PASS. The output window was closed during a run. The status turned to "מסך הטלפרומפטר לא מגיב" ("Prompter screen not responding", warning colour) 1.0 to 1.25 s later and stayed. At Start, before the output's first report, it showed in at most one 50 ms sample (149 ms after the click), and "following" from 201 ms. |
| V5 | Captions mode regression, Hebrew offline, 30 s (Step 4) | 2026-11-15 | Windows 11, i7-11800H | PASS: Start in captions mode wrote to the session log: 6 entries in 32 s (the "(AI: Hebrew · ivrit.ai Light)" header and 5 Hebrew lines from the show recording, first text at 12 s), the status read "Listening, offline engine", and Stop ended the run. |

**Screenshots** (not committed): `scratchpad/task6/shots/`: `show-control-following.png` (highlight, "עוקב אחרי הדובר", pitch bar), `show-output-following.png`, `manual-control-paused.png`, `manual-output-paused.png`, `manual-control-off.png`, `captions-control.png`. After the final review, `scratchpad/finalfix/voice-follow/shots/`: `v4-pitch-control-no-output.png` ("מסך הטלפרומפטר לא מגיב"), `v4-pitch-control-paused.png`, `v4-marker-final-control-off.png`, `v4-marker-final-output-end.png`.

V5 was repeated after the final-review fixes, with the same result: 6 session-log entries in 32 s, first text at 12 s, and "Listening, offline engine". The output stayed unarmed (no word layout) and voice follow never started.

## Checks for the owner

None of these can be done without a person, hardware or a real key. Do them on the rebuilt installer, before shipping. Record each result in the owner table above.

If any check fails, write down the time, what was on screen, and the status line or badge text, and send it to the developer. Nothing more is needed.

**Order.** A fresh install has no offline model, and it can't download one until the model list is on onque.io. So do O9 (publish the list) first. Then, in the build under test, open the AI tab, Manage offline languages, and download Hebrew (and NVIDIA, for O4) before O2, O3, O4, O6 and O7. On Linux (O7), download Hebrew in the AppImage itself.

1. **O1. Soniox stays up through silence.** Enter a real Soniox key and choose the online engine. Speak a sentence, stay silent for at least 6 seconds, then speak again. This verifies that ping/pong keeps the connection alive during silence.
   Pass: captions stay on Soniox the whole time and no "Online engine lost" message appears.
   If it fails: note the time and the status/badge text, and send it to the developer.
2. **O2. Network loss (step 4).** Real Soniox key, online engine, speaking continuously. Pull the network (unplug the cable or turn off Wi-Fi).
   Pass: within about 6 seconds the status shows "Online engine lost, switched to offline" and captions keep flowing from the offline engine (the downloaded Hebrew model). It does not switch back by itself.
   If it fails: note how many seconds it took, what was on screen, and the status/badge text, and send it to the developer.
3. **O3. Input device unplugged (step 5).** Start AI captions with a USB microphone or audio interface, speak, then unplug it.
   Pass: the status shows "Audio input disconnected", the text already in the editor stays, and the rest of LiveText (typing, hide, log, Stop) still works. Plug it back in and Start works again.
   If it fails: note the time, what was on screen, and the status/badge text, and send it to the developer.
4. **O4. Slowest laptop (step 6).** On the oldest laptop available, from the repository run `node scripts/eval-recording.js test-assets/show-16k.wav test-assets/show-reference.txt --threads 2`. Then, in the app, open AI tab, Manage offline languages, and run "Check speed" on each downloaded model: note the speed label shown ("fits", "tight" or "too slow"). Finally, run a 10-minute captions session with the NVIDIA model on this laptop.
   Pass: `rtf <= 0.2` (at least 5x real time), the speed label matches how the laptop behaves in the 10-minute NVIDIA run, and that run keeps up without falling behind. For comparison, this development machine gives rtf 0.024 with default threads and 0.03 with one thread.
   If it fails: also try `--threads 1`, and send both numbers and the laptop model to the developer.
5. **O5. Upgrade in place.** On a machine with LiveText 1.0.1 installed, install 1.1.0 over it by running the rebuilt `release/livetext-setup-win.exe`. The appId was reconstructed after the source was lost, so this matters.
   Pass: the installer upgrades the existing install (one entry in Apps and features, same install folder, settings and projects intact), and LiveText starts and shows version 1.1.0.
   If it fails (for example two entries appear): do nothing further, note what the installer showed and both entries' names and versions, and send it to the developer.
6. **O6. Real microphone or venue feed, 10 minutes.** Use the packaged build with a real microphone or the venue mixer feed. Put a name the model mishears in the corrections box and say it several times.
   Pass: captions track the speaker without freezing for 10 minutes, and the corrected name shows in the output and in the session log.
   If it fails: note the time it went wrong, what was on screen, and the status/badge text, and send it to the developer.
7. **O7. Linux AppImage (step 7).** On a Linux machine run `npm run dist:linux`, start the AppImage, and run AI captions with a live microphone for 10 minutes.
   Pass: the AppImage starts, the offline engine listens and captions flow for 10 minutes with no crash.
   If it fails: note the time, what was on screen, and the status/badge text, and send it to the developer.
8. **O8. Landing page card (step 8).** The landing page lives in a different repository and branch, so it was not touched. In `client/public-pages/home/index.html` (around lines 476-522), change the LiveText card size from "~75 MB" to about 100 MB (the built installer no longer carries a model), after you approve the wording.
   Pass: the card shows the new size and matches the rebuilt installer's size (check `release/livetext-setup-win.exe`).
   If it fails: if the size or wording can't be updated, note what blocked it and tell the developer.
9. **O9. Publish the list and licences.** Copy `model-list/livetext-models.json` and `model-list/licences/<name>.txt` (as `livetext-licence-<name>.txt`) into `server/public/downloads/`, deploy, and confirm a fresh install lists the models.
   Pass: on a machine with no LiveText data, the AI tab's Manage offline languages panel lists the models, and each licence opens from its row.
   If it fails: note what the panel showed and send it to the developer.
10. **O10. Network drop.** Start a model download, then pull the network (unplug the cable or turn off Wi-Fi) part way through.
   Pass: the download resumes when the network returns, or stops cleanly with an error message. Nothing half-downloaded shows as installed.
   If it fails: note the time, what was on screen, and the message shown, and send it to the developer.
11. **O11. Native-speaker checks.** Run one real show or rehearsal per newly offered language that has a native speaker available to judge it. Optional: without it, the "read speech" label stays on that language.
   Pass: the native speaker finds the captions usable.
   If it fails: note the language and what was wrong, and send it to the developer.
12. **O12. Voice follow rehearsal.** In the app, switch to prompter mode, paste a script of a few minutes, open the output, and in the AI tab pick the language and engine and press Start. A presenter reads the script out loud from a real microphone, including one ad-lib (a few sentences that are not in the script) and one skipped paragraph. After a marker jump or a pitch-slider move, the presenter carries on reading from the new place.
   Pass: the script glides so the word being read stays near the reading line (one third from the top), it holds still during the ad-lib, it finds the place again within about 5 seconds of the presenter returning to the script, it jumps over the skipped paragraph, it doesn't jump back, the output looks smooth, and after a marker jump or the slider it follows from the new place and doesn't drag back to the old one.
   Then one jump the presenter does *not* follow: jump to a marker while the presenter keeps reading the old place. Expected, by design: the script stays at the marker for the words already being said, then voice follow returns to the presenter after about 4 clear words, because it follows the voice. If that isn't wanted on air, the operator switches Follow off ("מעקב קולי") before jumping.
   If it fails: note the time, what was on screen, the status text next to "מעקב קולי" and the language, and send it to the developer.
13. **O13. Voice follow on a MIDI note.** In the MIDI tab, learn a MIDI note for "Voice follow on/off" (`toggleFollow`). During the rehearsal in O12, press it.
   Pass: it turns voice follow off (the script stops moving, the status reads "כבוי") and back on (it follows again from where the script is).
   If it fails: note what the status read and the device, and send it to the developer.
