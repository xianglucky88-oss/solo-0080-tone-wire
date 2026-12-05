import { transmit } from '../modem/source.js';
import { receive } from '../modem/receiver.js';
import { offerPlayback } from './wave-player.js';
import { drawWave } from './overview.js';
import { download } from './download.js';
import { showResult } from './result.js';
import { showRecheck } from './recheck.js';
const el = id => document.getElementById(id);
let generated, latest, currentBuffer, observations = {};
function refreshRecheck() {
  if (!currentBuffer) return;
  showRecheck(el('recheck'), currentBuffer, observations);
  el('rc-observations').textContent = Object.keys(observations).length
    ? `已填回：${Object.entries(observations).sort((a, b) => Number(a[0]) - Number(b[0]))
      .map(([position, value]) => `#${position}=${value}`).join('，')}`
    : '尚未填回核对结果。';
}
function load(bytes) {
  latest = receive(bytes);
  currentBuffer = bytes;
  observations = {};
  offerPlayback(el('player'), bytes);
  drawWave(el('scope'), latest.samples, latest.diagnostics.start);
  showResult(el('result'), latest);
  refreshRecheck();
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
async function attempt(action) {
  el('error').textContent = '';
  try { await action(); }
  catch (error) { el('error').textContent = error.message; }
}
el('rc-add').onclick = () => attempt(() => {
  if (!currentBuffer) throw Error('请先导入或生成录音。');
  const position = Number(el('rc-position').value);
  if (!Number.isInteger(position) || position < 0) throw Error('符号序号必须是非负整数。');
  const value = Number(el('rc-value').value);
  observations[position] = value;
  el('rc-position').value = '';
  refreshRecheck();
});
el('rc-clear').onclick = () => {
  observations = {};
  el('rc-position').value = '';
  refreshRecheck();
};
make();
