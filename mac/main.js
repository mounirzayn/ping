// Ping : appli Mac avec navigateur intégré. Surveille les recherches et notifie les nouvelles annonces.
const { app, BrowserWindow, ipcMain, Notification, shell, Tray, Menu, nativeImage, powerSaveBlocker, powerMonitor, session } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const SITE = 'https://mounirzayn.github.io/ping/';
const { spawn, execFile } = require('child_process');
const os = require('os');
const { refFor, diagnose, carCote } = require('./refs.js');
let BUILD = {}; try { BUILD = require('./build-info.json'); } catch {}
const NTFY = process.env.PING_NTFY || 'https://ntfy.sh/';
const PART = 'persist:ping';
// Marketplace : Facebook n'affiche plus les résultats de recherche aux comptes connectés dans Ping (page vide).
// La surveillance Marketplace passe donc par une session à part, non connectée, où la recherche fonctionne.
const FB_PART = 'persist:ping-fb'; // session partagée : connexions conservées entre navigateur intégré et surveillance
const MIN_INTERVAL = 30, MAX_SEEN = 600, MAX_HITS = 300, MAX_NOTIF_PER_CYCLE = 6;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// User-agent standard du navigateur (sans les mentions Electron/Ping)
app.userAgentFallback = app.userAgentFallback.replace(/\s?Electron\/\S+/i, '').replace(/\s?ping\/\S+/i, '');

if (!app.requestSingleInstanceLock()) app.quit();
const IS_MAC = process.platform === 'darwin';
if (process.platform === 'win32') app.setAppUserModelId('fr.nksupport.ping'); // requis pour les notifications Windows

let state, dataFile, mainWin = null, tray = null, quitting = false;
const timers = new Map();
const workers = new Map();

// ---------- Données ----------
function load() {
  dataFile = path.join(app.getPath('userData'), 'ping-data.json');
  try { state = JSON.parse(fs.readFileSync(dataFile, 'utf8')); } catch { state = {}; }
  state = { watches: [], hits: [], unread: 0, ntfyTopic: '', desktopNotif: true, ...state };
  if (state.update && state.update.status === 'installing') delete state.update;
  if (!state.v2) { // nouvelle lecture des annonces : on repart d'une base propre
    state.hits = []; state.unread = 0;
    state.watches.forEach((w) => { w.seen = []; w.primed = false; w.count = 0; });
    state.v2 = true;
  }
  if (!state.v3) { // filtre « uniquement l'objet » activé par défaut sur les catégories où les accessoires polluent
    state.watches.forEach((w) => { if (w.strict === undefined) w.strict = ['consoles', 'telephones', 'informatique'].includes(w.cat); });
    state.v3 = true;
  }
  if (!state.v4) { // nettoie le flux avec le nouveau filtre (jeux vendus seuls)
    state.hits = state.hits.filter((h) => { const w = state.watches.find((x) => x.id === h.watchId); return !w || (matches(w, h) && !belowCote(w, h, h.cote ? { med: h.cote } : null)); });
    state.unread = Math.min(state.unread, state.hits.length);
    state.v4 = true;
  }
  if (!state.v5) { // filtre « uniquement l'objet » sur toutes les recherches de consoles / téléphones / ordis, puis nettoyage
    state.watches.forEach((w) => { if (['consoles', 'telephones', 'informatique'].includes(w.cat)) w.strict = true; });
    state.hits = state.hits.filter((h) => { const w = state.watches.find((x) => x.id === h.watchId); return !w || (matches(w, h) && !belowCote(w, h, h.cote ? { med: h.cote } : null)); });
    state.unread = Math.min(state.unread, state.hits.length);
    state.v5 = true;
  }
  if (!state.v6) { state.hits = state.hits.filter((h) => { const w = state.watches.find((x) => x.id === h.watchId); return !w || matches(w, h); }); state.unread = Math.min(state.unread, state.hits.length); state.v6 = true; }
  if (!state.v8) { // nouvelle cote annonce par annonce : on repart d'un relevé neuf
    state.watches.forEach((w) => { if (w.cote && !w.cote.items) w.cote = null; });
    state.hits.forEach((h) => { h.cote = null; });
    state.v8 = true;
  }
  if (!state.v7) { // Marketplace : recherches fixées sur Paris (et pas la position du compte Facebook)
    state.watches.forEach((w) => {
      if (w.site !== 'fb' || /\/marketplace\/[a-z-]+\/(search|vehicles|property)/.test(w.url)) return;
      w.url = w.url.replace('/marketplace/category/', '/marketplace/paris/').replace('/marketplace/search', '/marketplace/paris/search');
      w.seen = []; w.primed = false;
    });
    state.v7 = true;
  }
  if (!state.v9) { // Marketplace : nouvelle session non connectée + voitures cherchées par mot-clé (la page Véhicules ignore la recherche)
    state.watches.forEach((w) => {
      if (w.site !== 'fb') return;
      w.url = w.url.replace(/\/marketplace\/([a-z0-9-]+)\/vehicles\/?\?(?=.*query=)/, '/marketplace/$1/search/?');
      w.seen = []; w.primed = false; w.status = ''; w.statusMsg = '';
    });
    state.v9 = true;
  }
  if (!state.v10) { // Pépites voitures : budget max 1 500 € (au lieu d'un minimum de 1 500 €)
    state.watches.forEach((w) => {
      if (!w.minDeal || w.cat !== 'voitures') return;
      w.min = ''; w.max = '1500'; w.url = rewriteUrl(w.url, '', '', '1500');
      w.seen = []; w.primed = false;
    });
    state.v10 = true;
  }
  if (!state.v11) { // retirées à sa demande : toutes les recherches voitures et Xbox Series ; Pépites plus rapides (moins de sites à surveiller)
    const gone = (w) => w.cat === 'voitures' || /xbox\s*s[eé]ries?/i.test((w.name || '') + ' ' + (w.include || ''));
    const ids = new Set(state.watches.filter(gone).map((w) => w.id));
    state.watches = state.watches.filter((w) => !ids.has(w.id));
    state.hits = state.hits.filter((h) => !ids.has(h.watchId));
    state.unread = Math.min(state.unread, state.hits.length);
    state.watches.forEach((w) => { if (w.minDeal && w.interval === 180) w.interval = 120; });
    state.v11 = true;
  }
  if (!state.v12) { // nouvelles cotes de référence : on retire du pack ce qui n'a pas de cote fiable, et on vide les anciennes Pépites (cotes fausses)
    const drop = new Set(['💎 Lego', '💎 TAG Heuer', '💎 Omega', '💎 Rolex']);
    const ids = new Set(state.watches.filter((w) => w.minDeal && drop.has(w.name)).map((w) => w.id));
    state.watches = state.watches.filter((w) => !ids.has(w.id));
    state.hits = state.hits.filter((h) => h.fav || (!ids.has(h.watchId) && !h.pepite));
    state.unread = Math.min(state.unread, state.hits.length);
    state.v12 = true;
  }
  if (!state.v13) { // Joybuy ajouté aux Pépites où il y a des ventes flash sur du neuf
    const JOY = ['💎 PS5', '💎 Switch 2', '💎 Steam Deck', '💎 Cartes graphiques RTX', '💎 MacBook', '💎 iPhone', '💎 Dyson', '💎 iPad Pro', '💎 AirPods Max', '💎 Apple Watch', '💎 Drone DJI', '💎 Appareil photo hybride'];
    for (const name of JOY) {
      const g = state.watches.filter((w) => w.minDeal && w.name === name);
      if (!g.length || g.some((w) => w.site === 'Joybuy')) continue;
      const b = g[0]; const q = String(b.include || '').split(',')[0].trim();
      if (!q) continue;
      state.watches.push({ ...b, id: crypto.randomUUID(), site: 'Joybuy', url: 'https://www.joybuy.fr/s?k=' + encodeURIComponent(q), seen: [], primed: false, count: 0, status: 'pending', cote: null, px: {} });
    }
    state.v13 = true;
  }
  if (!state.v14) { // Marketplace : retour sur ta session connectée ; Joybuy vérifié moins souvent (sinon il demande une connexion)
    state.fbMode = 'login';
    state.watches.forEach((w) => {
      if (w.site === 'Marketplace' && w.status === 'blocked') { w.status = ''; w.blockedNotified = false; }
      if (w.site === 'Joybuy') { w.interval = Math.max(w.interval || 0, 900); if (w.status === 'blocked') { w.status = ''; w.blockedNotified = false; } }
    });
    state.v14 = true;
  }
  if (!state.v15) { // trop de recherches à la fois : Joybuy retiré (il bloque), familles secondaires vérifiées moins souvent
    state.watches = state.watches.filter((w) => !(w.minDeal && w.site === 'Joybuy'));
    const HOT = /ps5|iphone|rtx|cartes graphiques|macbook|galaxy s|switch|steam deck|pc gamer|ps portal/i;
    state.watches.forEach((w) => { if (w.minDeal) w.interval = HOT.test(w.name) ? 150 : 420; });
    state.v15 = true;
  }
  if (!state.v16) { // Switch : on efface les alertes, Switch 1 seulement à 50-70 € (console, pas les manettes), grosse marge pour les autres
    const isSw = (w) => /switch/i.test(w.name || '') || /switch/i.test(w.include || '');
    const swIds = new Set(state.watches.filter(isSw).map((w) => w.id));
    state.hits = state.hits.filter((h) => h.fav || !swIds.has(h.watchId));
    state.watches.forEach((w) => { if (w.minDeal && isSw(w)) w.bigMargin = true; });
    state.unread = Math.min(state.unread, state.hits.length);
    if (!state.watches.some((w) => w.priceTarget)) {
      const group = crypto.randomUUID(), q = encodeURIComponent('nintendo switch');
      const base = { group, name: 'Switch 1 à 70 € max', cat: 'consoles', min: '50', max: '70', include: 'switch', strict: true, interval: 60, active: true, priceTarget: 70,
        exclude: 'oled, lite, switch 2, joy-con, joycon, joy con, manette, manettes, pro controller, controller, joystick, dock seul, station seule, chargeur, coque, housse, étui, sacoche, boîte vide, boite vide, cartouche, jeu seul, carte sd, pour pièces, hs, cassée, écran cassé, bloquée' };
      for (const [site, url] of [
        ['Leboncoin', `https://www.leboncoin.fr/recherche?category=43&text=${q}&price=50-70&sort=time&order=desc`],
        ['Vinted', `https://www.vinted.fr/catalog?search_text=${q}&order=newest_first&price_from=50&price_to=70`],
        ['Marketplace', `https://www.facebook.com/marketplace/paris/search/?query=${q}&sortBy=creation_time_descend&minPrice=50&maxPrice=70`],
      ]) state.watches.push({ ...base, id: crypto.randomUUID(), site, url, seen: [], primed: false, count: 0, status: 'pending', createdAt: Date.now() });
    }
    state.v16 = true;
  }
  if (!state.v17) { // recherche « toutes catégories » sans mot-clé : elle renvoie tout Marketplace, on la met en pause
    state.watches.forEach((w) => { if (!w.minDeal && !String(w.include || '').trim() && (!w.cat || w.cat === 'tout')) w.active = false; });
    state.v17 = true;
  }
  if (!state.v18) { // Pack « À réparer » ajouté d'office
    const q = (t) => encodeURIComponent(t);
    const lbc = (t, c) => `https://www.leboncoin.fr/recherche?category=${c}&text=${q(t)}&price=20-max&sort=time&order=desc`;
    const vin = (t) => `https://www.vinted.fr/catalog?search_text=${q(t)}&order=newest_first&price_from=20`;
    const fb = (t) => `https://www.facebook.com/marketplace/paris/search/?query=${q(t)}&sortBy=creation_time_descend&minPrice=20`;
    const R = [['PS5 HS', 'ps5 hs, ps5, playstation 5', 'consoles', 43, 'lvf'], ['PS5 en panne', 'ps5 en panne, ps5, playstation 5', 'consoles', 43, 'lf'],
      ['Switch HS', 'switch hs, switch', 'consoles', 43, 'lvf'], ['Steam Deck HS', 'steam deck hs, steam deck', 'consoles', 43, 'lf'],
      ['PC gamer HS', 'pc gamer hs, pc gamer, pc gaming, ordinateur gamer', 'informatique', 15, 'lf'], ['MacBook HS', 'macbook hs, macbook', 'informatique', 15, 'lvf']];
    for (const [name, include, cat, lc, sites] of R) {
      if (state.watches.some((w) => w.name === '🔧 ' + name)) continue;
      const group = crypto.randomUUID(), t = include.split(',')[0].trim();
      const base = { group, name: '🔧 ' + name, cat, min: '20', max: '', include, strict: true, interval: 300, active: true, repair: true, minDeal: 0,
        exclude: 'icloud, bloqué, bloquée, banni, bannie, carte mère, boîte vide, manette, joy-con, coque, housse' };
      for (const [k, site, url] of [['l', 'Leboncoin', lbc(t, lc)], ['v', 'Vinted', vin(t)], ['f', 'Marketplace', fb(t)]])
        if (sites.includes(k)) state.watches.push({ ...base, id: crypto.randomUUID(), site, url, seen: [], primed: false, count: 0, status: 'pending' });
    }
    state.v18 = true;
  }
  if (!state.v19) { // Switch : seule la recherche « Switch 1 à 70 € max » reste active parmi tes recherches Switch
    state.watches.forEach((w) => { if (!w.minDeal && !w.repair && !w.priceTarget && /^switch$/i.test(String(w.name || w.include || '').trim())) w.active = false; });
    state.v19 = true;
  }
  if (!state.v20) { // Facebook cache les résultats quand Ping cherche trop souvent : on réduit fortement Marketplace
    const HOT = /ps5|iphone|pc gamer/i;
    state.watches.forEach((w) => {
      if (w.site !== 'Marketplace') return;
      if (w.minDeal || w.repair) { if (HOT.test(w.name)) w.interval = Math.max(w.interval || 0, 900); else w.active = false; }
      else w.interval = Math.max(w.interval || 0, 180);
      if (w.status === 'blocked') { w.status = ''; w.blockedNotified = false; }
    });
    state.v20 = true;
  }
  if (!state.v21) { // 🚗 Voitures ≤ 2 000 € : France entière, essence, 2005+, < 200 000 km, alerte seulement sur une vraie bonne affaire
    const M = [['Twingo', 'twingo'], ['Clio', 'clio'], ['C1', 'c1'], ['107', '107'], ['Aygo', 'aygo'], ['Yaris', 'yaris'], ['207', '207'], ['Picanto', 'picanto'],
      ['Fiesta', 'fiesta'], ['Corsa', 'corsa'], ['Polo', 'polo'], ['Sandero', 'sandero'], ['C3', 'c3'], ['Panda', 'panda'], ['i10', 'i10']];
    for (const [name, q] of M) {
      if (state.watches.some((w) => w.name === '🚗 ' + name)) continue;
      state.watches.push({ group: crypto.randomUUID(), id: crypto.randomUUID(), name: '🚗 ' + name, site: 'Leboncoin', cat: 'voitures', min: '800', max: '2000', include: q,
        exclude: 'non roulant, pour pièces, épave, accidentée, export, marchand, enchères, joint de culasse, moteur hs, boîte hs, sans ct, diesel',
        url: `https://www.leboncoin.fr/recherche?category=2&text=${encodeURIComponent(q)}&price=800-2000&mileage=min-200000&regdate=2005-max&fuel=1&sort=time&order=desc`,
        interval: 240, strict: true, minDeal: 25, car: true, active: true, seen: [], primed: false, count: 0, status: 'pending' });
    }
    state.v21 = true;
  }
  if (!state.v22) { // 🎮 Jeux (cotes par titre, rétro Pokémon) + 💬 Négociable (vendeurs pressés, offre calculée)
    const q = encodeURIComponent;
    const J = [['Lot jeux Switch', 'lot jeux switch', 'switch', 30, 400], ['Jeux Switch', 'jeux switch', 'switch', 8, 60], ['Pokémon GBA / Game Boy', 'pokemon gameboy', 'pokemon', 10, 200],
      ['Pokémon DS', 'pokemon ds', 'pokemon', 10, 200], ['Lot jeux GameCube', 'gamecube jeux', 'gamecube', 15, 300], ['Lot jeux PS4', 'lot jeux ps4', 'ps4', 15, 200], ['Jeux PS5', 'jeux ps5', 'ps5', 8, 60]];
    for (const [name, t, inc, mi, ma] of J) {
      if (state.watches.some((w) => w.name === '🎮 ' + name)) continue;
      const base = { group: crypto.randomUUID(), name: '🎮 ' + name, cat: 'jeux', min: String(mi), max: String(ma), include: inc, strict: false, interval: 300, active: true, minDeal: 20,
        exclude: 'repro, reproduction, copie, fake, contrefaçon, r4, linker, flashcard, boîte vide, boitier vide, sans jeu, jaquette seule, notice seule, amiibo, figurine, carte pokemon, cartes pokemon, booster, display, etb' };
      for (const [site, url] of [['Leboncoin', `https://www.leboncoin.fr/recherche?category=43&text=${q(t)}&price=${mi}-${ma}&sort=time&order=desc`], ['Vinted', `https://www.vinted.fr/catalog?search_text=${q(t)}&order=newest_first&price_from=${mi}&price_to=${ma}`]])
        state.watches.push({ ...base, id: crypto.randomUUID(), site, url, seen: [], primed: false, count: 0, status: 'pending' });
    }
    const N = [['Consoles', 'consoles', 43], ['Téléphones', 'telephones', 17], ['PC & Mac', 'informatique', 15]];
    for (const [name, cat, lc] of N) for (const kw of ['urgent', 'déménagement', 'à débattre']) {
      const nm = `💬 ${name} · ${kw}`; if (state.watches.some((w) => w.name === nm)) continue;
      state.watches.push({ group: crypto.randomUUID(), id: crypto.randomUUID(), name: nm, site: 'Leboncoin', cat, min: '60', max: '1500', include: '', nego: true, strict: true, interval: 300, active: true, minDeal: 0,
        exclude: 'icloud, bloqué, bloquée, banni, hs, en panne, pour pièces, cassé, cassée, fissuré, échange, recherche, achète, coque, manette seule, boîte vide',
        url: `https://www.leboncoin.fr/recherche?category=${lc}&text=${q(kw)}&price=60-1500&sort=time&order=desc`, seen: [], primed: false, count: 0, status: 'pending' });
    }
    state.v22 = true;
  }
  // À chaque démarrage : on repasse le flux au filtre actuel (les règles s'améliorent à chaque version)
  state.hits = state.hits.filter((h) => { const w = state.watches.find((x) => x.id === h.watchId); return !w || (matches(w, h) && !belowCote(w, h, h.cote ? { med: h.cote } : null)); });
  state.unread = Math.min(state.unread, state.hits.length);
  if (!state.ntfyTopic) state.ntfyTopic = 'ping-' + crypto.randomBytes(9).toString('hex');
  save();
}
let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => fs.writeFile(dataFile, JSON.stringify(state), () => {}), 300);
  broadcast();
  maybePushState();
}
const publicState = () => ({ ...state, sold: undefined, fbDup: undefined, onBattery: onBattery(), ecoLevel: ecoLevel(), battPct, ntfyToken: undefined, hasNtfyToken: !!state.ntfyToken, usage: usageNow(), ntfyBlocked: ntfyBlocked(), siteUrl: SITE, version: BUILD.tag || 'dev', cotes: groupCotes(), watches: state.watches.map(({ seen, cote, px, recent, ...w }) => w) });
function broadcast() {
  BrowserWindow.getAllWindows().forEach((w) => { if (!w.isDestroyed()) w.webContents.send('state', publicState()); });
  updateBadge();
}
function updateBadge() {
  const n = state.unread ? String(Math.min(state.unread, 99)) : '';
  if (app.dock) app.dock.setBadge(n);
  if (tray) { if (IS_MAC) tray.setTitle(n ? ' ' + n : ''); tray.setToolTip(n ? `Ping · ${n} nouvelle(s) annonce(s)` : 'Ping'); }
  if (!IS_MAC && mainWin && !mainWin.isDestroyed()) mainWin.setTitle(n ? `Ping (${n})` : 'Ping');
}

