import { observe } from './observe.js';

// 每个声道一个以窗起点为键的观察缓存，跨候选时差与起点复用；
// 同时保留底层音轨引用，供符号边界连续性等对齐度量使用。
export function observationCache(samples) {
  const cache = new Map();
  const lookup = start => {
    if (!cache.has(start)) cache.set(start, observe(samples, start));
    return cache.get(start);
  };
  lookup.samples = samples;
  return lookup;
}
