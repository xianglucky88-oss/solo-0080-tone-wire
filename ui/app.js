import { transmit } from '../modem/source.js';
import { receive } from '../modem/receiver.js';
import { writeWave } from '../modem/wave-write.js';
import { writeReelWave } from '../modem/wave-reel-write.js';
import { loadReelTranscript } from '../modem/reel.js';
import { offerPlayback } from './wave-player.js';
import { drawWave, drawReelScope, clearReelScope } from './overview.js';
import { download } from './download.js';
import { showResult } from './result.js';
import { renderReelReport, renderReelPlaceholder } from './reel-panel.js';
const el = id => document.getElementById(id);
let generated, latest;
let reelState = null;
function load(bytes) {
  latest = receive(bytes);
  offerPlayback(el('player'), bytes);
  drawWave(el('scope'), latest.samples, latest.diagnostics.start);
  showResult(el('result'), latest);
  el('diag').disabled = false;
}
function make() {
  generated = transmit(el('message').value, { gain: Number(el('gain').value) });
  load(generated.wave);
  el('save').disabled = false;
}
el('encode').onclick = () => attempt(make);
el('file').onchange = async event => {
  const file = event.target.files[0];
  if (file) await attempt(() => {
    if (file.size > 1024 * 1024) throw Error('音频文件不得超过 1 MiB');
    return file.arrayBuffer().then(load);
  });
  event.target.value = '';
};
el('diag').onclick = () => download(JSON.stringify({ status: latest.status, payload: latest.payload, ...latest.diagnostics }, null, 2), 'application/json', 'tone-receipt.json');
el('save').onclick = () => download(generated.wave, 'audio/wav', 'tone-wire.wav');

el('reel-file').onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;
  el('reel-error').textContent = '';
  for (const id of ['reel-json', 'reel-wav', 'reel-blocks-wav']) el(id).disabled = true;
  try {
    if (file.size > 1024 * 1024) throw Error('音频文件不得超过 1 MiB');
    const buffer = await file.arrayBuffer();
    const { reel, report } = loadReelTranscript(buffer);
    reelState = { reel, report };
    renderReelReport(el('reel-result'), report);
    drawReelScope(el('reel-scope'), reel.samples, report);
    for (const id of ['reel-json', 'reel-wav', 'reel-blocks-wav']) el(id).disabled = false;
  } catch (error) {
    reelState = null;
    renderReelPlaceholder(el('reel-result'));
    clearReelScope(el('reel-scope'));
    el('reel-error').textContent = error.message;
  }
  event.target.value = '';
};
el('reel-json').onclick = () => {
  if (!reelState) return;
  download(JSON.stringify(reelState.report, null, 2), 'application/json', 'tone-reel-transcript.json');
};
el('reel-wav').onclick = () => {
  if (!reelState) return;
  download(writeWave(reelState.reel.samples), 'audio/wav', 'tone-reel-continuous-absolute.wav');
};
el('reel-blocks-wav').onclick = () => {
  if (!reelState) return;
  download(writeReelWave(reelState.reel.blocks.map(block => block.samples)), 'audio/wav', 'tone-reel-blocks.wav');
};

async function attempt(action) {
  el('error').textContent = '';
  try { await action(); }
  catch (error) { el('error').textContent = error.message; }
}
make();