// ---------- Planification ----------
// File de vérification : 2 recherches en parallèle, chacune limitée dans le temps,
// pour qu'une page qui ne répond plus ne bloque jamais les autres.
const CHECK_TIMEOUT = 75000;
// 3 pages en même temps sur secteur, 1 seule sur batterie
const maxParallel = () => (onBattery() ? 1 : 3);
const queue = []; const busy = new Set(); let running = 0;
function enqueue(fn, id) {
  if (id && (busy.has(id) || queue.some((q) => q.id === id))) return; // déjà prévue
  // Tes recherches à toi passent devant les Pépites : elles ne doivent jamais attendre
  const w = id && state.watches.find((x) => x.id === id);
  if (w && !w.minDeal) { const i = queue.findIndex((q) => { const o = q.id && state.watches.find((x) => x.id === q.id); return o && o.minDeal; }); if (i >= 0) { queue.splice(i, 0, { fn, id }); pump(); return; } }
  queue.push({ fn, id }); pump();
}
function pump() {
  while (running < maxParallel() && queue.length) {
    const { fn, id } = queue.shift(); running++; if (id) busy.add(id);
    let to;
    const timeout = new Promise((_, rej) => { to = setTimeout(() => rej(new Error('timeout')), CHECK_TIMEOUT); });
    Promise.race([Promise.resolve().then(fn), timeout])
      .catch((e) => {
        console.error('[Ping]', e);
        if (id && String(e.message) === 'timeout') onCheckTimeout(id);
      })
      .finally(() => {
        clearTimeout(to); running--; if (id) busy.delete(id);
        const bw = id && workers.get(id); if (bw && !bw.isDestroyed()) bw.destroy(); if (id) workers.delete(id); // page fermée entre deux passages : mémoire libérée
        pump();
      });
  }
}
function onCheckTimeout(id) {
  const bw = workers.get(id); if (bw && !bw.isDestroyed()) bw.destroy(); workers.delete(id);
  const w = state.watches.find((x) => x.id === id); if (!w) return;
  w.status = 'error'; w.statusMsg = 'La page ne répond pas, nouvel essai bientôt'; w.lastCheck = Date.now();
  save(); if (w.active) scheduleNext(w, 1.5);
}
const withTimeout = (p, ms, fallback) => Promise.race([p, sleep(ms).then(() => fallback)]);
// Filet de sécurité : toute recherche active sans prochain passage prévu est relancée
setInterval(() => {
  state.watches.filter((w) => w.active && !timers.has(w.id) && !busy.has(w.id) && !queue.some((q) => q.id === w.id))
    .forEach((w, i) => schedule(w.id, 2000 + i * 5000));
}, 60000);

function scheduleAll() {
  timers.forEach(clearTimeout); timers.clear();
  state.watches.filter((w) => w.active).forEach((w, i) => schedule(w.id, 3000 + i * 9000));
  // ferme les fenêtres de surveillance inutiles
  for (const [id, bw] of workers) {
    const w = state.watches.find((x) => x.id === id);
    if (!w || !w.active) { if (!bw.isDestroyed()) bw.destroy(); workers.delete(id); }
  }
}
function schedule(id, delay) {
  clearTimeout(timers.get(id));
  timers.set(id, setTimeout(() => { timers.delete(id); enqueue(() => check(id), id); }, delay));
}
// Économie de batterie : sur batterie (sans chargeur), Ping ralentit fortement pour tenir bien plus longtemps.
// Niveau 1 (sur batterie) : tes recherches x3, Pépites x6, une seule page à la fois, pas de cote ni de mise à jour.
// Niveau 2 (batterie à 20 % ou moins, ou mode Économie d'énergie du Mac) : tes recherches x6, Pépites quasi en pause (x20).
const onBattery = () => state.ecoBattery !== false && (() => { try { return powerMonitor.isOnBatteryPower(); } catch { return false; } })();
let battPct = null, lowPowerMode = false;
function refreshBattery() {
  if (!IS_MAC) return;
  execFile('pmset', ['-g', 'batt'], (e, out) => { const m = !e && String(out).match(/(\d{1,3})%/); battPct = m ? +m[1] : null; });
  execFile('pmset', ['-g'], (e, out) => { lowPowerMode = !e && /lowpowermode\s+1/.test(String(out)); });
}
const ecoLevel = () => (!onBattery() ? 0 : (lowPowerMode || (battPct != null && battPct <= 20)) ? 2 : 1);
function scheduleNext(w, factor = 1) {
  const lvl = ecoLevel();
  const eco = lvl === 0 ? 1 : w.minDeal ? (lvl === 2 ? 20 : 6) : (lvl === 2 ? 6 : 3);
  const base = Math.max(MIN_INTERVAL, w.interval || 60) * factor * eco;
  schedule(w.id, base * (0.8 + Math.random() * 0.4) * 1000); // rythme irrégulier, plus humain
}

