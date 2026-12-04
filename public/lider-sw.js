/*
 * Service worker da Área do Líder (offline — opção B). Porte do public/lider-sw.js
 * do app antigo (Next) pro QS (Vite).
 *
 * Registrado com scope "/lider" — só controla as páginas da Área do Líder; o resto
 * do QS nunca passa por aqui.
 *
 * PROPÓSITO ÚNICO: fazer /lider ABRIR sem internet. Dados e documentos ficam no
 * IndexedDB (tratados pelo app); aqui só a "casca": HTML de /lider (network-first,
 * cai no cache offline) e os assets do Vite (/assets, hash imutável, cache-first)
 * + ícones/marca do portal (/portal/icons, /portal/brand).
 *
 * É TRANSPARENTE pro resto (só chama respondWith nesses casos). A PÁGINA também
 * popula estes caches na 1ª abertura online (pré-cache), porque no iOS o SW ainda
 * não controla a página no primeiro load e os chunks não entrariam sozinhos.
 */
const SHELL = "lider-shell-v2";
const STATIC = "lider-static-v2";
const VIVOS = [SHELL, STATIC];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(SHELL);
        await cache.add("/lider"); // garante o HTML da casca já no cache
      } catch {
        /* offline durante o install — a página pré-cacheia depois */
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const chaves = await caches.keys();
      await Promise.all(
        chaves.filter((k) => k.startsWith("lider-") && !VIVOS.includes(k)).map((k) => caches.delete(k)),
      );
      await self.clients.claim();
    })(),
  );
});

// A página pode mandar a lista de assets que carregou pra garantir o cache (iOS).
self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || data.type !== "precache" || !Array.isArray(data.urls)) return;
  event.waitUntil(
    (async () => {
      const cache = await caches.open(STATIC);
      await Promise.all(
        data.urls.map((u) => fetch(u).then((r) => (r && r.ok ? cache.put(u, r.clone()) : null)).catch(() => {})),
      );
    })(),
  );
});

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res && res.ok) cache.put(request, res.clone());
  return res;
}

async function navFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(request);
    if (res && res.ok) cache.put(request, res.clone());
    return res;
  } catch (e) {
    const hit = (await cache.match(request)) || (await cache.match("/lider"));
    if (hit) return hit;
    throw e;
  }
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;

  // Assets estáticos (nomes com hash = imutáveis) + ícones/marca do portal: cache-first.
  if (
    url.pathname.startsWith("/assets/") ||
    url.pathname.startsWith("/portal/icons/") ||
    url.pathname.startsWith("/portal/brand/")
  ) {
    event.respondWith(cacheFirst(req, STATIC));
    return;
  }

  // Navegação para a /lider (start_url do atalho): network-first, cai no cache.
  if (req.mode === "navigate" && (url.pathname === "/lider" || url.pathname.startsWith("/lider/"))) {
    event.respondWith(navFirst(req, SHELL));
    return;
  }
  // Qualquer outra coisa: passthrough (não intercepta).
});
