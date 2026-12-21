const CACHE='echo-commercial-shell-v2';
const SHELL='/comercial';
const ASSETS=[SHELL,'/comercial/manifest.webmanifest','/comercial/icon-192.png','/comercial/icon-512.png'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('echo-commercial-shell-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
  const u=new URL(event.request.url);
  if(event.request.method!=='GET'||u.origin!==self.location.origin)return;
  const isShell=event.request.mode==='navigate'&&[SHELL,SHELL+'/',SHELL+'/index.html'].includes(u.pathname);
  if(isShell){event.respondWith(fetch(event.request).then(async response=>{if(response.ok&&response.headers.get('content-type')?.includes('text/html')){const cache=await caches.open(CACHE);await cache.put(SHELL,response.clone())}return response}).catch(async()=>await caches.match(SHELL)||new Response('Vuelve a conectarte para abrir ECHO Comercial.',{status:503})));return}
  if(ASSETS.includes(u.pathname)){event.respondWith(caches.match(u.pathname).then(response=>response||fetch(event.request)))}
});
