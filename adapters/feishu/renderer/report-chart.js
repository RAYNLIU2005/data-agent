import { spawn } from 'node:child_process';
import { rendererPython } from '../../../packages/presentation/python.js';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
const script = fileURLToPath(new URL('./report-plot.py', import.meta.url));
const text = (v, max) => typeof v === 'string' && [...v].length <= max && !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(v);
export function chartSpec(source, labelLimit = 36) {
  if (source.length > 8000) throw Error('spec');
  const s = JSON.parse(source);
  if (!s || !['labels,title,type,unit,values', 'labels,source,title,type,unit,values'].includes(Object.keys(s).sort().join()) || !['line', 'bar', 'pie'].includes(s.type) || !text(s.title, 60) || !s.title.trim() || !text(s.unit, 16) || !Array.isArray(s.labels) || !Array.isArray(s.values) || !s.labels.length || s.labels.length > (s.type === 'line' ? 36 : s.type === 'pie' ? 10 : 16) || s.labels.length !== s.values.length || !s.labels.every(x => text(x, labelLimit) && x.trim()) || !s.values.every(x => Number.isFinite(x) && Math.abs(x) <= 1e15)) throw Error('spec');
  if (s.source !== undefined && (!s.source || typeof s.source !== 'object' || Array.isArray(s.source) || Object.keys(s.source).sort().join() !== 'label_column,request_id,value_column' || !text(s.source.label_column, 128) || !text(s.source.value_column, 128) || typeof s.source.request_id !== 'string' || !/^[a-f0-9]{32}$/.test(s.source.request_id))) throw Error('spec');
  return s;
}
let active = 0;
export async function plot(s) {
  if (active >= 2) throw Error('busy');
  active++;
  try {
    return await new Promise((resolve, reject) => {
      const proc = spawn(rendererPython(), ['-I', script], {
        cwd: '/',
        env: {
          HOME: homedir(),
          PATH: '/usr/bin:/bin',
          LANG: 'en_US.UTF-8',
          MPLBACKEND: 'Agg'
        },
        stdio: ['pipe', 'pipe', 'ignore']
      });
      const parts = [];
      let length = 0;
      const timer = setTimeout(() => proc.kill('SIGKILL'), 12000);
      proc.on('error', e => {
        clearTimeout(timer);
        reject(e);
      });
      proc.stdout.on('data', b => {
        length += b.length;
        if (length > 2_000_000) proc.kill('SIGKILL');else parts.push(b);
      });
      proc.stdin.on('error', () => {});
      proc.on('close', code => {
        clearTimeout(timer);
        const b = Buffer.concat(parts);
        if (code !== 0 || length > 2_000_000 || b.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') reject(Error('plot'));else resolve(b);
      });
      proc.stdin.end(JSON.stringify(s));
    });
  } finally {
    active--;
  }
}
// Upload before dispatch. Content-addressed cache entries only, scoped to this application;
// no base64 in chat records, and a cache miss cannot turn into a remote URL or local file read.
export async function stagedImage(bot, target, png, deliveryScope = '') {
  const {
    resourceCacheKey
  } = await import('@deepseek-ai/cordis-plugin-im-core');
  const src = 'dsh-chart:' + createHash('sha256').update(deliveryScope).update(png).digest('hex');
  const k = resourceCacheKey(bot.id, bot.resourceScope(target, 'image'), 'image', src);
  if (!bot.resourceCache.get(k)) {
    const key = await bot.api.uploadImage(png, 'analysis.png', 'image/png', AbortSignal.timeout(9000));
    if (typeof key !== 'string' || !/^img_[\w-]+$/.test(key)) throw Error('upload');
    bot.resourceCache.set(k, {
      key,
      expiresAt: Date.now() + 5 * 60_000
    });
  }
  return src;
}
