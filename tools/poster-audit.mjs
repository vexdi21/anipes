import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const catalog = JSON.parse(readFileSync('server/data/catalog.json', 'utf8'));
const list = Array.isArray(catalog) ? catalog : catalog.titles;
const ph = createHash('md5').update(readFileSync('public/media/posters/58780.jpg')).digest('hex');
const bad = [];
for (const t of list) {
  const rel = (t.poster || '').replace(/^\//, '');
  const file = join('public', rel);
  if (!rel || !existsSync(file)) { bad.push([t.shikimoriId, t.ru, 'missing ' + rel]); continue; }
  const buf = readFileSync(file);
  if (buf.length === 6917 && createHash('md5').update(buf).digest('hex') === ph) bad.push([t.shikimoriId, t.ru, 'placeholder ' + rel]);
  else if (buf.length < 2000) bad.push([t.shikimoriId, t.ru, 'small ' + buf.length + ' ' + rel]);
}
console.log('bad', bad.length);
console.log(bad.slice(0, 100).map((x) => x.join(' | ')).join('\n'));
