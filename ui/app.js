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
  drawWave(el('scope'), latest.samples, latest.diagnostics.start);
  showResult(el('result'), latest);
  el('diag').disabled = false;
}
function make() {
  const options = {
    gain: Number(el('gain').value),
    format: el('format').value,
    lead: Number(el('lead').value),
    tail: Number(el('tail').value)
  };
  generated = transmit(el('message').value, options);
  load(generated.wave);
  el('save').disabled = false;
  if (generated.format === 'short' && generated.padding.shrunk) {
    el('error').textContent = `录音超过 14 秒预算：前置静音 ${generated.padding.lead} 样点原样保留，尾部静音已从请求的 ${generated.padding.requestedTail} 缩至 ${generated.padding.tail} 样点。`;
  }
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
async function attempt(action) {
  el('error').textContent = '';
  try { await action(); }
  catch (error) { el('error').textContent = error.message; }
}
make();
