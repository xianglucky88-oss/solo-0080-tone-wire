# 核对录音目录

本目录由 `npm run verify`（`tools/verify-recordings.js`）生成并核对：

- `roundtrip-same-tones.wav` — 速度缓慢往返（符号长度 76→84→76，相邻差 ≤1），中部含多枚连续同频符号；
- `truncated-crc-last.wav` — 在校验末位（最后一枚 CRC 符号起点）截断；
- `standard-old.wav` — 标准速度（80 样点/符号）的旧录音，由 `modem/source.js` 的旧调制链路生成；
- `verify-report.json` — 最近一次核对的结构化报告。

这些文件是按题目约束合成的核对带。若拿到真实的三份录音，用以下命令核对（参数顺序与上表对应）：

```sh
node tools/verify-recordings.js --roundtrip 往返.wav --tail-cut 截断.wav --legacy 旧录音.wav
```

任意录音也可以直接用 `node tools/decode-file.js <file.wav>` 查看含实际样点区间的完整诊断。
