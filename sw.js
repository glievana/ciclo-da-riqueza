const C='cr-v56';const ARQ=['./','index.html','demo.js','calculos.js','manifest.json','icon-180.png','icon-192.png','icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(ARQ.map(u=>new Request(u,{cache:'reload'})))));self.skipWaiting();});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==C).map(k=>caches.delete(k)))));self.clients.claim();});
// rede primeiro, sem cache HTTP (o app sempre abre na versão publicada); sem internet, usa a cópia guardada.
// Só guarda respostas boas, e a página guarda sem os parâmetros do endereço (que podem ter chaves de acesso).
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin)return;
const nav=e.request.mode==='navigate';
e.respondWith(fetch(e.request,{cache:'no-cache'}).then(r=>{if(r&&r.ok&&r.type==='basic'){const cp=r.clone();caches.open(C).then(c=>c.put(nav?'./':e.request,cp));}return r;})
.catch(()=>caches.match(nav?'./':e.request,{ignoreSearch:nav}).then(r=>r||caches.match('index.html'))));});