// ---------- Extraction (exécutée dans la page) ----------
function extractListings() {
  const pats = [
    [/leboncoin\.fr\/(?:ad\/)?[a-z_]+\/(\d{7,})/, 'Leboncoin'],
    [/facebook\.com\/marketplace\/item\/(\d+)/, 'Marketplace'],
    [/vinted\.[a-z.]+\/items\/(\d+)/, 'Vinted'],
    [/ebay\.[a-z.]+\/itm\/(?:[^/]+\/)?(\d{9,})/, 'eBay'],
    [/joybuy\.[a-z.]+\/dp\/[^/?#]+\/(\d{6,})/, 'Joybuy'],
  ];
  // Prix : "20 €", "1 350 €", "230.00 €", "21,70 €", "€200", "EUR 12,00"
  const priceRe = /(?:€|EUR)[ \u202f\u00a0]?(\d{1,3}(?:[ \u202f\u00a0.]\d{3})*|\d+)(?:[.,](\d{1,2}))?|(\d{1,3}(?:[ \u202f\u00a0.]\d{3})*|\d+)(?:[.,](\d{1,2}))?[ \u202f\u00a0]?(?:€|EUR)/; // pas de retour à la ligne dans un prix
  const parsePrice = (t) => {
    if (/\b(gratuit|free)\b/i.test(t || '') && !priceRe.test(t)) return 0;
    const m = (t || '').match(priceRe); if (!m) return null;
    const ent = (m[1] || m[3]).replace(/[\s  .]/g, ''); const dec = m[2] || m[4] || '0';
    return parseFloat(ent + '.' + dec);
  };
  const known = (href) => { for (const [p, s] of pats) { const m = href.match(p); if (m) return [s + ':' + m[1], s]; } return null; };

  // Site inconnu : on repère le "modèle" de lien qui revient le plus souvent à côté d'un prix
  let generic = null;
  const anchors = [...document.querySelectorAll('a[href]')];
  if (!anchors.some((a) => known(a.href))) {
    const shape = (p) => { const seg = p.split('/').filter(Boolean); const last = seg[seg.length - 1] || ''; return seg.length + ':' + seg.slice(0, -1).map((x) => (/\d{3,}/.test(x) || x.length > 24 ? '*' : x)).join('/') + ':' + (/\d{4,}/.test(last) ? '#' : last.length > 24 ? 'L' : 'w'); };
    const groups = new Map();
    for (const a of anchors) {
      if (a.host !== location.host || a.pathname.length < 3 || /^(#|javascript|mailto|tel)/i.test(a.getAttribute('href') || '')) continue;
      if (/\/(login|connexion|compte|account|panier|cart|aide|help|cgu|contact)/i.test(a.pathname)) continue;
      const k = shape(a.pathname);
      if (!groups.has(k)) groups.set(k, new Set());
      groups.get(k).add(a.pathname);
    }
    let best = null, bestScore = 0;
    for (const [k, paths] of groups) {
      if (paths.size < 3) continue;
      const withPrice = [...paths].filter((p) => { const a = anchors.find((x) => x.pathname === p); let c = a; for (let n = 0; n < 4 && c.parentElement; n++) c = c.parentElement; return priceRe.test(c.innerText || ''); }).length;
      const score = withPrice * 2 + paths.size;
      if (withPrice >= Math.min(3, paths.size) && score > bestScore) { best = k; bestScore = score; }
    }
    if (best) generic = groups.get(best);
  }
  const host = location.hostname.replace(/^www\./, '');
  const keyOf = (a) => { const k = known(a.href); if (k) return k; if (generic && a.host === location.host && generic.has(a.pathname)) return ['Web:' + host + a.pathname, host]; return null; };

  const bad = /^(voir l.annonce|see listing|sponsoris|nouveau|new|\d+([.,]\d)?\s*\(\d+\)|prix|située|livraison|pro|urgent|à la une)/i;
  // Texte de la carte, y compris quand le site ne l'affiche pas encore (annonces hors écran)
  const textOf = (el) => { const t = el.innerText || ''; if (t.trim().length > 20) return t;
    return [...el.querySelectorAll('*')].filter((e) => e.tagName !== 'STYLE' && e.tagName !== 'SCRIPT' && !e.children.length).map((e) => e.textContent.trim()).filter(Boolean).join('\n'); };
  const out = new Map();
  for (const a of anchors) {
    const key = keyOf(a);
    if (!key || out.has(key[0])) continue;
    const [id, site] = key;
    // Carte = plus grand parent qui ne contient que cette annonce
    let card = a;
    while (card.parentElement && card.parentElement !== document.body) {
      const p = card.parentElement;
      const ids = new Set([...p.querySelectorAll('a[href]')].map((x) => (keyOf(x) || [null])[0]).filter(Boolean));
      if (ids.size > 1) break;
      card = p;
    }
    // Photo : la plus grande image réelle de la carte (pas l'avatar du vendeur)
    let img = null, best = 0;
    for (const im of card.querySelectorAll('img')) {
      const src = im.currentSrc || im.src || im.getAttribute('data-src') || '';
      if (!/^https?:/.test(src) || /pp-small|avatar|profile|logo|icon/i.test(src)) continue;
      const r = im.getBoundingClientRect(); const area = Math.max(r.width * r.height, (im.naturalWidth || 0) * (im.naturalHeight || 0) / 4, 1);
      if (area > best) { best = area; img = src; }
    }
    // Titre
    const cardText = textOf(card);
    if (/(^|\n)\s*à la une\s*(\n|$)/i.test(cardText)) continue; // annonce ancienne remise en avant (payante), pas une nouveauté
    const srRe = /^(voir l.annonce|see listing)\s*:\s*\S/i;
    const srTitle = ([...card.querySelectorAll('*')].flatMap((e) => [e.getAttribute('title'), e.getAttribute('aria-label'), /^(SPAN|H2|H3)$/.test(e.tagName) ? e.textContent.trim() : null]).find((t) => t && srRe.test(t)) || '').replace(/^[^:]+:\s*/, '');
    const attrTitle = srTitle || [a.getAttribute('title'), a.getAttribute('aria-label')].find((t) => t && t.length > 8 && !bad.test(t)) || '';
    const imgAlt = [...card.querySelectorAll('img[alt]')].map((i) => i.alt).find((t) => t && t.length > 8 && !/avatar|profil|logo/i.test(t)) || '';
    const attrStr = (t) => /^[^:]{1,25}:\s*["«]/.test(t) || /["»]\.\s*[A-Za-zÀ-ÿ ]{2,20}\s*:/.test(t);
    const heading = ([...card.querySelectorAll('h1,h2,h3,h4,[class*="title" i]')].map((e) => e.innerText.trim()).find((t) => t.length > 3 && !priceRe.test(t) && !bad.test(t) && !attrStr(t)) || '');
    const lines = cardText.split('\n').map((l) => l.trim()).filter((l) => l.length > 3 && !bad.test(l) && !priceRe.test(l) && !/\b\d{5}\b/.test(l) && !attrStr(l));
    const fromLines = lines.sort((x, y) => y.length - x.length)[0] || '';
    let title = (attrTitle || (site.includes('.') ? heading : '') || imgAlt || heading || fromLines).split(/,\s*(?:Marque|État|Taille|Brand|Condition)\s*:/)[0].replace(/,\s*\d[\d.,\s]*\s?€.*$/, '').trim();
    if (!title) continue;
    if (site.includes('.') && !img && !priceRe.test(cardText)) continue; // lien de filtre, pas une annonce
    const price = parsePrice(attrTitle) ?? parsePrice(imgAlt) ?? parsePrice(cardText);
    const url = known(a.href) ? a.href.split('?')[0].split('#')[0] : a.href.split('#')[0];
    // Voitures : année et kilométrage affichés sur la carte (Leboncoin : « Année 2011 · Kilométrage 106000 km »)
    const yr = (cardText.match(/Ann[ée]e\s*[:|\n]?\s*\"?((?:19|20)\d{2})/i) || [])[1];
    const kmm = (cardText.match(/Kilom[ée]trage\s*[:|\n]?\s*\"?([\d\s\u202f\u00a0]{2,9})\s*km/i) || cardText.match(/\b(\d{2,3}[\s\u202f\u00a0.]?\d{3})\s*km\b/i) || [])[1];
    out.set(id, { id, site, url, title: title.slice(0, 140), price, img, year: yr ? +yr : undefined, km: kmm ? +kmm.replace(/\D/g, '') : undefined });
  }
  const head = (document.title + ' ' + (document.body ? document.body.innerText.slice(0, 600) : '')).toLowerCase();
  const blocked = /captcha|datadome|verify you are human|vous êtes un robot|accès temporairement restreint|log in to continue|connecte-toi pour|se connecter à facebook|pardon our interruption|checking your browser|access denied|accès refusé|robot check|êtes-vous un humain|vérification de sécurité|security check|unusual traffic/.test(head);
  return { items: [...out.values()], blocked };
}

// Les pages de surveillance ne chargent ni photos, ni vidéos, ni polices (les liens des photos restent lisibles) :
// beaucoup moins de processeur, de mémoire et de batterie. Ton navigateur intégré, lui, reste normal.
const workerWc = new Set();
function setupLightPages() {
  try {
    for (const part of [PART, FB_PART]) session.fromPartition(part).webRequest.onBeforeRequest((d, cb) => {
      cb({ cancel: workerWc.has(d.webContentsId) && ['image', 'media', 'font'].includes(d.resourceType) });
    });
  } catch (e) { console.error('[Ping] pages légères', e); }
}
const FB_DISMISS = `(() => { let n = 0;
  for (const b of document.querySelectorAll('[role="button"],button')) {
    const t = (b.innerText || b.getAttribute('aria-label') || '').trim();
    if (/^(refuser les cookies optionnels|decline optional cookies|autoriser uniquement les cookies essentiels|only allow essential cookies)$/i.test(t)) { b.click(); n++; }
  }
  for (const d of document.querySelectorAll('[role="dialog"]')) { const c = d.querySelector('[aria-label="Fermer"],[aria-label="Close"]'); if (c) { c.click(); n++; } }
  return n; })()`;
function getWorker(id, url, forcePart) {
  // Marketplace : session connectée d'abord (ton compte), session anonyme en secours
  const part = forcePart || (/facebook\.com/.test(url || '') ? (state.fbMode === 'anon' ? FB_PART : PART) : PART);
  let bw = workers.get(id);
  if (bw && !bw.isDestroyed() && bw._part === part) return bw;
  if (bw && !bw.isDestroyed()) bw.destroy();
  bw = new BrowserWindow({ show: false, width: 1280, height: 900, webPreferences: { partition: part, backgroundThrottling: false } });
  bw._part = part;
  bw.webContents.setAudioMuted(true);
  bw.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  if (part === FB_PART) bw.webContents.on('did-finish-load', () => {
    for (const t of [1200, 3000]) setTimeout(() => { if (!bw.isDestroyed()) bw.webContents.executeJavaScript(FB_DISMISS).catch(() => {}); }, t);
  });
  const wcId = bw.webContents.id; workerWc.add(wcId); bw.on('closed', () => workerWc.delete(wcId));
  workers.set(id, bw);
  return bw;
}

// ---------- Nettoyage automatique ----------
// Une annonce s'efface toute seule au bout d'1 h, sauf si elle est en favori (étoile).
const HIT_TTL = 60 * 60000;
function keepFavs(list) {
  const out = []; let n = 0;
  for (const h of list) { if (h.fav) out.push(h); else if (n < MAX_HITS) { out.push(h); n++; } }
  return out;
}
function cleanOldHits() {
  const before = state.hits.length; const now = Date.now();
  const kept = [];
  state.hits.forEach((h, i) => { if (h.fav || now - (h.at || 0) < HIT_TTL) kept.push(h); else if (i < state.unread) state.unread--; });
  if (kept.length !== before) { state.hits = kept; state.unread = Math.max(0, Math.min(state.unread, kept.length)); save(); }
}

// ---------- Cote du marché ----------
// Toutes les 6 h, chaque recherche relit sa page SANS filtre de prix et garde le prix des objets
// qui passent les mêmes filtres (mots-clés, objet seul). La médiane de ces prix = la cote.
const COTE_EVERY = 6 * 3600 * 1000;
const median = (a) => { const b = [...a].sort((x, y) => x - y); const m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
function coteOf(prices, minN = 6) {
  let p = prices.filter((x) => x > 1);
  if (p.length < minN) return null;
  const m0 = median(p);
  p = p.filter((x) => x >= m0 * 0.35 && x <= m0 * 2.5); // jeux à 10 € ou lots à 2 000 € : hors cote
  if (p.length < minN) return null;
  return { med: Math.round(median(p)), n: p.length };
}
// Échantillon d'annonces (titre + prix) relevé sans filtre de prix, par groupe de recherche
function groupSample(g) {
  const out = [];
  for (const w of state.watches) if ((w.group || w.id) === g && w.cote && w.cote.items) out.push(...w.cote.items);
  return out;
}
function groupCotes() { // prix médian de toute la recherche (indicatif, affiché dans « Mes recherches »)
  const out = {};
  const groups = new Set(state.watches.map((w) => w.group || w.id));
  for (const g of groups) { const c = coteOf(groupSample(g).map((x) => x.p)); if (c) out[g] = c; }
  return out;
}
const coteForWatch = (w) => groupCotes()[w.group || w.id] || null;

// Cote d'UNE annonce : on la compare seulement aux annonces qui lui ressemblent vraiment
// (même marque, même modèle, mêmes chiffres), pondérées par la rareté des mots.
// Pas assez d'annonces semblables, ou titre trop vague (« ordinateur portable ») = pas de cote,
// plutôt qu'une cote fausse.
const COTE_STOP = new Set(('a au aux avec de des du en et la le les l d un une pour par sur sans ou tres tres bon bonne etat parfait ' +
  'neuf neuve comme vend vends vente urgent occasion prix ferme negociable lot dispo disponible tbe be jamais servi peu marche fonctionne ' +
  'nouveau nouvelle original origine garantie facture boite carton complet complete super top etc tout toute plus mois an ans').split(' '));
const tokens = (t) => [...new Set(String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .split(/[^a-z0-9]+/).filter((x) => x.length >= 2 && !COTE_STOP.has(x)))];
// Annonces semblables dans un échantillon {t, p} :
// - le numéro de modèle doit être le même (3070 ≠ 3080, ps5 ≠ ps4, v15 ≠ v11, iPhone 13 ≠ 14)
// - les variantes qui changent le prix doivent être identiques (Ti, Super, Pro, Max, Slim, OLED, Digital…)
// - la capacité (Go/To) n'est qu'un plus. Sans numéro de modèle, on compare sur les mots rares du titre.
const BUNDLE_RX = /\+|\b(lot|pack|bundle|avec|plus|et)\b.{0,25}\b(jeux?|manettes?|casques?|volant|accessoires|[eé]cran|clavier|souris)\b|\b\d+\s*(jeux|manettes)\b|\b(lot|pack|bundle)\b/i;
const NEW_RX = /\b(neuf|neuve|new|brand new|scell[ée]e?|sealed|sous blister|jamais (servi|utilis[ée]e?|ouvert))\b/i;
const MODIFIERS = new Set(['ti', 'super', 'pro', 'max', 'plus', 'mini', 'ultra', 'slim', 'oled', 'lite', 'digital', 'digitale', 'xl', 'xt', 'xtx', 'air', 'elite', 'fat']);
const isCapacity = (k) => /^\d+(go|gb|to|tb|mo)$/.test(k);
const isModel = (k) => /\d/.test(k) && !isCapacity(k) && k.length <= 10; // l'année compte aussi (MacBook 2013 ≠ 2020)
function similarPrices(sample, title) {
  sample = sample.filter((x) => x.p > 1);
  if (sample.length < 4) return [];
  const T = tokens(title);
  // Un lot (console + manettes + jeux) ou un objet neuf sous blister se vend plus cher : on ne le compare
  // qu'à d'autres lots / neufs, jamais à un objet seul d'occasion (sinon la cote gonfle et on voit des fausses Pépites)
  const isBundle = (t) => BUNDLE_RX.test(t), isNew = (t) => NEW_RX.test(t);
  const hb = isBundle(title), hn = isNew(title);
  sample = sample.filter((x) => isBundle(x.t || '') === hb && (hn || !isNew(x.t || '')));
  if (sample.length < 4) return [];
  const items = sample.map((x) => ({ p: x.p, set: new Set(tokens(x.t)) }));
  const known = new Set(); items.forEach(({ set }) => set.forEach((k) => known.add(k)));
  // un chiffre jamais vu dans les autres annonces (« 3x » ventilateurs, référence vendeur) ne compte pas comme modèle
  var models = T.filter((k) => isModel(k) && known.has(k)); const mods = T.filter((k) => MODIFIERS.has(k));
  let out;
  let ambiguous = false;
  if (models.length) {
    out = items.filter(({ set }) => models.every((k) => set.has(k))
      && mods.every((k) => set.has(k)) && [...set].filter((k) => MODIFIERS.has(k)).every((k) => mods.includes(k)));
    // Titre sans version (« PS5 » tout court) alors que le modèle existe en plusieurs versions (slim, digital, pro…) :
    // on prend toutes les versions et la cote basse (la version la moins chère est la plus probable)
    if (!mods.length) {
      const fam = items.filter(({ set }) => models.every((k) => set.has(k)));
      if (fam.length >= 6 && fam.filter(({ set }) => [...set].some((k) => MODIFIERS.has(k))).length >= fam.length * 0.3) { out = fam; ambiguous = true; }
    }
    // la capacité départage quand il y a assez de choix
    const caps = T.filter(isCapacity);
    if (caps.length) { const same = out.filter(({ set }) => caps.every((k) => set.has(k))); if (same.length >= 4) out = same; }
  } else {
    const df = new Map(); items.forEach(({ set }) => set.forEach((k) => df.set(k, (df.get(k) || 0) + 1)));
    const N = items.length;
    const rare = T.filter((k) => df.has(k) && df.get(k) <= N * 0.5);
    if (!rare.length) return []; // titre trop vague (« ordinateur portable »)
    var models = [];
    out = items.filter(({ set }) => rare.filter((k) => set.has(k)).length >= Math.ceil(rare.length * 0.6));
  }
  const res = out.slice(0, 25).map((x) => x.p);
  res.precise = models.length > 0; // le titre donne un vrai modèle (3070, i5-7300hq, v15, 13 pro…)
  res.ambiguous = ambiguous;
  return res;
}
const quantile = (a, q) => { const b = [...a].sort((x, y) => x - y); const i = (b.length - 1) * q; const lo = Math.floor(i); return b[lo] + (b[Math.ceil(i)] - b[lo]) * (i - lo); };
// Cote d'une annonce. Priorité aux VENTES RÉELLES (ventes terminées eBay) : c'est le vrai prix de revente.
// À défaut, les prix demandés dans les annonces en ligne, corrigés de -10 % (on vend rarement au prix affiché).
// « fiable » = assez d'objets semblables et des prix qui se tiennent : seules les cotes fiables déclenchent les Pépites.
function liveCote(w, title) {
  const g = w.group || w.id;
  const fromSold = similarPrices(((state.sold || {})[g] || {}).items || [], title);
  let src = 'ventes', prices = fromSold;
  if (fromSold.length < 4) { src = 'annonces'; prices = similarPrices(groupSample(g), title); }
  const c = coteOf(prices, 4);
  if (!c) return null;
  const m0 = median(prices), kept = prices.filter((x) => x >= m0 * 0.35 && x <= m0 * 2.5);
  const spread = (quantile(kept, 0.75) - quantile(kept, 0.25)) / c.med;
  // Cote prudente : on vise le bas du marché (40 % des ventes en dessous), encore plus bas si la version est floue
  const q = prices.ambiguous ? 0.25 : 0.4;
  const med = Math.round(quantile(kept, q) * (src === 'ventes' ? 1 : 0.92));
  // fiable = vrai modèle dans le titre + assez d'objets comparables + prix qui se tiennent
  return { med, n: c.n, src, fiable: !!prices.precise && c.n >= 6 && spread <= 0.5 };
}
// Ce que tu peux espérer gagner : revente à la cote, moins ~8 % (négociation, frais), moins le prix d'achat
// Cote finale : la cote de RÉFÉRENCE du modèle (refs.js) d'abord. Les ventes relevées ne servent qu'à l'affiner
// quand elles sont nombreuses et cohérentes. Sans modèle identifié : cote indicative seulement, jamais de Pépite.
function coteForItem(w, title, it) {
  if (w.cat === 'voitures') { // voitures : cote par modèle + année + kilométrage
    const cc = it && carCote(title, it.year, it.km);
    return cc ? { med: cc.p, n: 0, src: 'ref', fiable: true, label: cc.label, car: true } : null;
  }
  const ref = refFor(title, w.cat);
  const live = liveCote(w, title);
  if (!ref) return live ? { ...live, fiable: false, src: live.src } : null; // pas de modèle reconnu : à titre indicatif
  let med = ref.p;
  if (live && live.fiable && live.med >= ref.p * 0.8 && live.med <= ref.p * 1.25) med = Math.round((ref.p * 2 + live.med) / 3);
  return { med, n: live ? live.n : 0, src: 'ref', fiable: !ref.vague && !ref.estimate, label: ref.label, vague: !!ref.vague, estimate: !!ref.estimate, game: w.cat === 'jeux' };
}
// Verdict clair pour chaque annonce
// Ce que l'achat coûte vraiment : sur Vinted, protection acheteur (~5 % + 0,70 €) et envoi (~5 €)
const buyCost = (price, site) => (/vinted/i.test(site || '') ? price * 1.05 + 0.7 + 5 : price);
function verdictOf(price, c, site) {
  if (!c || price == null || c.src !== 'ref') return null;
  if (c.car) { // voiture : carte grise, vidange, petites réparations ≈ 350 € ; il faut au moins 500 € de marge
    const marge = Math.round(c.med * 0.95 - price - 350);
    if (price < c.med * 0.4) return { v: 'arnaque', marge, txt: `⚠️ TROP BAS pour une ${c.label} : arnaque probable ou grosse panne cachée` };
    if (price <= c.med * 0.75 && marge >= 500) return { v: 'top', marge, txt: `✅ BONNE AFFAIRE : ${c.label} revendue ~${c.med} €, marge ~+${marge} € (frais ~350 € déduits)` };
    if (marge >= 250) return { v: 'ok', marge, txt: `🟡 Correct : marge ~+${marge} € après frais, négocie` };
    return { v: 'cher', marge, txt: `❌ Pas une affaire : ${c.label} vaut ~${c.med} €` };
  }
  const marge = Math.round(c.med * 0.92 - buyCost(price, site));
  // Trop beau pour être vrai : les iPhone / Apple / montres très bas sont presque toujours bloqués ou des arnaques
  const floor = /iphone|ipad|macbook|apple watch|airpods|samsung|pixel/i.test(c.label || '') ? 0.65 : 0.55;
  if (price < c.med * floor) return { v: 'arnaque', marge, txt: `⚠️ TROP BAS pour un ${c.label} : arnaque probable (photo, bloqué, copie, faux vendeur). Ne paie jamais hors plateforme.` };
  if (c.game && price <= c.med * 0.65 && marge >= 12) return { v: 'top', marge, txt: `✅ BONNE AFFAIRE : ${c.label} revendu ~${c.med} €, marge ~+${marge} €${/\((?:GB|GBA|DS|GameCube)\)/.test(c.label) ? ' · demande une photo de l’étiquette et du dos de la cartouche (copies fréquentes)' : ''}` };
  if (price <= c.med * 0.72 && marge >= 50) return { v: 'top', marge, txt: `✅ BONNE AFFAIRE : ${c.label} revendu ~${c.med} €, marge ~+${marge} €${c.vague || c.estimate ? ' (vérifie la version / la config)' : ''}` };
  if (price <= c.med * 0.9 && marge > 0) return { v: 'ok', marge, txt: `🟡 Prix correct, petite marge (~+${marge} €)` };
  return { v: 'cher', marge, txt: `❌ Pas une affaire : au prix du marché (${c.label} ~${c.med} €) ou plus cher` };
}
const marginOf = (price, c) => (c && price != null ? Math.round(c.med * 0.92 - price) : null);
// Mode Pépites : seulement les annonces au moins X % sous leur cote, et seulement si la cote est fiable
// au-delà de -55 % c'est presque toujours une arnaque, une pièce ou un objet en panne : écarté
const themeOfWatch = (w) => (w.nego ? 'nego' : w.car || w.cat === 'voitures' && w.minDeal ? 'voitures' : w.repair ? 'reparer' : w.cat === 'jeux' && w.minDeal ? 'jeux' : w.minDeal ? 'hightech' : 'perso');
// Note Ping /100 : verdict + marge par rapport à la cote + confiance vendeur
function scoreHit(h) {
  let s = { top: 80, repair: 74, nego: 70, ok: 60, cher: 25, arnaque: 5 }[h.verdict] ?? 45;
  if (h.cote && h.marge != null) s += Math.max(-10, Math.min(15, (h.marge / h.cote) * 40));
  if (h.hint) s += 4; // vendeur pressé : négociable
  if (h.specs) s += 2; // annonce lue, config connue
  if (h.coteSrc === 'ref' && h.fiable === false) s -= 8; // version floue / estimation
  if (h.risk) s = Math.min(s, 10);
  return Math.max(0, Math.min(100, Math.round(s)));
}
const dealOk = (w, it, c) => { if (!w.minDeal) return true; const v = verdictOf(it.price, c, it.site); if (c && c.car) return !!(v && (v.v === 'top' || v.v === 'ok')); if (c && c.game) return !!(v && (v.v === 'top' || (it.price <= c.med * 0.78 && v.marge >= 8))); if (w.bigMargin) return !!(v && !c.vague && v.v === 'top' && it.price <= c.med * 0.65 && v.marge >= 80); return !!(v && !c.vague && (v.v === 'top' || (v.v === 'ok' && v.marge > 0))); };

// ---------- Vérification des Pépites : lecture de la description ----------
// Le titre ne dit pas tout (RAM, carte graphique, défauts…). Pour chaque Pépite candidate, Ping ouvre l'annonce,
// lit la description, ajoute les caractéristiques trouvées au titre, recalcule la cote et écarte les objets à problème.
const SPEC_RX = [
  /\b(?:rtx|gtx|rx)\s?-?\d{3,4}\s?(?:ti|super|xtx|xt)?\b/gi,
  /\bi[3579][\s-]?\d{4,5}[a-z]{0,2}\b/gi,
  /\bryzen\s?[3579]\s?\d{4}[a-z0-9]{0,3}\b/gi,
  /\bm[1-4](?:\s?(?:pro|max|ultra))?\b/gi,
  /\b(?:hd|uhd|iris)\s?graphics\s?\d{0,4}\b/gi,
  /\b\d{1,3}\s?(?:go|gb|to|tb)\b/gi,
];
const DESC_BAD_BASE = /r[ée]plique|replica|imitation|contrefa[cç]on|\bhomage\b|\bhommage\b|\baaa\b|1:1|icloud|bloqu[ée]|verrouill|ne s'allume|ne s.allume plus|en panne|pour pi[eè]ces|hs\b|[ée]cran (?:cass|fissur)|fissur|ne fonctionne (?:pas|plus)|d[ée]fectueu|carte m[eè]re (?:hs|morte)|probl[eè]me (?:de|d')/i;
const DESC_BAD = { test: (t) => DESC_BAD_BASE.test(t) || PHOTO_SCAM.test(t) };
const DESC_JS = `(() => {
  const pick = (sel) => { const e = document.querySelector(sel); return e ? e.innerText : ''; };
  const d = pick('[data-qa-id="adview_description_container"]') || pick('[itemprop="description"]') || pick('[data-testid="item-description"]')
    || pick('#viTabs_0_is') || pick('.x-item-description') || pick('[class*="description" i]');
  const fbx = /facebook\\.com/.test(location.host) ? (document.body ? document.body.innerText : '').slice(0, 4000) : '';
  const meta = (document.querySelector('meta[property="og:description"]') || document.querySelector('meta[name="description"]') || {}).content || '';
  const crit = [...document.querySelectorAll('[data-qa-id="criteria_container"] *, [data-testid*="details" i] *')].slice(0, 60).map((e) => e.innerText).join(' ');
  // Bloc vendeur : avis, ancienneté (ce qui trahit les faux comptes)
  const rt = document.querySelector('[class*="Rating__rating"]'); // Vinted : note + nombre d'avis du vendeur
  const vint = rt ? (((rt.innerText || '').match(/\\d+/) || ['0'])[0] + ' avis (' + (rt.getAttribute('aria-label') || '') + ')') : '';
  const bt = document.body ? document.body.innerText : ''; const vi = bt.indexOf('Vendu par');
  const lbc = vi >= 0 ? bt.slice(vi, vi + 260).replace(/\\s+/g, ' ') : ''; // Leboncoin : bloc « Vendu par »
  const seller = vint || lbc || (document.body ? document.body.innerText : '').split('\\n').map((l) => l.trim())
    .filter((l) => l.length < 90 && /avis|[ée]valuation|membre depuis|nouveau (membre|sur)|annonces? en ligne|inscrit|sur leboncoin depuis|sur vinted depuis|pas encore/i.test(l)).slice(0, 12).join(' | ');
  const fbj = (fbx.match(/A rejoint Facebook en \\d{4}|Joined Facebook in \\d{4}/i) || [''])[0];
  return (d + ' ' + fbx + ' ' + meta + ' ' + crit).slice(0, 7000) + '\\n[VENDEUR] ' + (fbj ? fbj + ' | ' : '') + seller;
})()`;
async function readDescription(url, key) {
  let txt = '';
  try {
    const bw = getWorker(key, url);
    await Promise.race([bw.loadURL(url).catch(() => {}), sleep(25000)]);
    await sleep(1800 + Math.random() * 1200);
    txt = String(await withTimeout(bw.webContents.executeJavaScript(DESC_JS).catch(() => ''), 10000, '') || '');
  } catch {}
  const bw = workers.get(key); if (bw && !bw.isDestroyed()) bw.destroy(); workers.delete(key);
  return txt;
}
// Signaux de faux vendeur / arnaque dans l'annonce
const SELLER_NEW = /\[VENDEUR\].*(?:\b(?:[0-2]|aucun|pas d.?)\s*(?:avis|[ée]valuations?)\b|pas encore d.?(?:avis|[ée]valuation)|nouveau (?:membre|sur (?:vinted|leboncoin))|membre depuis (?:aujourd|hier|\d+ ?(?:jours?|j)\b)|depuis (?:aujourd|hier|\d+ jours?)\b)/i;
const CONTACT_SCAM = /whatsapp|telegram|\bsignal\b|\b0[67](?:[ .]?\d{2}){4}\b|\+33 ?[67]|@(?:gmail|hotmail|outlook|yahoo|icloud)|\bvirement\b|paypal (?:entre proches|amis|famille)|western union|mandat cash|transcash|neosurf|\bpcs\b|je suis (?:a|à) l.?[ée]tranger|militaire|mut[ée]e? (?:a|à)|envoi uniquement|uniquement (?:par )?(?:envoi|livraison)|pas de (?:remise en )?main propre|pas de main propre/i;
const URGENT = /\burgent\b|d[ée]m[ée]nagement|\bd[ée]part\b|doit partir|cause (?:d[ée]part|double emploi|besoin)|vends tout|d[ée]barras|succession|vide (?:maison|grenier)|besoin d.?argent/i;
const FB_BAIT = /contact(?:e|ez|er)?[- ]moi (?:par|sur|via|en) (?:e-?mail|mail|sms|whatsapp)|publi[ée]e? [àa] l.instant|\b(?:dm me|message me|still available|contact me|serious buyers?|pm me|text me|whatsapp me|inbox me)\b|\b(?:livraison|exp[ée]dition) (?:seulement|uniquement|partout)\b|\bje livre partout\b|\bpaiement (?:[àa] la|apr[eè]s) (?:livraison|r[ée]ception)\b|\bstock (?:dispo|disponible)\b|\bplusieurs (?:dispo|disponibles?|en stock)\b|\bneuf sous blister\b.*\bprix (?:cass[ée]|imbattable)\b/i;
// Vendeur qui va céder : pressé, ouvert aux offres, ou qui a déjà baissé
const NEGO_RX = [
  [/\burgent\b|\burgence\b/i, 'urgent'], [/d[ée]m[ée]nag/i, 'déménagement'], [/\bd[ée]part (?:[àa] l.[ée]tranger|imminent|en)\b|doit partir|cause d[ée]part/i, 'départ'],
  [/besoin d.?argent|besoin de cash|fin de mois/i, 'besoin d’argent'], [/[àa] d[ée]battre|n[ée]gociable|faire (?:une )?offre|faites (?:vos|moi) (?:une )?offres?|ouvert(?:e)? (?:aux|[àa] toute) propositions?|prix [àa] discuter|prix discutable|on peut s.arranger/i, 'prix à débattre'],
  [/baisse de prix|prix (?:en )?baisse|dernier prix|derni[eè]re baisse|prix sacrifi[ée]/i, 'a déjà baissé'], [/vends tout|d[ée]barras|vide (?:maison|grenier)|succession/i, 'vide tout'],
  [/double emploi|ne (?:sert|joue) plus|plus le temps|jamais (?:servi|utilis)/i, 'ne s’en sert plus'],
];
const negoSignals = (txt) => NEGO_RX.filter(([rx]) => rx.test(txt)).map(([, l]) => l);
const round5 = (x) => Math.max(5, Math.round(x / 5) * 5);
// Annonces 💬 : on lit l'annonce, on garde seulement les vendeurs qui vont céder, et on calcule l'offre à faire
async function verifyNego(w, hits) {
  const ok = [];
  for (const it of hits.slice(0, 4)) {
    const c = coteForItem(w, it.title, it);
    if (!c || c.src !== 'ref' || c.vague) continue;
    const desc = await readDescription(it.url, 'nego:' + w.id) || '';
    if (!desc || DESC_BAD.test(desc)) continue;
    const tr = trustOf(desc, it.title); if (tr.risk) continue;
    const sig = negoSignals(it.title + ' ' + desc); if (!sig.length) continue;
    const specs = [...new Set(SPEC_RX.flatMap((rx) => desc.match(rx) || []).map((x) => x.trim().toLowerCase().replace(/(\d)\s+(go|gb|to|tb)\b/, '$1$2')))].slice(0, 6);
    const c2 = coteForItem(w, it.title + ' ' + specs.join(' '), it) || c;
    const want = Math.max(30, c2.med * 0.18); // marge visée à la revente
    const offer = round5(Math.min(it.price * 0.9, c2.med * 0.92 - want));
    const pct = Math.round((1 - offer / it.price) * 100);
    if (pct > 35 || offer < c2.med * 0.5) continue; // offre irréaliste : il ne lâchera jamais autant
    const plafond = round5(Math.min(it.price, c2.med * 0.92 - 15)); // au-delà, plus de marge
    it.nego = { offer, pct, plafond, sig: sig.slice(0, 2).join(', '), marge: Math.round(c2.med * 0.92 - offer), cote: c2.med, label: c2.label };
    if (specs.length) it.specs = specs.join(' · ');
    ok.push(it);
    await sleep(1500);
  }
  return ok;
}
function trustOf(desc, title) {
  const risk = [];
  const yr = (String(desc).match(/(?:A rejoint Facebook en|Joined Facebook in) (\d{4})/i) || [])[1];
  if (yr && +yr >= new Date().getFullYear() - 1) risk.push(`compte Facebook créé en ${yr}`);
  if (/facebook/i.test(desc) && FB_BAIT.test(desc + ' ' + title)) risk.push('formules typiques des fausses annonces (livraison partout, stock dispo, message en anglais…)');
  if (SELLER_NEW.test(desc)) risk.push('vendeur sans avis / compte récent');
  if (CONTACT_SCAM.test(desc)) risk.push('contact ou paiement hors plateforme demandé');
  const hint = URGENT.test(desc + ' ' + title) ? '🏃 Vendeur pressé : propose 15 % de moins' : '';
  return { risk: risk.join(', '), hint };
}

// Mode « À réparer » : objet en panne + panne connue et réparable + marge réelle après réparation
async function verifyRepair(w, hits) {
  const ok = [];
  for (const it of hits.slice(0, 4)) {
    const c = coteForItem(w, it.title, it);
    if (!c || c.src !== 'ref' || c.vague) continue;
    const desc = await readDescription(it.url, 'repair:' + w.id) || '';
    const tr = trustOf(desc, it.title);
    if (tr.risk) continue;
    const d = diagnose(it.title + ' ' + desc);
    if (!d.broken || !d.fixable) continue;
    const cost = buyCost(it.price, it.site);
    const mDiy = Math.round(c.med * 0.92 - cost - d.diy), mPro = Math.round(c.med * 0.92 - cost - d.pro);
    if (mDiy < 60) continue;
    it.repair = { label: d.label, diy: d.diy, pro: d.pro, mDiy, mPro, ref: c.med, model: c.label };
    it.hint = tr.hint;
    ok.push(it);
    await sleep(1200);
  }
  return ok;
}

async function verifyPepites(w, hits) {
  const ok = [];
  for (const it of hits.slice(0, 4)) {
    const desc = await readDescription(it.url, 'detail:' + w.id);
    if (!desc) continue; // page illisible : pas de Pépite sans avoir lu l'annonce
    if (DESC_BAD.test(desc)) continue; // objet en panne, bloqué, pour pièces…
    if (w.cat === 'voitures' && CAR_BAD.test(it.title + ' ' + desc)) continue;
    const tr = trustOf(desc, it.title);
    if (tr.risk) continue; // faux compte probable ou paiement hors plateforme : jamais une Pépite
    it.hint = tr.hint;
    const specs = [...new Set(SPEC_RX.flatMap((rx) => desc.match(rx) || []).map((x) => x.trim().toLowerCase().replace(/(\d)\s+(go|gb|to|tb)\b/, '$1$2')))].slice(0, 6); // « 8 go » → « 8go » (capacité)
    const c = coteForItem(w, it.title + ' ' + specs.join(' '), it);
    if (!dealOk(w, it, c)) continue; // avec les vraies caractéristiques, ce n'est plus une affaire
    it.specs = specs.join(' · ');
    it.verified = true;
    ok.push(it);
    await sleep(1500);
  }
  return ok;
}

// Alertes normales sur l'électronique : on ouvre l'annonce (3 max par passage) pour écarter
// les objets en panne / bloqués / pour pièces que le titre ne dit pas, et afficher la config (CPU, carte graphique, RAM…)
const DETAIL_CATS = new Set(['informatique', 'consoles', 'telephones', 'montres', 'image_son', 'voitures', 'jeux']);
// Voiture : ce qui coûte cher ou rend la revente impossible
const CAR_BAD = /non roulant|ne d[ée]marre|moteur (?:hs|cass|mort|[àa] refaire)|bo[iî]te (?:hs|cass|[àa] refaire)|bruit (?:de )?bo[iî]te|joint de culasse|pour pi[eè]ces|accident[ée]|[ée]pave|sans ct|contre.?visite|ct (?:refus|n[ée]gatif|[àa] refaire)|courroie cass|export|uniquement (?:aux |[àa] )?(?:pro|marchand|professionnel)|vente (?:aux )?(?:ench[eè]res|marchand)|mise [àa] prix|surchauffe|fum[ée]e blanche|embrayage (?:hs|mort|cass|patine)|vol[ée]e?\b|probl[eè]me (?:moteur|[ée]lectrique|de bo[iî]te)|voyant moteur|carte grise (?:perdue|absente)|sans carte grise|gag[ée]e?|non gag[ée] (?:non|pas)|traverse|ch[aâ]ssis|airbag|broute|[àa] l.arr[eê]t depuis/i;
async function checkDetails(w, hits) {
  const out = [];
  const max = w.site === 'Marketplace' ? 5 : 3;
  hits.forEach((it, i) => { if (i >= max) out.push(it); });
  for (const it of hits.slice(0, max)) {
    const desc = await readDescription(it.url, 'detail:' + w.id);
    if (desc && DESC_BAD.test(desc)) continue;
    if (desc && w.cat === 'voitures' && CAR_BAD.test(it.title + ' ' + desc)) continue;
    if (desc) { const tr = trustOf(desc, it.title); it.risk = tr.risk; it.hint = tr.hint; }
    if (desc) { const specs = [...new Set(SPEC_RX.flatMap((rx) => desc.match(rx) || []).map((x) => x.trim().toLowerCase().replace(/(\d)\s+(go|gb|to|tb)\b/, '$1$2')))].slice(0, 6); if (specs.length) it.specs = specs.join(' · '); }
    out.unshift(it);
    await sleep(1200);
  }
  return out;
}

// Ventes terminées eBay pour un groupe de recherche (toutes les 12 h) : les vrais prix de revente
const SOLD_EVERY = 12 * 3600 * 1000;
async function checkSold(g) {
  const w0 = state.watches.find((x) => (x.group || x.id) === g); if (!w0) return;
  const q = String(w0.include || w0.name || '').split(',')[0].replace(/💎/g, '').trim();
  if (!q) return;
  const url = 'https://www.ebay.fr/sch/i.html?_nkw=' + encodeURIComponent(q) + '&LH_Sold=1&LH_Complete=1&_sop=13&_ipg=120';
  const key = 'sold:' + g;
  let items = [];
  try {
    const bw = getWorker(key, url);
    await Promise.race([bw.loadURL(url).catch(() => {}), sleep(30000)]);
    await sleep(2500 + Math.random() * 1500);
    for (const y of [900, 1800, 2700, 3600, 4500]) {
      await withTimeout(bw.webContents.executeJavaScript(`window.scrollTo(0, ${y}); true`).catch(() => {}), 5000);
      await sleep(400);
    }
    const r = await withTimeout(bw.webContents.executeJavaScript(`(${extractListings.toString()})()`), 20000, null);
    if (r && !r.blocked) items = r.items || [];
  } catch {}
  const free = { ...w0, min: '', max: '' };
  const fresh = items.filter((it) => it.price != null && matches(free, it)).map((it) => ({ t: String(it.title).replace(/^nouvelle annonce\s*/i, '').slice(0, 90), p: it.price }));
  state.sold = state.sold || {};
  const prev = (state.sold[g] && state.sold[g].items) || [];
  const seenK = new Set(); const all = [];
  for (const x of [...fresh, ...prev]) { const k = x.t + '|' + x.p; if (!seenK.has(k)) { seenK.add(k); all.push(x); } }
  state.sold[g] = { items: all.slice(0, 300), at: Date.now() };
  save();
}

// Mode objet seul : bien en dessous de la cote = presque toujours un accessoire, une pièce ou une arnaque
const belowCote = (w, it, c) => !!(w.strict && c && it.price != null && it.price < c.med * 0.4);
async function checkCote(id) {
  const w0 = state.watches.find((x) => x.id === id); if (!w0) return;
  const url = rewriteUrl(w0.url, '', '', '');
  const key = 'cote:' + id;
  let items = [];
  try {
    const bw = getWorker(key, url);
    await Promise.race([bw.loadURL(url).catch(() => {}), sleep(30000)]);
    await sleep(2500 + Math.random() * 1500);
    for (const y of [700, 1400, 2100, 2800]) {
      await withTimeout(bw.webContents.executeJavaScript(`window.scrollTo(0, ${y}); true`).catch(() => {}), 5000);
      await sleep(450);
    }
    const r = await withTimeout(bw.webContents.executeJavaScript(`(${extractListings.toString()})()`), 20000, null);
    if (r && !r.blocked) items = r.items || [];
  } catch {}
  const bw = workers.get(key); if (bw && !bw.isDestroyed()) bw.destroy(); workers.delete(key);
  const w = state.watches.find((x) => x.id === id); if (!w) return;
  const free = { ...w, min: '', max: '' };
  const fresh = items.filter((it) => it.price != null && matches(free, it)).map((it) => ({ t: String(it.title).slice(0, 90), p: it.price }));
  // on cumule les relevés successifs (jusqu'à 300 annonces) pour une cote de plus en plus juste
  const prev = (w.cote && w.cote.items) || [];
  const seenK = new Set(); const all = [];
  for (const x of [...fresh, ...prev]) { const k = x.t + '|' + x.p; if (!seenK.has(k)) { seenK.add(k); all.push(x); } }
  w.cote = { items: all.slice(0, 300), at: Date.now() };
  save();
}

// ---------- Vérification ----------
async function check(id, manual = false) {
  let w = state.watches.find((x) => x.id === id);
  if (!w || (!w.active && !manual)) return;
  if (/facebook\.com/.test(w.url)) { // Marketplace : une page toutes les 40 s maximum, sinon Facebook masque les résultats
    const wait = (state.lastFb || 0) + 40000 - Date.now();
    if (wait > 0) await sleep(Math.min(wait, 40000));
    state.lastFb = Date.now();
  }
  const load = async (part) => {
    try {
      const bw = getWorker(id, w.url, part);
      await Promise.race([bw.loadURL(w.url).catch(() => {}), sleep(30000)]);
      await sleep(2500 + Math.random() * 1500);
      // Leboncoin : session expirée → chaque page part sur /oauth2callback?error=login_required et Ping lisait 0 annonce.
      // On efface les cookies de connexion périmés (on garde l'anti-robot et le consentement) puis on recharge.
      if (/leboncoin\.fr\/oauth2callback/.test(bw.webContents.getURL())) {
        try {
          const ses = bw.webContents.session; const ck = await ses.cookies.get({ domain: 'leboncoin.fr' });
          for (const c of ck) if (!/datadome|didomi|euconsent|consent/i.test(c.name)) await ses.cookies.remove(`https://${c.domain.replace(/^\./, '')}${c.path || '/'}`, c.name).catch(() => {});
        } catch {}
        await Promise.race([bw.loadURL(w.url).catch(() => {}), sleep(30000)]);
        await sleep(3500);
      }
      // petit défilement pour charger les vignettes paresseuses
      for (const y of [700, 1400, 2100]) {
        await withTimeout(bw.webContents.executeJavaScript(`window.scrollTo(0, ${y}); true`).catch(() => {}), 5000);
        await sleep(450);
      }
      const r = await withTimeout(bw.webContents.executeJavaScript(`(${extractListings.toString()})()`), 20000, null);
      if (!r) throw new Error('La page ne répond pas');
      return r;
    } catch (e) { return { items: [], blocked: false, error: String(e.message || e) }; }
  };
  let result = await load();
  // Marketplace vide ou qui demande une connexion : on essaie l'autre session (connectée ↔ anonyme) et on garde celle qui marche
  if (/facebook\.com/.test(w.url) && !result.items.length) {
    const other = state.fbMode === 'anon' ? PART : FB_PART;
    const r2 = await load(other);
    if (r2.items.length) { result = r2; state.fbMode = other === FB_PART ? 'anon' : 'login'; }
  }

  w = state.watches.find((x) => x.id === id);
  if (!w) return;
  // Après une pause, une veille du Mac ou une coupure (> 30 min sans vérifier) : on ne déverse pas tout
  // ce qui a été publié entre-temps, on mémorise et on repart à zéro
  if (w.lastCheck && Date.now() - w.lastCheck > 30 * 60000) w.primed = false;
  w.lastCheck = Date.now();

  if (result.blocked && !result.items.length) {
    w.status = 'blocked';
    if (!w.blockedNotified) {
      notify({ title: '⚠️ Ping en pause : ' + w.name, message: 'Le site demande une vérification ou une connexion. Clique pour la faire dans Ping.', url: w.url, inApp: true });
      w.blockedNotified = true;
    }
    save();
    if (w.active) scheduleNext(w, 3);
    return;
  }
  if (result.error || !result.items.length) {
    w.status = result.error ? 'error' : 'empty';
    w.statusMsg = result.error || 'Aucune annonce lue sur la page';
    save();
    if (w.active) scheduleNext(w, 1.5);
    return;
  }

  w.status = 'ok'; w.statusMsg = ''; w.blockedNotified = false;
  // Sur batterie : la cote n'est relevée que si elle manque, son rafraîchissement attend le chargeur
  if (!w.cote || (!onBattery() && Date.now() - w.cote.at > COTE_EVERY)) enqueue(() => checkCote(w.id), 'cote:' + w.id);
  if (w.cat !== 'voitures') { const g = w.group || w.id; const sd = (state.sold || {})[g]; if (!sd || (!onBattery() && Date.now() - sd.at > SOLD_EVERY)) enqueue(() => checkSold(g), 'sold:' + g); }
  const seen = new Set(w.seen || []);
  // Boutiques neuves (Joybuy) : une baisse de prix d'au moins 10 % sur un produit déjà vu compte comme nouveauté (vente flash)
  const px = w.px || {}; const drops = [];
  for (const it of result.items) {
    if (it.site !== 'Joybuy' || it.price == null) continue;
    const old = px[it.id];
    if (seen.has(it.id) && old && it.price <= old * 0.9) { drops.push({ ...it, title: `${it.title} (baisse : ${old} € → ${it.price} €)` }); }
    px[it.id] = it.price;
  }
  if (Object.keys(px).length) { const k = Object.keys(px); w.px = k.length > 600 ? Object.fromEntries(k.slice(-500).map((x) => [x, px[x]])) : px; }
  let fresh = result.items.filter((it) => !seen.has(it.id)).concat(drops);
  if (w.site === 'Marketplace') {
    // Faux sur Marketplace : prix appât (1 €, 5 €…) sur de l'électronique, et la même annonce republiée sous un autre numéro
    const dup = state.fbDup || (state.fbDup = {}); const now = Date.now();
    for (const k of Object.keys(dup)) if (now - dup[k].t > 48 * 3600e3) delete dup[k];
    fresh = fresh.filter((it) => {
      if (it.price != null && it.price < 10 && DETAIL_CATS.has(w.cat)) return false;
      const k = String(it.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '') + '|' + it.price;
      const prev = dup[k];
      if (prev && prev.id !== it.id) { prev.t = now; return false; }
      dup[k] = { id: it.id, t: now };
      return true;
    });
  }
  result.items.forEach((it) => seen.add(it.id));
  w.seen = [...seen].slice(-MAX_SEEN);
  let hits = w.primed ? fresh.filter((it) => { const c = coteForItem(w, it.title, it); return matches(w, it) && (w.repair ? !!c : w.nego ? !!(c && c.src === 'ref' && !c.vague && it.price >= c.med * 0.6 && it.price <= c.med * 1.25) : !belowCote(w, it, c) && dealOk(w, it, c)); }) : [];
  if (w.nego && hits.length) hits = await verifyNego(w, hits); // 💬 vendeur qui va céder : offre calculée
  else if (w.repair && hits.length) hits = await verifyRepair(w, hits); // mode À réparer : on lit la panne, on chiffre la réparation
  else if (w.minDeal && hits.length) hits = await verifyPepites(w, hits); // on lit la description avant d'alerter
  else if (hits.length && (DETAIL_CATS.has(w.cat) || w.site === 'Marketplace')) hits = await checkDetails(w, hits);
  if (w.site === 'Marketplace' && hits.length) hits = hits.filter((it) => !it.risk); // Marketplace : on coupe net les annonces suspectes // PC, consoles, téléphones : on écarte les objets en panne et on récupère la config
  // Pas plus de 8 annonces par heure et par recherche : au-delà la recherche est trop large, on garde les plus récentes
  const hour = Date.now() - 3600e3;
  w.recent = (w.recent || []).filter((t) => t > hour);
  if (hits.length && w.recent.length + hits.length > 8) hits = hits.slice(0, Math.max(0, 8 - w.recent.length));
  hits.forEach(() => w.recent.push(Date.now()));
  w.primed = true; // premier passage : mémorise l'existant sans notifier
  w.count = (w.count || 0) + hits.length;

  const stamped = hits.map((h) => { const c = coteForItem(w, h.title + (h.specs ? ' ' + h.specs.replace(/·/g, ' ') : ''), h); return { ...h, watchId: w.id, watchName: w.name, cat: w.cat, pepite: !!w.minDeal, at: Date.now(), verdict: h.risk ? 'arnaque' : (verdictOf(h.price, c, h.site) || {}).v || null, verdictTxt: h.risk ? `⚠️ Méfiance : ${h.risk}. Paie uniquement via la plateforme.` : [(verdictOf(h.price, c, h.site) || {}).txt, h.hint].filter(Boolean).join(' · '), risk: h.risk || '', hint: h.hint || '', refLabel: c && c.label || '', cote: c ? c.med : null, coteN: c ? c.n : 0, coteSrc: c ? c.src : null, fiable: c ? c.fiable : false, marge: c && h.price != null ? Math.round(c.med * 0.92 - buyCost(h.price, h.site)) : null, ...(h.repair ? { verdict: 'repair', repair: h.repair, marge: h.repair.mDiy, verdictTxt: `🔧 Réparable : ${h.repair.label} · pièce ~${h.repair.diy} € si tu répares, ~${h.repair.pro} € chez un réparateur · ${h.repair.model} revendu ~${h.repair.ref} € · marge ~+${h.repair.mDiy} € (${h.repair.mPro >= 0 ? '+' : ''}${h.repair.mPro} € avec réparateur)` } : {}), ...(h.nego ? { verdict: 'nego', nego: h.nego, marge: h.nego.marge, verdictTxt: `💬 NÉGOCIABLE (${h.nego.sig}) : propose ${h.nego.offer} € (−${h.nego.pct} %), monte jusqu’à ${h.nego.plafond} € max · ${h.nego.label} revendu ~${h.nego.cote} € → marge ~+${h.nego.marge} € si accepté · message : « Bonjour, toujours dispo ? Je peux venir aujourd’hui, je vous propose ${h.nego.offer} €. »` } : {}), ...(w.priceTarget && !h.risk && h.price != null && h.price <= w.priceTarget ? { verdict: 'top', verdictTxt: `🎯 Dans ton budget (≤ ${w.priceTarget} €)${c ? ` · revente ~${c.med} €, marge ~+${Math.round(c.med * 0.92 - buyCost(h.price, h.site))} €` : ''} · vérifie qu'elle s'allume et qu'elle n'est pas bannie` } : {}) }; });
  // Refonte : chaque proposition reçoit un thème et une note sur 100 (identiques sur l'ordinateur et le téléphone)
  for (const h of stamped) { h.theme = themeOfWatch(w); h.score = scoreHit(h); }
  state.hits = keepFavs([...stamped, ...state.hits]);
  state.unread += stamped.length;
  save();

  // 2 alertes détaillées max par passage, le reste en une seule alerte groupée ;
  // au-delà du budget du jour, une alerte groupée seulement (le quota ntfy est limité)
  const budget = state.ntfyToken ? 1500 : DAILY_ALERT_BUDGET; // abonnement : 2 500 messages/jour, on garde de la marge pour l'état
  const overBudget = state.alertDay === today() && (state.alertCount || 0) >= budget;
  const solo = overBudget ? [] : stamped.slice(0, state.ntfyToken ? MAX_NOTIF_PER_CYCLE : 2); // abonnement : jusqu'à 6 alertes détaillées par passage
  solo.forEach((h) => notify({
    title: `${h.verdict === 'nego' ? '💬' : h.verdict === 'repair' ? '🔧' : h.verdict === 'top' ? '💎' : h.verdict === 'arnaque' ? '⚠️' : '🔔'} ${h.price != null ? h.price.toLocaleString('fr-FR') + ' € · ' : ''}${w.minDeal && !w.name.startsWith('💎') ? '💎 ' : ''}${w.name}`,
    message: `${h.title}\n${h.site}${h.specs ? ' · ' + h.specs : ''}${coteLine(h.price, h.cote, h)}${h.verdictTxt ? '\n' + h.verdictTxt : ''}\n#${h.score} ${h.theme}`,
    url: h.url, img: h.img, pepite: !!w.minDeal,
  }));
  const rest = stamped.slice(solo.length);
  if (rest.length) notify({
    title: `🔔 ${rest.length} autre(s) annonce(s) · ${w.name}`,
    message: rest.slice(0, 4).map((h) => `${h.price != null ? h.price.toLocaleString('fr-FR') + ' €' : '?'} · ${h.title}`).join('\n'),
    url: rest[0].url, img: rest[0].img, pepite: !!w.minDeal,
  });
  if (w.active) scheduleNext(w);
}

// Variantes d'écriture d'un même produit (« ps5 » = « PlayStation 5 » = « Play 5 »…)
const SYNONYMS = [
  ['ps5', 'playstation5', 'play5', 'playstationfive', 'sonyps5'],
  ['ps4', 'playstation4', 'play4'],
  ['xboxseriesx', 'xboxseriex', 'seriesx', 'seriex', 'xsx'],
  ['xboxseriess', 'xboxseries', 'seriess', 'xss'],
  ['switch', 'nintendoswitch'],
  ['switcholed', 'switcholed', 'oled'],
];
function expandKw(list) {
  const out = new Set(list);
  for (const k of list) for (const g of SYNONYMS) if (g.includes(k)) g.forEach((x) => out.add(x));
  return [...out];
}
const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
function keywordsOf(w) {
  if (w.include) return w.include;
  try { const u = new URL(w.url); return u.searchParams.get('text') || u.searchParams.get('query') || u.searchParams.get('search_text') || u.searchParams.get('_nkw') || ''; } catch { return ''; }
}
// Mode « uniquement l'objet » : écarte les accessoires / jeux vendus seuls (FR, EN, ES, IT)
const ACC = new Set(['bouton','boutons','coque','coques','chargeur','vitre','pile','embout','embouts','brosse','filtre','tete','tuyau','accessoire','pieces','piece','carcasse','nappe','speicherplatz','portal','festplatte','disco','volante','lenkrad','thrustmaster','metalbox','blister','mannete','manete','manetta','speicherkarte','speicher','storage','expansion','seagate','ssd','memoire','caja','scatola','doos','karton','vacia','vuota','vide','leer','empty','box','emballage','carton','manette','manettes','controller','controllers','mando','mandos','controllo','dualsense','dualshock','coque','housse','funda','etui','case','cover','skin','skins','sticker','stickers','protection','chargeur','charger','cable','cables','support','socle','dock','casque','headset','volant','jeu','jeux','game','games','gioco','giochi','juego','juegos','boite','grip','grips','joystick','pochette','sacoche','ventilateur','telecommande','remote','camera','facade','plaque','piece','pieces','carte','disque','batterie','accessoire','accessoires','adaptateur','adapter','clavier','souris','keyboard','mouse','hub','cle','convertisseur','station','refroidisseur','cooler','stand','sac','valise','malette']);
const words = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9]+/).filter(Boolean);
const NOT_SALE = new Set(['chercher','cherchons','cherch','recherchons','achat','acheter','procurando','procuro','busca','buscando','suchen','rechercher','recherchons','rachetons','recherche','recherches','cherche','cherchons','achete','achetons','achat','rachete','rachat','echange','echanges','troc','wanted','busco','cerco','suche','sucht','search','searching','looking','compro','scambio','cambio','tausch','nettoyage','reparation','depannage','location','loue']);
// Jeux vendus seuls : mot "jeu" n'importe où, ou nom de jeu connu, sans indice de console
const GAME_WORDS = new Set(['jeu','jeux','game','games','videojuego','videojuegos','videogioco','videogiochi','videogame','videogames','videojeu','videojeux','jogo','juegos','spel','spellen','jogo','jogos','gra','gry','gioco','giochi','juego','juegos','spiel','spiele','cartouche','pegi','steelbook','goty','remastered','remaster','dlc','collectible','collector','figurine','figure','amiibo','artbook','poster','shockbox','funko']);
const GAME_TITLES = ['dead island','dredge','ultimate edition','deluxe edition','gold edition','game of the year','complete edition','definitive edition','collector','fifa','fc 24','fc 25','fc 26','fc 27','ea sports','gta','grand theft auto','call of duty','black ops','modern warfare','warzone','spider man','spiderman','god of war','gran turismo','hogwarts','elden ring','assassin','ratchet','horizon','last of us','resident evil','mortal kombat','nba 2k','2k25','2k26','minecraft','zelda','mario','pokemon','sonic','crash bandicoot','ghost of tsushima','demon s souls','returnal','f1 2','f1 24','f1 25','battlefield','cyberpunk','red dead','diablo','final fantasy','street fighter','tekken','lego','just dance','sims','need for speed','forza','halo','starfield','astro bot','it takes two','split fiction','dragon ball','naruto','one piece','star wars','avatar','far cry','watch dogs','uncharted','death stranding','stellar blade','wukong','metal gear','silent hill','the crew','tomb raider','batman','hitman','dead space','dying light','sekiro','bloodborne','destiny','overwatch','rocket league','fortnite','valhalla','mirage','shadows','madden','ufc','wwe','pga','nhl','rayman','kingdom hearts','persona','yakuza','like a dragon','monster hunter','devil may cry','alan wake','lies of p','atomic heart','hollow knight','jedi','outlaws'];
const CONSOLE_HINT = /\b(console|konsole|consola|slim|pro|digital|digitale|standard|lecteur|bundle|pack|\d+\s?(go|gb|to|tb)|1to|2to|825)\b/;
function isGame(title, keywords = []) {
  const ws = words(title); const flat = ' ' + ws.join(' ') + ' ';
  if (!/ console /.test(flat) && / (games? bundle|jeux lot|lot (de )?(\d+ )?jeux|\d+ (games|jeux|giochi|juegos|spiele)) /.test(flat)) return true; // lot de jeux seuls
  if (CONSOLE_HINT.test(flat)) return false; // « PS5 Slim + FIFA » = une console, on garde
  const startsWithKw = keywords.some((k) => { const kw = words(k).join(' '); return kw && flat.startsWith(' ' + kw + ' '); });
  if (startsWithKw && /\+|\bavec\b|\bwith\b|\bcon\b|\bmit\b/i.test(title)) return false; // « PS5 + 2 manettes + 3 jeux » = lot console
  if (ws.some((x) => GAME_WORDS.has(x))) return true;
  // « Xbox One Xbox Series X », « PS4 / PS5 » : étiquette de compatibilité d'un jeu, pas une console
  if (/ xbox one /.test(flat) && / series /.test(flat)) return true;
  if (/ (ps4|playstation 4) /.test(flat) && / (ps5|playstation 5) /.test(flat)) return true;
  return GAME_TITLES.some((g) => flat.includes(' ' + g + ' ') || flat.includes(' ' + g.replace(/ /g, '') + ' '));
}
const SALE_PREFIX = /^\s*(vends?|vente|a vendre|à vendre|vendo|verkaufe|for sale|selling)\b[\s:,-]*/i;
function bundleWithKw(title, keywords) { // « PS5 avec sa manette », « PS5 + 2 jeux »
  const t = title.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return keywords.some((k) => { const kw = words(k).join('\\W*'); return kw && new RegExp(kw + '\\W*(avec|with|con|mit|\\+|et\\s+\\d)').test(t); });
}
function isAccessory(title, keywords) {
  title = String(title || '').replace(SALE_PREFIX, '');
  if (bundleWithKw(title, keywords) && !NOT_SALE.has(words(title)[0])) return false;
  const ws = words(title);
  if (isGame(title, keywords)) return true;
  // Accessoire cité n'importe où (« HyperX Cloud III Casque … PS5 ») quand rien n'indique une console
  const flatAll = ' ' + ws.join(' ') + ' ';
  const startsWithKw = keywords.some((k) => { const kw = words(k).join(' '); return kw && flatAll.startsWith(' ' + kw + ' '); });
  if (!CONSOLE_HINT.test(flatAll) && !startsWithKw && ws.some((x) => ACC.has(x))) return true;
  if (NOT_SALE.has(ws[0]) || (['je', 'j', 'on', 'nous'].includes(ws[0]) && NOT_SALE.has(ws[1])) || / (contre|echange|troc|scambio|cambio|tausch|nettoyage|reparation) /.test(' ' + ws.join(' ') + ' ')) return true; // « Recherche PS5 », « PS5 contre PC »
  if (ws.slice(0, 2).some((x) => ACC.has(x))) return true; // « Manette PS5 », « Funda rígida… »
  const flat = ' ' + ws.join(' ') + ' ';
  return keywords.some((k) => { const kw = words(k).join(' '); return kw && new RegExp(` (pour|para|for|per|compatible) (la |el |le |the |une |un )?${kw} `).test(flat); });
}
// Arnaque « vendu en photo » : l'annonce montre une PS5 (ou autre) mais on n'achète qu'une photo de l'objet
const PHOTO_SCAM = /\b(?:uniquement|seulement|juste|que|simplement)\s+(?:en\s+|une\s+|la\s+|le\s+)?(?:photo|image|impression|fichier)s?\b|\b(?:photo|image)s?\s+(?:uniquement|seulement|num[ée]rique|imprim[ée]e?|[àa]\s+imprimer|haute\s+r[ée]solution|hd)\b|\bvends?\s+(?:une\s+|la\s+)?(?:photo|image)\b|\bc.?est\s+(?:une|la|juste\s+une)\s+(?:photo|image)\b|\b(?:photo|image)s?\s+(?:de\s+|d.)(?:la\s+|une\s+|l.)?[a-z0-9]+(?:\s+[a-z0-9]+)?\s+(?:uniquement|seulement)\b|\bpas\s+(?:la|de)\s+(?:console|ps5|xbox|switch|vraie)\b|\bnft\b/i;
const GAME_RX = /\b(?:mario|zelda|pokemon|metroid|dead or alive|xenoblade|fire emblem|kirby|splatoon|animal crossing|smash|donkey kong|sonic|fifa|fc ?2\d|minecraft|luigi|yoshi|bayonetta|persona|final fantasy|monster hunter|collector|steelbook|edition limitee|gta|call of duty|spiderman|spider man|god of war|horizon|gran turismo|the last of us|hogwarts|elden ring|assassin|just dance|lego \w+|crash|spyro|rayman|cartouche|jeu|jeux)\b/;
const CONSOLE_WORD = /\b(?:console|consoles|pack|bundle|avec|plus|manettes?|joy ?cons?|dock|complete|complet|v1|v2|oled|lite|carton|boite d origine|\+)\b|\+/;
function matches(w, it) {
  if (PHOTO_SCAM.test(it.title || '') || FB_BAIT.test(it.title || '')) return false;
  if (w.min !== '' && w.min != null && it.price != null && it.price < +w.min) return false;
  if (w.max !== '' && w.max != null && it.price != null && it.price > +w.max) return false;
  const t = norm(it.title);
  const list = (s) => String(s || '').split(',').map(norm).filter(Boolean);
  if (list(w.exclude).some((x) => t.includes(x))) return false;
  const kwsRaw = String(keywordsOf(w)).split(',').map((x) => x.trim()).filter(Boolean);
  const kwsAll = [...kwsRaw, ...(kwsRaw.some((k) => norm(k) === 'ps5') ? ['playstation 5', 'play 5', 'ps 5'] : []), ...(kwsRaw.some((k) => norm(k) === 'ps4') ? ['playstation 4', 'play 4'] : [])];
  if (w.strict && isAccessory(it.title, kwsAll)) return false;
  if (/\$\s?US|\bUSD\b|\bUS\$/i.test(it.title || '')) return false; // annonce à l'étranger (Marketplace)
  // objet seul : on écarte aussi les objets en panne ou bloqués (iCloud, écran fissuré…), où qu'apparaisse le mot
  if (w.strict && !w.repair && / (icloud|bloque|bloquee|verrouille|fissure|fissuree|casse|cassee|panne|hs|defectueux|defectueuse|pour pieces|a reparer) /.test(' ' + words(it.title).join(' ') + ' ')) return false;
  if (w.strict && it.price != null && it.price <= 1) return false; // prix symbolique (échange, recherche)
  // Consoles : un titre « Nintendo Switch Metroid Dread » est un jeu, pas une console (sauf s'il parle de console, pack, manette…)
  if (w.strict && w.cat === 'consoles' && GAME_RX.test(norm(it.title)) && !CONSOLE_WORD.test(norm(it.title))) return false;
  // Recherches « console à petit prix » (Switch 1 à 70 €…) : le titre doit parler de la console, sinon c'est un jeu vendu au même prix
  if (w.priceTarget && w.cat === 'consoles' && !/\b(?:console|oled|lite|v1|v2|hac|pack|bundle|joy ?cons?|dock|boite d origine|complete|complet|manettes?|en boite|nue|seule)\b/.test(words(it.title).join(' '))) return false;
  if (w.strict && w.cat === 'consoles' && /\b(?:edition|physique|vf|pal|remaster|remastered|deluxe|collection|museum|definitive|goty|chronicles|saga|trilogy|trilogie)\b/.test(words(it.title).join(' ')) && !/\b(?:console|oled|lite|pack|bundle)\b/.test(words(it.title).join(' '))) return false;
  // Prix plancher : une console (ou tout objet cherché) vendue à moins du quart du budget max, c'est presque toujours
  // un jeu, une boîte vide ou un accessoire. Ex. budget 300 € : on ignore ce qui est sous 75 €.
  if (w.strict && (w.min === '' || w.min == null) && +w.max > 0 && it.price != null && it.price < +w.max * 0.25) return false;
  if (w.nego) return true; // 💬 : le mot « urgent » est souvent dans la description, pas dans le titre
  const incl = expandKw(list(keywordsOf(w)));
  return !incl.length || incl.some((x) => t.includes(x)); // l'annonce doit contenir un des mots-clés (ou une variante)
}

function coteLine(price, cote, h = {}) {
  if (!cote || price == null) return '';
  const d = Math.round(((price - cote) / cote) * 100);
  const m = h.marge != null ? ` · marge ~${h.marge > 0 ? '+' : ''}${h.marge.toLocaleString('fr-FR')} €` : '';
  const src = h.coteSrc === 'ref' ? `cote de référence ${h.refLabel || ''}`.trim() : h.coteSrc === 'ventes' ? `${h.coteN} ventes eBay` : `${h.coteN || ''} annonces`;
  return `\nCote ~${cote.toLocaleString('fr-FR')} € · ${d > 0 ? '+' : ''}${d} %${m} (${src}${h.fiable || h.coteSrc === 'ref' ? '' : ', modèle non reconnu : indicatif'})`;
}

// ---------- Envoi vers le téléphone (ntfy) ----------
// ntfy.sh gratuit limite le nombre de messages par jour et par connexion. Ping économise :
// alertes regroupées, état envoyé seulement s'il change ou toutes les 30 min, et pause propre si la limite est atteinte.
const DAILY_ALERT_BUDGET = 120;
let ntfyBlockedUntil = 0, missedWhileBlocked = 0;
const today = () => new Date().toISOString().slice(0, 10);
// Compteur : messages envoyés aujourd'hui (compté par Ping) et, avec un compte ntfy, le compteur officiel
function countSent() {
  if (state.sentDay !== today()) { state.sentDay = today(); state.sentCount = 0; }
  state.sentCount = (state.sentCount || 0) + 1;
}
let usageTimer = null;
async function refreshUsage() {
  if (!state.ntfyToken) { state.ntfyUsage = null; return; }
  try {
    const r = await fetch('https://ntfy.sh/v1/account', { headers: { Authorization: 'Bearer ' + state.ntfyToken } });
    if (!r.ok) return;
    const j = await r.json();
    if (j && j.stats && j.limits) {
      state.ntfyUsage = { used: j.stats.messages || 0, limit: j.limits.messages || 0, plan: (j.tier && j.tier.name) || '', at: Date.now() };
      broadcast();
    }
  } catch {}
}
const usageNow = () => state.ntfyUsage && Date.now() - state.ntfyUsage.at < 3600000
  ? { used: state.ntfyUsage.used, limit: state.ntfyUsage.limit, src: 'ntfy' }
  : { used: state.sentDay === today() ? state.sentCount || 0 : 0, limit: state.ntfyToken ? 2500 : 250, src: 'ping' };
function ntfyPost(url, body, isAlert = false) {
  if (Date.now() < ntfyBlockedUntil) { if (isAlert) missedWhileBlocked++; return Promise.resolve(false); }
  if (isAlert) {
    if (state.alertDay !== today()) { state.alertDay = today(); state.alertCount = 0; }
    state.alertCount = (state.alertCount || 0) + 1;
  }
  countSent();
  const headers = state.ntfyToken ? { Authorization: 'Bearer ' + state.ntfyToken } : {}; // abonnement ntfy : les messages comptent sur le compte, plus sur la connexion
  return fetch(url, { method: 'POST', body, headers }).then((r) => {
    if (r.status === 429) {
      ntfyBlockedUntil = Date.now() + 30 * 60000; if (isAlert) missedWhileBlocked++;
      broadcast(); return false;
    }
    if (missedWhileBlocked && r.ok) {
      const n = missedWhileBlocked; missedWhileBlocked = 0;
      fetch(NTFY, { method: 'POST', headers, body: JSON.stringify({ topic: state.ntfyTopic, title: `🔔 ${n} annonce(s) pendant la pause`, message: 'L’envoi vers le téléphone était en pause (limite du jour atteinte). Ouvre Ping pour les voir.', priority: 4, tags: ['bell'] }) }).catch(() => {});
    }
    return r.ok;
  }).catch(() => false);
}
const ntfyBlocked = () => Date.now() < ntfyBlockedUntil;

// ---------- Notifications : Mac + téléphone (ntfy) ----------
// Mode silencieux : les alertes arrivent quand même, mais sans son ni vibration, jusqu'à l'heure choisie
const quiet = () => (state.quietUntil || 0) > Date.now();
function notify({ title, message, url, img, inApp, pepite }) {
  const q = quiet();
  if (state.desktopNotif !== false && Notification.isSupported()) {
    const n = new Notification({ title, body: message, silent: q || state.soundOn === false, sound: IS_MAC && !q && state.soundOn !== false ? 'Glass' : undefined });
    n.on('click', () => { if (inApp) openBrowser(url); else if (/^https:\/\//.test(url)) shell.openExternal(url); });
    n.show();
  }
  if (state.ntfyTopic) {
    // Pépites : priorité maximale (son + vibration longue + bandeau même en Ne pas déranger selon réglages). Alertes normales : haute.
    const body = { topic: state.ntfyTopic, title, message, click: url, priority: q ? 1 : pepite ? 5 : 4, tags: [pepite ? 'gem' : 'bell'].concat(q ? ['zzz'] : []) };
    if (img) body.attach = img;
    ntfyPost(NTFY, JSON.stringify(body), true);
  }
}

// ---------- Fenêtres ----------
function showMain() {
  if (mainWin && !mainWin.isDestroyed()) { mainWin.show(); mainWin.focus(); return; }
  mainWin = new BrowserWindow({
    width: 1180, height: 860, minWidth: 820, minHeight: 600, title: 'Ping',
    backgroundColor: '#0b0d12', ...(IS_MAC ? { titleBarStyle: 'hiddenInset' } : { autoHideMenuBar: true }),
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  mainWin.loadFile(path.join(__dirname, 'index.html'));
  mainWin.on('close', (e) => { if (!quitting) { e.preventDefault(); mainWin.hide(); } });
}

function openBrowser(url) {
  const win = new BrowserWindow({
    width: 1280, height: 900, title: 'Ping · Navigateur', backgroundColor: '#0b0d12', ...(IS_MAC ? { titleBarStyle: 'hiddenInset' } : { autoHideMenuBar: true }),
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), webviewTag: true },
  });
  win.loadFile(path.join(__dirname, 'browser.html'), { query: { url: url || 'https://www.leboncoin.fr' } });
}

app.on('web-contents-created', (_e, wc) => {
  // Une page (Facebook, LBC…) ne doit jamais pouvoir bloquer la fermeture de Ping
  wc.on('will-prevent-unload', (ev) => ev.preventDefault());
  if (wc.getType() === 'webview') {
    wc.setWindowOpenHandler(({ url }) => { wc.loadURL(url); return { action: 'deny' }; });
  }
});

// ---------- Actions depuis l'interface ----------
ipcMain.handle('getState', () => publicState());
// N'importe quel site d'annonces en https (pas d'adresse locale ni d'IP)
const ALLOWED_URL = /^https:\/\/(?!localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[|\d+\.\d+\.\d+\.\d+)[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i;
async function doAction(type, p, fromWeb = false) {
  const find = (id) => state.watches.find((w) => w.id === id);
  switch (type) {
    case 'addWatches': {
      const list = (Array.isArray(p) ? p : []).filter((w) => w && ALLOWED_URL.test(w.url || '')).slice(0, 8).map((w) => ({
        group: String(w.group || '').slice(0, 64) || undefined, name: String(w.name || 'Ping').slice(0, 60), site: String(w.site || '').slice(0, 20), cat: String(w.cat || 'tout'),
        url: w.url, min: w.min ?? '', max: w.max ?? '', include: String(w.include || ''), exclude: String(w.exclude || '').slice(0, 300),
        interval: Math.max(MIN_INTERVAL, +w.interval || 60), strict: !!w.strict, minDeal: Math.max(0, Math.min(80, +w.minDeal || 0)), city: String(w.city || '').slice(0, 60), repair: !!w.repair, car: !!w.car,
        id: crypto.randomUUID(), seen: [], primed: false, count: 0, status: 'pending', active: true,
      }));
      state.watches.push(...list); save(); scheduleAll(); break;
    }
    case 'toggle': { const w = find(p); if (w) { w.active = !w.active; save(); scheduleAll(); } break; }
    case 'delete': state.watches = state.watches.filter((w) => w.id !== p); save(); scheduleAll(); break;
    case 'checkNow': if (find(p)) enqueue(() => check(p, true), p); break;
    case 'pauseAll': { const any = state.watches.some((w) => w.active); state.watches.forEach((w) => (w.active = !any)); save(); scheduleAll(); break; }
    case 'refresh': pushState(); break;
    case 'installUpdate': if (!fromWeb) installUpdate(); break;
    case 'checkUpdate': if (!fromWeb) checkUpdate(true); break;
    case 'deleteHit': { const ids = new Set([].concat(p)); const before = state.hits.length; state.hits = state.hits.filter((h, i) => { const del = ids.has(h.id); if (del && i < state.unread) state.unread--; return !del; }); state.unread = Math.max(0, Math.min(state.unread, state.hits.length)); if (state.hits.length !== before) save(); break; }
    case 'clearHits': state.hits = state.hits.filter((h) => h.fav); state.unread = 0; save(); break; // les favoris restent
    case 'toggleFav': { const h = state.hits.find((x) => x.id === p); if (h) { h.fav = !h.fav; save(); } break; }
    case 'updateGroup': {
      const ids = new Set([].concat(p && p.ids || []));
      state.watches.filter((w) => ids.has(w.id)).forEach((w) => {
        if (p.exclude !== undefined) w.exclude = String(p.exclude).slice(0, 600);
        if (p.include !== undefined && String(p.include).trim()) w.include = String(p.include).slice(0, 200);
        if (p.min !== undefined) w.min = p.min; if (p.max !== undefined) w.max = p.max;
        if (p.strict !== undefined) w.strict = !!p.strict;
        if (p.minDeal !== undefined) w.minDeal = Math.max(0, Math.min(80, +p.minDeal || 0));
        w.url = rewriteUrl(w.url, String(w.include || '').split(',')[0].trim(), w.min, w.max);
        w.seen = []; w.primed = false; w.cote = null; // nouvelle base (et nouvelle cote)
      });
      scheduleAll();
      save(); break;
    }
    case 'clearUnread': if (!fromWeb) { state.unread = 0; save(); } break;
    case 'testPush': if (!fromWeb) notify({ title: '🔔 Test Ping', message: 'Si tu vois ce message, tes alertes sont prêtes.', url: 'https://ntfy.sh' }); break;
    case 'setTopic': if (!fromWeb) { state.ntfyTopic = p; save(); listenCmds(); pushState(); } break;
    case 'setDesktop': if (!fromWeb) { state.desktopNotif = !!p; save(); } break;
    case 'setSound': if (!fromWeb) { state.soundOn = !!p; save(); } break;
    case 'setQuiet': state.quietUntil = +p > 0 ? Date.now() + +p * 60000 : 0; save(); break; // minutes (0 = désactiver), possible depuis le téléphone
    case 'setEco': if (!fromWeb) { state.ecoBattery = !!p; save(); scheduleAll(); } break;
    case 'ntfyLogin': { // crée une clé d'accès sur le compte ntfy (le mot de passe n'est jamais enregistré)
      if (fromWeb) break;
      const { user, pass } = p || {};
      try {
        const r = await fetch('https://ntfy.sh/v1/account/token', { method: 'POST',
          headers: { Authorization: 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64'), 'Content-Type': 'application/json' },
          body: JSON.stringify({ label: 'Ping (' + os.hostname().slice(0, 20) + ')', expires: 0 }) });
        if (r.status === 401) return { ok: false, err: 'Identifiant ou mot de passe incorrect' };
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.token) return { ok: false, err: 'ntfy a refusé (' + r.status + ')' };
        state.ntfyToken = j.token; ntfyBlockedUntil = 0; save(); pushState(); refreshUsage();
        return { ok: true };
      } catch { return { ok: false, err: 'Pas de connexion à ntfy' }; }
    }
    case 'setNtfyToken': if (!fromWeb) { state.ntfyToken = String(p || '').trim().slice(0, 80); ntfyBlockedUntil = 0; save(); pushState(); } break;
    case 'openBrowser': if (!fromWeb) openBrowser(p); break;
    case 'openExternal': if (!fromWeb && /^https:\/\//.test(p)) shell.openExternal(p); break;
  }
  return true;
}
ipcMain.handle('action', async (_e, type, p) => doAction(type, p));

// Met à jour la recherche et les prix directement dans l'adresse du site
function rewriteUrl(url, q, min, max) {
  try {
    const u = new URL(url); const set = (k, v) => (v !== '' && v != null ? u.searchParams.set(k, v) : u.searchParams.delete(k));
    if (/leboncoin/.test(u.host)) { if (q) set('text', q); set('price', min || max ? `${min || 'min'}-${max || 'max'}` : ''); }
    else if (/facebook/.test(u.host)) { if (q) set('query', q); set('minPrice', min); set('maxPrice', max); }
    else if (/vinted/.test(u.host)) { if (q) set('search_text', q); set('price_from', min); set('price_to', max); }
    else if (/joybuy/.test(u.host)) { if (q) set('k', q); }
    else if (/ebay/.test(u.host)) { if (q) set('_nkw', q); set('_udlo', min); set('_udhi', max); }
    return u.toString();
  } catch { return url; }
}

// ---------- Mise à jour automatique (depuis les versions publiées sur GitHub) ----------
const RELEASES = 'https://api.github.com/repos/mounirzayn/ping/releases/latest';
async function checkUpdate(force) {
  if (!BUILD.tag || (!force && onBattery())) return; // auto : seulement sur secteur ; bouton « Rechercher » : toujours
  try {
    const j = await (await fetch(RELEASES, { headers: { 'User-Agent': 'Ping', Accept: 'application/vnd.github+json' } })).json();
    if (j.tag_name && j.tag_name > BUILD.tag) {
      const fresh = !state.update || state.update.tag !== j.tag_name;
      state.update = { tag: j.tag_name, status: 'ready' }; save();
      if (fresh && Notification.isSupported()) {
        const n = new Notification({ title: 'Mise à jour de Ping disponible', body: 'Clique pour l\'installer (30 secondes).' });
        n.on('click', () => { showMain(); installUpdate(); }); n.show();
      }
    } else if (state.update) { delete state.update; save(); }
  } catch {}
}
async function installUpdate() {
  if (!state.update || state.update.status === 'installing') return;
  state.update.status = 'installing'; save();
  try {
    const isMac = process.platform === 'darwin';
    const asset = isMac ? 'Ping-Mac.zip' : 'Ping-Windows-Setup.exe';
    const buf = Buffer.from(await (await fetch(`https://github.com/mounirzayn/ping/releases/download/${state.update.tag}/${asset}`)).arrayBuffer());
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ping-maj-'));
    const file = path.join(dir, asset);
    fs.writeFileSync(file, buf);
    if (isMac) {
      await new Promise((ok, ko) => execFile('ditto', ['-x', '-k', file, dir], (e) => (e ? ko(e) : ok())));
      const newApp = path.join(dir, 'Ping-Mac', 'Ping.app');
      const cur = process.execPath.replace(/\/Contents\/MacOS\/.*$/, ''); // …/Ping.app
      const target = /\.app$/.test(cur) ? cur : '/Applications/Ping.app';
      const sh = `while kill -0 ${process.pid} 2>/dev/null; do sleep 0.3; done; rm -rf "${target}"; ditto "${newApp}" "${target}"; xattr -cr "${target}"; codesign --force --deep --sign - "${target}" >/dev/null 2>&1; open "${target}"`;
      spawn('/bin/sh', ['-c', sh], { detached: true, stdio: 'ignore' }).unref();
    } else {
      // installeur Windows : attend la fermeture de Ping, installe en silence, puis relance Ping
      spawn('cmd.exe', ['/c', `ping -n 4 127.0.0.1 >nul & "${file}" /S --force-run`], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    }
    quitting = true;
    try { fs.writeFileSync(dataFile, JSON.stringify({ ...state, update: undefined })); } catch {}
    for (const bw of workers.values()) { try { if (!bw.isDestroyed()) bw.destroy(); } catch {} }
    app.exit(0); // fermeture forcée : aucune page ne peut bloquer la mise à jour
  } catch (e) {
    state.update.status = 'error'; state.update.err = String(e.message || e); save();
  }
}

// ---------- Synchro avec l'espace web (via ntfy, sans serveur) ----------
// Le Mac publie un résumé de ses pings sur <canal>-etat et écoute les commandes sur <canal>-cmd.
let lastSig = '', stateTimer = null, cmdAbort = null;
function compactState(withUrl = true) {
  const u = usageNow();
  return { v: 1, at: Date.now(), nu: [u.used, u.limit], w: state.watches.map((w) => ({
    id: w.id, n: w.name, s: w.site, c: w.cat, mi: w.min, ma: w.max, i: w.interval, a: w.active ? 1 : 0,
    st: w.status, ct: w.count || 0, lc: w.lastCheck || 0, co: (coteForWatch(w) || {}).med || 0, ...(withUrl ? { u: w.url } : {}),
  })) };
}
function maybePushState() {
  // n'envoie que sur un vrai changement (économise le quota ntfy)
  const sig = JSON.stringify(state.watches.map((w) => [w.id, w.name, w.active, w.min, w.max, w.interval, w.site, w.status === 'blocked']));
  if (sig === lastSig) return;
  lastSig = sig; needUrls = true;
  clearTimeout(stateTimer);
  stateTimer = setTimeout(pushState, 4000);
}
let lastPush = 0, needUrls = true, lastUrlPush = 0;
function pushState() {
  if (!state.ntfyTopic) return;
  if (Date.now() - lastPush < 60000) { clearTimeout(stateTimer); stateTimer = setTimeout(pushState, 60000); return; } // 1 envoi par minute max
  lastPush = Date.now();
  // ntfy limite un message à 4 Ko : au-delà il devient une pièce jointe illisible pour le téléphone.
  // Avec beaucoup de recherches on découpe donc l'état en plusieurs messages (le site les réassemble).
  // les liens des recherches ne partent que si quelque chose a changé (ou toutes les 6 h) : un seul petit message le reste du temps
  const withUrls = needUrls || Date.now() - lastUrlPush > 6 * 3600000;
  if (withUrls) { needUrls = false; lastUrlPush = Date.now(); }
  const full = compactState(withUrls), MAX = 3800;
  const parts = []; let cur = [];
  const size = (w) => JSON.stringify({ v: 2, at: full.at, k: 99, n: 99, w }).length;
  for (const w of full.w) {
    if (size([...cur, w]) > MAX) {
      if (size([w]) > MAX) delete w.u; // lien trop long : le site le montrera sans le bouton
      if (cur.length) { parts.push(cur); cur = []; }
    }
    cur.push(w);
  }
  parts.push(cur);
  parts.forEach((w, k) => ntfyPost(NTFY + state.ntfyTopic + '-etat', JSON.stringify({ v: 2, at: full.at, k, n: parts.length, w })));
}
async function listenCmds() {
  if (cmdAbort) cmdAbort.abort();
  const topic = state.ntfyTopic; if (!topic) return;
  const ac = new AbortController(); cmdAbort = ac;
  try {
    const since = state.lastCmdId || '10m';
    const res = await fetch(`${NTFY}${topic}-cmd/json?since=${since}`, { signal: ac.signal });
    const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        try {
          const m = JSON.parse(line);
          if (m.event !== 'message') continue;
          state.lastCmdId = m.id;
          const c = JSON.parse(m.message);
          if (c && c.cmd && Date.now() / 1000 - m.time < 3600) doAction(c.cmd, c.p, true);
        } catch {}
      }
    }
  } catch { if (ac.signal.aborted) return; }
  if (cmdAbort === ac) setTimeout(listenCmds, 5000);
}

// ---------- Barre des menus ----------
function buildTray() {
  let img;
  if (IS_MAC) { img = nativeImage.createFromPath(path.join(__dirname, 'assets', 'trayTemplate.png')); img.setTemplateImage(true); }
  else img = nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray-win.png'));
  tray = new Tray(img);
  tray.setToolTip('Ping');
  const refresh = () => tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Ouvrir Ping', click: showMain },
    { label: 'Navigateur Ping', click: () => openBrowser() },
    { type: 'separator' },
    { label: state.watches.some((w) => w.active) ? 'Tout mettre en pause' : 'Tout reprendre', click: () => { toggleAll(); refresh(); } },
    { type: 'separator' },
    { label: 'Quitter Ping', click: () => { quitting = true; app.quit(); setTimeout(() => { try { fs.writeFileSync(dataFile, JSON.stringify(state)); } catch {} app.exit(0); }, 2500); } },
  ]));
  const toggleAll = () => { const any = state.watches.some((w) => w.active); state.watches.forEach((w) => (w.active = !any)); save(); scheduleAll(); };
  refresh();
  tray.on('mouse-enter', refresh);
  if (!IS_MAC) tray.on('click', showMain); // Windows : clic sur l'icône = ouvrir Ping
  updateBadge();
}

// Test automatique (construction Windows/Mac) : l'interface se charge-t-elle sans erreur ?
const SMOKE = process.argv.includes('--smoke');
function smokeTest() {
  const errs = [];
  showMain();
  mainWin.webContents.on('console-message', (...a) => { const e = a[0] && a[0].level !== undefined ? a[0] : { level: a[1], message: a[2] }; if (e.level === 3 || e.level === 'error') errs.push(e.message); });
  setTimeout(async () => {
    let ok = false;
    try { ok = await mainWin.webContents.executeJavaScript(`!!document.querySelector('#feed .pchips') && !!document.querySelector('#groups') && typeof window.PingUI === 'object' && typeof window.ping === 'object'`); } catch (e) { errs.push(String(e)); }
    try { const r = await mainWin.webContents.executeJavaScript(`(${extractListings.toString()})()`); if (!r || !Array.isArray(r.items)) errs.push('extraction'); } catch (e) { errs.push('extraction ' + e); }
    const out = { ok: ok && !errs.length, errs, platform: process.platform };
    console.log('SMOKE ' + JSON.stringify(out));
    try { fs.writeFileSync(path.join(os.tmpdir(), 'ping-smoke.json'), JSON.stringify(out)); } catch {}
    app.exit(out.ok ? 0 : 1);
  }, 8000);
}
app.whenReady().then(() => {
  app.setName('Ping');
  load();
  if (SMOKE) return smokeTest();
  powerSaveBlocker.start('prevent-app-suspension'); // garde la surveillance active
  buildTray();
  // Windows : Ping se lance tout seul à l'ouverture de session, discrètement près de l'horloge
  if (process.platform === 'win32' && state.autoStart !== false) { try { app.setLoginItemSettings({ openAtLogin: true, args: ['--hidden'] }); } catch {} }
  if (!process.argv.includes('--hidden')) showMain();
  scheduleAll();
  listenCmds();
  setupLightPages();
  refreshBattery(); setInterval(() => { if (onBattery()) { refreshBattery(); broadcast(); } }, 2 * 60000);
  powerMonitor.on('on-battery', () => { refreshBattery(); pushState(); broadcast(); }); powerMonitor.on('on-ac', () => { scheduleAll(); broadcast(); });
  cleanOldHits(); setInterval(cleanOldHits, 5 * 60000);
  setTimeout(refreshUsage, 5000); setInterval(refreshUsage, 10 * 60000);
  setTimeout(pushState, 8000);
  setInterval(pushState, 30 * 60000); // état toutes les 30 min = signe de vie pour le téléphone

  setTimeout(checkUpdate, 15000);
  setInterval(checkUpdate, 3600 * 1000);
});
app.on('second-instance', showMain);
app.on('activate', showMain);
app.on('before-quit', () => { quitting = true;
  for (const bw of workers.values()) { try { if (!bw.isDestroyed()) bw.destroy(); } catch {} } try { fs.writeFileSync(dataFile, JSON.stringify(state)); } catch {} });
app.on('window-all-closed', (e) => e.preventDefault()); // reste actif dans la barre des menus
