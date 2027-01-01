const CACHE="my-farma-shell-v9";
const ASSETS=["./","./index.html","./styles.css","./app.js","./manifest.webmanifest"];
self.addEventListener("install",e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS))));
self.addEventListener("activate",e=>e.waitUntil((async()=>{
 const keys=await caches.keys();
 await Promise.all(keys.filter(k=>k.startsWith("my-farma-shell-")&&k!==CACHE).map(k=>caches.delete(k)));
 await self.clients.claim();
})()));
self.addEventListener("fetch",e=>{
 if(e.request.method!=="GET")return;
 const url=new URL(e.request.url);
 if(url.origin!==self.location.origin)return;
 e.respondWith(caches.match(e.request).then(c=>c||fetch(e.request).then(r=>{
  if(r.ok){const copy=r.clone();caches.open(CACHE).then(cache=>cache.put(e.request,copy))}
  return r;
 }).catch(()=>caches.match("./index.html"))));
});
self.addEventListener("push",e=>{
 let data={title:"My Farma",body:"Hai un promemoria.",url:"https://giopolone.github.io/my-farma/"};
 try{if(e.data)data={...data,...e.data.json()}}catch{if(e.data)data.body=e.data.text()}
 e.waitUntil(self.registration.showNotification(data.title,{
  body:data.body,
  icon:"./",
  badge:"./",
  data:{url:data.url||"https://giopolone.github.io/my-farma/"},
  tag:data.tag||"my-farma-push",
  renotify:false
 }));
});
self.addEventListener("notificationclick",e=>{
 e.notification.close();
 const target=e.notification.data?.url||"https://giopolone.github.io/my-farma/";
 e.waitUntil((async()=>{
  const windows=await clients.matchAll({type:"window",includeUncontrolled:true});
  for(const client of windows){
   if("focus"in client){await client.focus();if("navigate"in client)await client.navigate(target);return}
  }
  if(clients.openWindow)await clients.openWindow(target);
 })());
});
