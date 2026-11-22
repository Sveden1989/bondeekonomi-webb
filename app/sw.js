// Bondeekonomi – service worker för "Lägg på hemskärmen".
// Sparar BARA sidans egna filer (HTML, CSS, JS, ikoner), så att appen öppnas även
// utan täckning. Kvitton, bilder och svar från Google Drive eller RevenueCat sparas
// aldrig här – de går alltid direkt till nätet. Nätet först: med täckning används
// alltid den senaste versionen av sidan.
"use strict";

var CACHE = "bondeekonomi-skal-1";
var SKAL = [
  "./", "index.html", "app.css", "logik.js", "drive.js", "demo.js", "export.js", "betalning.js", "app.js",
  "konfig.js", "manifest.webmanifest", "ikon-192.png", "ikon-512.png", "../ikon.png",
];

self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    // En fil som saknas (t.ex. konfig.js lokalt) stoppar inte installationen.
    return Promise.all(SKAL.map(function (fil) { return c.add(fil).catch(function () {}); }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (namn) {
    return Promise.all(namn.filter(function (n) { return n !== CACHE; }).map(function (n) { return caches.delete(n); }));
  }).then(function () { return self.clients.claim(); }));
});

function ärSkal(url) {
  if (url.origin !== self.location.origin) return false;
  if (url.search) return false; // t.ex. ?demo – samma fil, men spara inte varianter
  return url.pathname.indexOf("/app/") === 0 || url.pathname === "/ikon.png";
}

self.addEventListener("fetch", function (e) {
  var url = new URL(e.request.url);
  if (e.request.method !== "GET" || !ärSkal(url)) return; // allt annat: rakt till nätet
  e.respondWith(fetch(e.request).then(function (svar) {
    if (svar.ok && svar.type === "basic") {
      var kopia = svar.clone();
      caches.open(CACHE).then(function (c) { c.put(e.request, kopia); });
    }
    return svar;
  }).catch(function () {
    return caches.match(e.request, { ignoreSearch: true }).then(function (sparad) {
      return sparad || caches.match("index.html");
    });
  }));
});
