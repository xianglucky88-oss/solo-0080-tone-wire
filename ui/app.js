import { transmit } from '../modem/source.js';
import { receive } from '../modem/receiver.js';
import { offerPlayback } from './wave-player.js';
import { drawWave } from './overview.js';
import { download } from './download.js';
import { showResult } from './result.js';
const el = id => document.getElementById(id);
let generated, latest;
function load(bytes) {
  latest = receive(bytes);
  offerPlayback(el('player'), bytes);
  drawWave(el('scope'), latest.tracks, latest.diagnostics);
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
    if (file.size > 2 * 1024 * 1024) throw Error('音频文件不得超过 2 MiB');
    return file.arrayBuffer().then(load);
  });
  event.target.value = '';
};
el('diag').onclick = () => download(JSON.stringify({
  status: latest.status,
  channels: latest.channels,
  payload: latest.payload,
  interpretations: latest.interpretations ?? [],
  diagnostics: latest.diagnostics
}, null, 2), 'application/json', 'tone-receipt.json');
el('save').onclick = () => download(generated.wave, 'audio/wav', 'tone-wire.wav');
async function attempt(action) {
  el('error').textContent = '';
  try { await action(); }
  catch (error) { el('error').textContent = error.message; }
}
make();
