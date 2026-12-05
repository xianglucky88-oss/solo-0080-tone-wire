import { transmit } from '../modem/source.js';
import { receive } from '../modem/receiver.js';
import { transmitDual } from '../modem/source-dual.js';
import { receiveDual } from '../modem/receiver-dual.js';
import { offerPlayback } from './wave-player.js';
import { drawWave, drawDualMarkers } from './overview.js';
import { download } from './download.js';
import { showResult, showDualResult } from './result.js';
const el = id => document.getElementById(id);
let generated, latest, mode = 'single';
function load(bytes) {
  latest = mode === 'dual' ? receiveDual(bytes) : receive(bytes);
  offerPlayback(el('player'), bytes);
  if (mode === 'dual') {
    drawWave(el('scope'), latest.samples, null);
    drawDualMarkers(el('scope'), latest);
    showDualResult(el('result'), latest);
  } else {
    drawWave(el('scope'), latest.samples, latest.diagnostics.start);
    showResult(el('result'), latest);
  }
  el('diag').disabled = false;
}
function makeSingle() {
  generated = transmit(el('message').value, { gain: Number(el('gain').value) });
  load(generated.wave);
  el('save').disabled = false;
  el('dual-save').disabled = true;
}
function makeDual() {
  generated = transmitDual([
    { text: el('dual-a-text').value, offset: Number(el('dual-a-offset').value) },
    { text: el('dual-b-text').value, offset: Number(el('dual-b-offset').value) }
  ]);
  load(generated.wave);
  el('dual-save').disabled = false;
  el('save').disabled = true;
}
el('mode').onchange = event => {
  mode = event.target.value;
  el('single-send').classList.toggle('hidden', mode !== 'single');
  el('dual-send').classList.toggle('hidden', mode !== 'dual');
  el('error').textContent = '';
  if (mode === 'dual') makeDual(); else makeSingle();
};
el('encode').onclick = () => attempt(makeSingle);
el('dual-encode').onclick = () => attempt(makeDual);
el('file').onchange = async event => {
  const file = event.target.files[0];
  if (file) await attempt(() => {
    if (file.size > 1024 * 1024) throw Error('音频文件不得超过 1 MiB');
    return file.arrayBuffer().then(load);
  });
  event.target.value = '';
};
el('diag').onclick = () => download(
  JSON.stringify(mode === 'dual'
    ? { mode: 'dual', ...latest.diagnostics, channels: latest.diagnostics.channels }
    : { status: latest.status, payload: latest.payload, ...latest.diagnostics }, null, 2),
  'application/json', 'tone-receipt.json');
el('save').onclick = () => download(generated.wave, 'audio/wav', 'tone-wire.wav');
el('dual-save').onclick = () => download(generated.wave, 'audio/wav', 'tone-wire-dual.wav');
async function attempt(action) {
  el('error').textContent = '';
  try { await action(); }
  catch (error) { el('error').textContent = error.message; }
}
makeSingle();
