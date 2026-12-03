import { cp, mkdir, readdir, readFile } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = join(root, 'dist');
const folders = ["modem", "ui"];
const files = new Set();
async function list(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const name = join(dir, entry.name);
    if (entry.isDirectory()) await list(name);
    else if (entry.isFile()) files.add(name);
    else throw Error(`无法打包 ${name}`);
  }
}
for (const folder of folders) await list(join(root, folder));
for (const file of files) {
  if (!file.endsWith('.js')) continue;
  const source = await readFile(file, 'utf8');
  for (const [, ref] of source.matchAll(/(?:\bfrom\s+|\bimport\s+)["'](\.[^"']+)["']/g)) {
    if (!files.has(resolve(dirname(file), ref))) throw Error(`找不到依赖 ${ref} (${file})`);
  }
}
await mkdir(output, { recursive: true });
for (const folder of folders) await cp(join(root, folder), join(output, folder), { recursive: true });
console.log(`构建完成，写入 ${files.size} 个资源`);
