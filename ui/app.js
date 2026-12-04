import { transmit } from '../modem/source.js';
import { receive } from '../modem/receiver.js';
import { offerPlayback } from './wave-player.js';
import { drawWave } from './overview.js';
import { download } from './download.js';
import { showResult } from './result.js';
const el = id => document.getElementById(id);
let generated, latest;

function syncFormatControls() {
  const isPilot = el('format').value === 'pilot';
  el('offset').disabled = !isPilot;
  el('format-hint').hidden = !isPilot;
}

function load(bytes) {
  latest = receive(bytes);
  offerPlayback(el('player'), bytes);
  drawWave(el('scope'), latest.samples, latest.diagnostics.start, latest.diagnostics.pilot?.pilotStart ?? null);
  showResult(el('result'), latest);
  el('diag').disabled = false;
}

function readSendOptions() {
  const format = el('format').value === 'pilot' ? 'pilot' : 'legacy';
  const offset = Number(el('offset').value);
  if (format === 'pilot' && (!Number.isInteger(offset) || offset < -80 || offset > 80)) {
    throw Error('整数偏移必须是 -80 到 80 之间的整数赫兹（包含 0）');
  }
  return { format, offset, gain: Number(el('gain').value) };
}

function make() {
  const options = readSendOptions();
  generated = transmit(el('message').value, options);
  load(generated.wave);
  el('save').disabled = false;
  el('save').textContent = options.format === 'pilot' ? '下载导频格式 WAV' : '下载测试音';
}
el('format').onchange = syncFormatControls;
el('encode').onclick = () => attempt(make);
el('file').onchange = async event => {
  const file = event.target.files[0];
  if (file) await attempt(() => {
    if (file.size > 1024 * 1024) throw Error('音频文件不得超过 1 MiB');
    return file.arrayBuffer().then(load);
  });
  event.target.value = '';
};
el('diag').onclick = () => download(JSON.stringify({
  format: latest.format, status: latest.status, payload: latest.payload, ...latest.diagnostics
}, null, 2), 'application/json', 'tone-receipt.json');
el('save').onclick = () => download(generated.wave, 'audio/wav',
  generated.format === 'pilot' ? 'tone-wire-pilot.wav' : 'tone-wire.wav');
async function attempt(action) {
  el('error').textContent = '';
  try { await action(); }
  catch (error) { el('error').textContent = error.message; }
}
syncFormatControls();
make();
