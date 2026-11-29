import { build } from 'esbuild';
import { readFile, writeFile, readdir, mkdir, rm } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { extname } from 'node:path';
import { createHash } from 'node:crypto';
const root = new URL('../', import.meta.url),
  out = new URL('out/', root),
  dist = new URL('dist/', root);
const mime = {
  '.js': 'application/javascript',
  '.mjs': 'application/javascript',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json',
  '.css': 'text/css',
  '.pdf': 'application/pdf',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
};
const assets = {};
async function add(folder) {
  for (const e of await readdir(new URL(folder, out), { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const key = folder + e.name;
    if (e.isDirectory()) {
      await add(key + '/');
      continue;
    }
    const buf = await readFile(new URL(key, out)),
      gz = gzipSync(buf, { level: 9 }),
      comp = gz.length < buf.length * 0.95;
    assets['/' + key] = [
      mime[extname(key)] || 'application/octet-stream',
      buf.length,
      createHash('sha256').update(buf).digest('hex').slice(0, 24),
      comp,
      (comp ? gz : buf).toString('base64'),
    ];
  }
}
await add('');
const built = await build({
  bundle: true,
  platform: 'browser',
  format: 'iife',
  globalName: 'api',
  target: 'es2022',
  entryPoints: ['src/lib/catalog/ai-handler.ts'],
  write: false,
  minify: true,
});
const src =
  built.outputFiles[0].text +
  '\nconst assets=' +
  JSON.stringify(assets) +
  ';\n' +
  `
export default {async fetch(request,env){
 const path=new URL(request.url).pathname;
 if(path.startsWith('/api/'))return (await api.handleAI(request,env))||new Response(null,{status:404});
 if(!['GET','HEAD'].includes(request.method))return new Response(null,{status:405,headers:{Allow:'GET, HEAD'}});
 if(!path.endsWith('/')&&Array.isArray(assets[path+'/index.html'])){
   const redirect=new URL(request.url);redirect.pathname=path+'/';return Response.redirect(redirect,308);
 }
 const item=assets[path.endsWith('/')?path+'index.html':path];
 if(!Array.isArray(item))return new Response('Not found',{status:404});
 const [type,length,hash,gz,data]=item,etag='"'+hash+'"',headers={'Content-Type':type,'ETag':etag,'Cache-Control':'private, no-cache','X-Content-Type-Options':'nosniff'};
 if(request.headers.get('If-None-Match')===etag)return new Response(null,{status:304,headers});
 headers['Content-Length']=String(length);if(request.method==='HEAD')return new Response(null,{headers});
 const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0));
 return new Response(gz?new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')):bytes,{headers});
}};
`;
await mkdir(new URL('server/', dist), { recursive: true });
await writeFile(new URL('server/index.js', dist), src);
const manifest = new URL('.openai/hosting.json', root);
const target = new URL('.openai/hosting.json', dist);
const config = await readFile(manifest).catch((error) => {
  if (error.code !== 'ENOENT') throw error;
  return null;
});
if (config) {
  await mkdir(new URL('.openai/', dist), { recursive: true });
  await writeFile(target, config);
} else {
  await rm(target, { force: true });
}
console.log(
  Object.keys(assets).length +
    ' static assets; ' +
    (Buffer.byteLength(src) / 1048576).toFixed(2) +
    ' MiB worker.',
);
