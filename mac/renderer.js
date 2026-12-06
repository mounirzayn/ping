const { CATS, SITE_NAMES, groupOf, buildUrl, fillSelect } = window.PING_CATALOG;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const act = (t, p) => window.ping.action(t, p);
let S = { watches: [], hits: [], unread: 0, ntfyTopic: '', desktopNotif: true };

function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('on'), 2200); }
const ago = (t) => { if (!t) return 'pas encore'; const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? `il y a ${s} s` : s < 3600 ? `il y a ${Math.round(s / 60)} min` : s < 86400 ? `il y a ${Math.round(s / 3600)} h` : `il y a ${Math.round(s / 86400)} j`; };
const eur = (p) => (p == null ? 'Prix non indiqué' : p === 0 ? 'Gratuit' : p.toLocaleString('fr-FR') + ' €');

// ---------- Navigation ----------
function go(v) {
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
  document.querySelectorAll('.view').forEach((x) => x.classList.toggle('on', x.id === 'v-' + v));
  window.scrollTo(0, 0);
}
document.querySelectorAll('.tabs button').forEach((b) => (b.onclick = () => go(b.dataset.v)));

// ---------- Construction des URL de recherche ----------
// ---------- Formulaire : la catégorie décide des sites proposés ----------
fillSelect($('#fCat'), 'consoles');
function onCatChange() {
  const g = groupOf($('#fCat').value);
  $('#siteChips').innerHTML = g.sites.map((s) => `<label class="chip"><input type="checkbox" value="${s}" ${g.defaults.includes(s) ? 'checked' : ''}> ${SITE_NAMES[s]}</label>`).join('');
  $('#specBox').style.display = g.links.length ? '' : 'none';
  $('#specLinks').innerHTML = g.links.map(([n, u]) => `<button class="mini" data-spec="${u}">${n} ↗</button>`).join('');
  $('#cityBox').style.display = g.city ? '' : 'none';
  $('#cityHint').textContent = g.cityRequired ? 'Ville (obligatoire, ex : Melun)' : 'Ville (facultatif, ex : Melun)';
  $('#fStrict').checked = !!g.strict;
  $('#qHint').textContent = g.id === 'immobilier' ? 'Facultatif : ex. « T3, balcon »' : 'Plusieurs variantes possibles, séparées par des virgules';
  $('#fQuery').placeholder = { vehicules: 'clio 4, 208', immobilier: 'T3, balcon', multimedia: 'ps5, playstation 5', maison: 'canapé cuir', mode: 'air max 90', loisirs: 'lego star wars', famille: 'poussette yoyo' }[g.id] || 'que cherches-tu ?';
}
$('#fCat').onchange = onCatChange;
onCatChange();
$('#specLinks').onclick = (e) => { const b = e.target.closest('[data-spec]'); if (b) act('openBrowser', b.dataset.spec); };

const siteOf = (url) => (/leboncoin\./.test(url) ? 'Leboncoin' : /facebook\./.test(url) ? 'Marketplace' : /vinted\./.test(url) ? 'Vinted' : /ebay\./.test(url) ? 'eBay' : (() => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return 'Site'; } })());

$('#btnAdd').onclick = async () => {
  const variants = $('#fQuery').value.split(',').map((x) => x.trim()).filter(Boolean);
  const cat = $('#fCat').value;
  const custom = $('#fUrl').value.trim();
  const sites = [...document.querySelectorAll('#siteChips input:checked')].map((i) => i.value);
  const g = groupOf(cat);
  const city = g.city ? $('#fCity').value.trim() : '';
  if (!custom && g.cityRequired && !city) return toast('Indique la ville');
  if (!variants.length && !custom && (cat === 'tout' || !['immobilier', 'vehicules'].includes(g.id))) return toast('Écris ce que tu cherches');
  const group = crypto.randomUUID();
  const base = {
    group, city, name: variants[0] || (custom ? siteOf(custom) : CATS[cat].label + (city ? ' · ' + city : '')), cat, min: $('#fMin').value, max: $('#fMax').value,
    include: variants.join(', '), exclude: $('#fExclude').value, interval: +$('#fInterval').value, strict: $('#fStrict').checked, minDeal: +$('#fDeal').value,
  };
  const list = [];
  if (custom) {
    if (!/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(custom)) return toast('Colle un lien complet qui commence par https://');
    list.push({ ...base, url: custom, site: siteOf(custom) });
  } else {
    if (!sites.length) return toast('Choisis au moins un site');
    sites.forEach((s) => list.push({ ...base, site: SITE_NAMES[s], url: buildUrl(s, variants[0], cat, base.min, base.max, city) }));
  }
  await act('addWatches', list);
  ['#fQuery', '#fMin', '#fMax', '#fExclude', '#fUrl', '#fCity'].forEach((s) => ($(s).value = ''));
  toast('Surveillance lancée');
  go('pings');
};

// ---------- Cote du marché ----------
function coteOfHit(h) { return h.cote || null; } // cote propre à l'annonce (annonces semblables)
function coteBadge(price, cote, h = {}) {
  if (!cote || price == null) return '';
  const d = Math.round(((price - cote) / cote) * 100);
  const cls = d <= -10 ? 'good' : d >= 10 ? 'high' : 'mid';
  const src = h.coteSrc === 'ref' ? `de référence pour ${h.refLabel || 'ce modèle'} (prix de revente rapide)` : h.coteSrc === 'ventes' ? `d'après ${h.coteN} ventes réelles eBay` : `d'après ${h.coteN || 'quelques'} annonces en ligne (prix demandés -10 %)`;
  const marge = h.marge != null ? `<span class="cote ${h.marge > 0 ? 'good' : 'high'}" title="Revente à la cote, moins ~8 % de négociation et frais">marge ~${h.marge > 0 ? '+' : ''}${eur(h.marge)}</span>` : '';
  const known = h.coteSrc === 'ref' || h.fiable;
  const vcls = { top: 'good', ok: 'mid', cher: 'high', arnaque: 'high' }[h.verdict] || '';
  const verdict = h.verdictTxt ? `<div class="verdict ${vcls}">${esc(h.verdictTxt)}</div>` : (!known ? `<div class="verdict">Modèle non reconnu : cote indicative, vérifie toi-même</div>` : '');
  return `<span class="cote ${cls}" title="Cote ${src}">cote ~${eur(cote)} · ${d > 0 ? '+' : ''}${d} %${known ? '' : ' ?'}</span>${h.verdict === 'top' || h.verdict === 'ok' ? marge : ''}${verdict}`;
}

// ---------- Annonces ----------
let feedMode = 'alertes';
const isPep = (h) => h.pepite || !!(S.watches.find((w) => w.id === h.watchId) || {}).minDeal;
function renderFeed() {
  const el = $('#feed');
  if (!S.hits.length) {
    const any = S.watches.length;
    el.innerHTML = `<div class="empty" style="grid-column:1/-1"><b>${any ? 'Aucune nouvelle annonce pour le moment' : 'Aucune recherche en cours'}</b>${any ? 'Ping a mémorisé les annonces déjà en ligne. Tu seras prévenu dès qu\'une nouvelle sort.' : 'Crée ta première recherche dans « + Nouvelle recherche ».'}</div>`;
    return;
  }
  const unreadIds = new Set(S.hits.slice(0, S.unread).map((h) => h.id));
  const isRep = (h) => h.verdict === 'repair';
  const by = { alertes: S.hits.filter((h) => !isPep(h) && !isRep(h)), pepites: S.hits.filter((h) => isPep(h) && !isRep(h)), reparer: S.hits.filter(isRep), favoris: S.hits.filter((h) => h.fav) };
  const lbl = { alertes: '🔔 Alertes', pepites: '💎 Pépites', reparer: '🔧 À réparer', favoris: '★ Favoris' };
  document.querySelectorAll('#feedSeg button').forEach((b) => {
    const m = b.dataset.mode, nNew = by[m].filter((h) => unreadIds.has(h.id)).length;
    b.textContent = `${lbl[m]} (${by[m].length})${m !== 'favoris' && nNew ? ' • ' + nNew + ' new' : ''}`; b.classList.toggle('on', m === feedMode);
  });
  const list = by[feedMode];
  if (!list.length) {
    const msg = { alertes: ['Aucune alerte pour le moment', 'Les annonces de tes recherches normales arrivent ici.'], pepites: ['Aucune pépite pour le moment', 'Les vraies bonnes affaires (au moins 28 % sous la cote du modèle, 50 € de marge après frais) arrivent ici, après vérification de la description. Il en tombe moins, mais elles valent le coup.'], reparer: ['Rien à réparer pour le moment', 'Les consoles et ordinateurs en panne dont la panne est connue et réparable arrivent ici, avec le coût de la réparation et ta marge. Une panne non précisée ou non réparable (carte mère, liquide, compte bloqué) est écartée.'], favoris: ['Aucun favori', 'Clique sur l’étoile ☆ d’une annonce pour la garder : elle ne s’effacera pas au bout d’1 h.'] }[feedMode];
    el.innerHTML = `<div class="empty" style="grid-column:1/-1"><b>${msg[0]}</b>${msg[1]}</div>`; return;
  }
  // Sections par verdict, meilleure marge d'abord
  const SECS = [
    ['top', '✅ Bonnes affaires', 'Nettement sous la cote, marge réelle après frais.'],
    ['ok', '🟡 Prix corrects', 'Un peu sous la cote : petite marge, à négocier.'],
    ['cher', '❌ Pas des affaires', 'Au prix du marché ou au-dessus.'],
    ['arnaque', '⚠️ Arnaques probables', 'Beaucoup trop bas pour être vrai : photo, bloqué, copie, faux vendeur.'],
    ['repair', '🔧 Réparables', 'Panne connue, réparation chiffrée, marge après réparation.'],
    ['', '❔ Modèle non reconnu', 'Ping n’a pas de cote sûre pour ce modèle : juge toi-même.'],
  ];
  const shown = list.slice(0, 200);
  el.innerHTML = SECS.map(([v, title, sub]) => {
    const items = shown.filter((h) => (h.verdict || '') === v).sort((a, b) => (b.marge ?? -1e9) - (a.marge ?? -1e9) || b.at - a.at);
    if (!items.length) return '';
    return `<div class="sec" style="grid-column:1/-1"><b>${title} <span>(${items.length})</span></b><small>${sub}</small></div>` + items.map((h) => card(h, unreadIds)).join('');
  }).join('');
}
const CHECKS = {
  telephones: ['Demande une photo de Réglages > Général > Informations (modèle, stockage)', 'État de la batterie (Réglages > Batterie) : 85 % ou plus', 'Compte iCloud / Google déconnecté devant toi, sinon le téléphone est bloqué', 'Facture ou boîte avec le même numéro IMEI'],
  consoles: ['Teste-la allumée : jeu lancé, manette connectée, lecteur si version disque', 'Numéro de série sous la console identique à la boîte', 'Pas de bannissement : connecte-toi au réseau (PSN, Nintendo, Steam)'],
  informatique: ['Fais-la démarrer devant toi : Windows ou macOS activé', 'Vérifie la config (Gestionnaire des tâches > Performances, ou À propos de ce Mac)', 'MacBook : plus de compte iCloud ni de verrouillage (Localiser désactivé)', 'PC : lance un jeu ou un test 5 minutes pour la carte graphique'],
  montres: ['Numéro de série et papiers / facture', 'Apple Watch : plus jumelée au compte du vendeur (verrou d’activation)', 'Méfie-toi des copies : compare avec les photos officielles'],
  image_son: ['Compteur de déclenchements (appareil photo)', 'Drone : plus lié au compte DJI du vendeur, batterie qui tient', 'AirPods Max : numéro de série vérifié sur le site Apple'],
  electromenager: ['Fais-le tourner devant toi', 'Accessoires et chargeur d’origine inclus', 'Facture pour la garantie'],
};
function infoPanel(h) {
  const c = coteOfHit(h);
  const vinted = /vinted/i.test(h.site || '');
  const cost = h.price != null ? Math.round(vinted ? h.price * 1.05 + 5.7 : h.price) : null;
  const d = c && h.price != null ? Math.round(((h.price - c) / c) * 100) : null;
  const rows = [
    ['Modèle reconnu', h.refLabel || 'non reconnu'],
    ['Prix demandé', eur(h.price)],
    vinted ? ['Coût réel (protection + envoi Vinted)', eur(cost)] : null,
    c ? ['Revente estimée (rapide)', `${eur(c)}${h.coteSrc === 'ref' ? ' · cote de référence' : ' · indicatif'}`] : null,
    d != null ? ['Écart avec la cote', `${d > 0 ? '+' : ''}${d} %`] : null,
    h.marge != null ? ['Marge nette (après ~8 % de négociation)', `${h.marge > 0 ? '+' : ''}${eur(h.marge)}`] : null,
    h.repair ? ['Panne détectée', h.repair.label] : null,
    h.repair ? ['Réparation', `~${eur(h.repair.diy)} en pièce (toi-même) · ~${eur(h.repair.pro)} chez un réparateur`] : null,
    h.repair ? ['Marge après réparation', `+${eur(h.repair.mDiy)} toi-même · ${h.repair.mPro >= 0 ? '+' : ''}${eur(h.repair.mPro)} avec réparateur`] : null,
    h.specs ? ['Caractéristiques lues', h.specs] : null,
    ['Confiance vendeur', h.risk ? '⚠️ ' + h.risk : h.verified || h.hint !== undefined ? 'aucun signal d’arnaque dans l’annonce' : 'annonce non ouverte'],
    h.hint ? ['Astuce', h.hint] : null,
    ['Site · recherche', `${h.site} · ${h.watchName}`],
    ['Publiée', ago(h.at)],
  ].filter(Boolean);
  const advice = h.verdict === 'repair' ? 'Demande une vidéo de la panne et le numéro de série avant de te déplacer. Négocie : l’objet est vendu en panne.' : h.verdict === 'top' ? 'Fonce vite, mais vérifie les points ci-dessous avant de payer.' : h.verdict === 'ok' ? 'Négocie 10 à 15 % pour que ça vaille le coup.' : h.verdict === 'cher' ? 'Passe ton tour, ou négocie fort.' : h.verdict === 'arnaque' ? 'N’envoie pas d’argent. Paie seulement via la plateforme ou en main propre après avoir vu l’objet.' : 'Compare toi-même avec les ventes terminées eBay.';
  const checks = h.verdict === 'repair' ? ['Vidéo de la panne (allumage, message d’erreur)', 'Pas de traces de liquide ni de choc, vis non arrachées (déjà ouvert ?)', 'Compte déconnecté, pas bannie (consoles) ni bloqué (Mac)', 'Pièce dispo : cherche « ' + (h.repair ? h.repair.label : 'pièce') + ' » + le modèle sur AliExpress / iFixit'] : CHECKS[h.cat] || ['Vois l’objet en vrai ou paie via la plateforme (protection acheteur)', 'Demande une photo avec ton prénom écrit à côté'];
  return `<div class="infos">${rows.map(([k, v]) => `<div class="ir"><span>${esc(k)}</span><b>${esc(String(v))}</b></div>`).join('')}
    <div class="iadv">${esc(advice)}</div>
    <div class="ich"><b>À vérifier avant d’acheter</b>${checks.map((x) => `<div>• ${esc(x)}</div>`).join('')}<div>• Ne paie jamais par virement, PayPal « entre proches » ou carte cadeau</div></div></div>`;
}
const openInfo = new Set();
function card(h, unreadIds) {
  return `
    <div class="hit ${unreadIds.has(h.id) ? 'new' : ''} ${h.fav ? 'isfav' : ''} ${isPep(h) ? 'ispep' : ''}">
      <div class="img" ${h.img ? `style="background-image:url('${esc(h.img)}')"` : ''}>${h.img ? '' : 'Pas de photo'}<span class="site s-${esc(h.site)}">${esc(h.site)}</span><button class="fav" data-fav="${esc(h.id)}" title="${h.fav ? 'Retirer des favoris' : 'Garder en favori (ne s’efface pas)'}">${h.fav ? '★' : '☆'}</button><button class="del" data-del="${esc(h.id)}" title="Supprimer cette annonce">✕</button></div>
      <div class="b">
        <div class="p">${eur(h.price)} ${coteBadge(h.price, coteOfHit(h), h)}</div>
        <div class="t">${esc(h.title)}</div>
        <div class="m">${esc(h.watchName)} · ${ago(h.at)}${h.fav ? ' · gardée' : ` · s’efface dans ${Math.max(1, Math.round((h.at + 3600000 - Date.now()) / 60000))} min`}</div>
        ${openInfo.has(h.id) ? infoPanel(h) : ''}
        <div class="go"><button class="ib" data-info="${esc(h.id)}">${openInfo.has(h.id) ? 'Masquer les infos' : 'ℹ️ Infos'}</button><button data-ext="${esc(h.url)}">Voir l'annonce ↗</button></div>
      </div>
    </div>`;
}
$('#feed').onclick = (e) => {
  const i = e.target.closest('[data-info]');
  if (i) { e.stopPropagation(); const id = i.dataset.info; openInfo.has(id) ? openInfo.delete(id) : openInfo.add(id); renderFeed(); return; }
  if (e.target.closest('.infos')) return;
  const f = e.target.closest('[data-fav]');
  if (f) { e.stopPropagation(); act('toggleFav', f.dataset.fav); return; }
  const d = e.target.closest('[data-del]');
  if (d) { e.stopPropagation(); act('deleteHit', d.dataset.del); return; }
  const b = e.target.closest('[data-ext]');
  const card = e.target.closest('.hit');
  const url = b ? b.dataset.ext : card ? card.querySelector('[data-ext]').dataset.ext : null;
  if (url) act('openExternal', url);
};

// ---------- Recherches (groupées par recherche, une ligne par site) ----------
const STATUS = { ok: 'Surveille', blocked: 'Vérification demandée par le site', error: 'Erreur de lecture', empty: 'Aucune annonce lue', pending: 'Démarrage…' };
function renderGroups() {
  const el = $('#groups');
  if (!S.watches.length) { el.innerHTML = `<div class="empty" style="grid-column:1/-1"><b>Aucune recherche</b>Clique sur « + Nouvelle recherche » pour commencer.</div>`; return; }
  const groups = new Map();
  for (const w of S.watches) {
    const k = w.group || `${w.name}|${w.cat}|${w.min}|${w.max}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(w);
  }
  const ids = (ws) => esc(ws.map((w) => w.id).join(','));
  const SHORT = { Leboncoin: 'LBC', Marketplace: 'Marketplace', Vinted: 'Vinted', eBay: 'eBay', Joybuy: 'Joybuy' };
  const chip = (w) => `<button class="chip ${w.active ? '' : 'off'}" data-a="${w.status === 'blocked' ? 'open' : 'open'}" data-id="${w.id}" title="${esc(w.active ? (STATUS[w.status] || '') : 'En pause')} · vérifié ${ago(w.lastCheck)}${w.statusMsg ? ' · ' + esc(w.statusMsg) : ''}${w.status === 'blocked' ? ' · clique pour débloquer' : ' · clique pour voir la page'}"><span class="dot ${w.active ? ({ ok: 'ok', blocked: 'blocked', error: 'error', empty: 'error', pending: '' }[w.status] || '') : ''}"></span>${esc(SHORT[w.site] || w.site)}${w.status === 'blocked' ? ' ⚠️' : ''}</button>`;
  const meta = (w0) => {
    const price = w0.min || w0.max ? `${w0.min ? w0.min + ' €' : '0 €'} → ${w0.max ? w0.max + ' €' : '∞'}` : 'tous prix';
    return `${esc(CATS[w0.cat]?.label || '')} · ${price} · ${w0.interval >= 60 ? Math.round(w0.interval / 60) + ' min' : w0.interval + ' s'}`;
  };
  const editBox = (ws) => { const w0 = ws[0]; return `<div class="edit" data-editbox="${ids(ws)}" style="display:none">
        <label class="wide">Mots-clés<input data-k="include" value="${esc(w0.include || w0.name)}"></label>
        <label>Prix min (€)<input data-k="min" type="number" value="${esc(w0.min)}"></label>
        <label>Prix max (€)<input data-k="max" type="number" value="${esc(w0.max)}"></label>
        <label class="wide">Ignorer les annonces qui contiennent<input data-k="exclude" value="${esc(w0.exclude)}" placeholder="ex : housse, jeu, cassé"></label>
        <label class="wide" style="flex-direction:row;align-items:center;gap:8px;color:var(--txt)"><input type="checkbox" data-k="strict" ${w0.strict ? 'checked' : ''}> Uniquement l'objet lui-même (ignorer accessoires et jeux)</label>
        <label class="wide">Alerter pour<select data-k="minDeal">${[0, 15, 25, 35, 50].map((n) => `<option value="${n}" ${(+w0.minDeal || 0) === n ? 'selected' : ''}>${n ? `💎 Pépites : ${n} % sous la cote` : 'Toutes les annonces'}</option>`).join('')}</select></label>
        <div class="wide"><button class="mini" data-gsave="${ids(ws)}" style="background:var(--acc);color:#04120a;border:0;font-weight:700">Enregistrer</button></div>
      </div>`; };
  const tools = (ws) => { const on = ws.some((w) => w.active); return `<span class="tools">
      <button class="ic" data-gnow="${ids(ws)}" title="Vérifier maintenant">↻</button>
      <button class="ic" data-gtog="${ids(ws)}" title="${on ? 'Mettre en pause' : 'Reprendre'}">${on ? '⏸' : '▶'}</button>
      <button class="ic" data-gedit="${ids(ws)}" title="Modifier">✎</button>
      <button class="ic del" data-gdel="${ids(ws)}" title="Supprimer">🗑</button></span>`; };
  const total = (ws) => ws.reduce((n, w) => n + (w.count || 0), 0);
  // Tes recherches : une carte claire par recherche
  const card = (ws) => { const w0 = ws[0]; return `<div class="g gc">
      <div class="top"><div><h3>${esc(w0.name && !/^(💎|🔧)/.test(w0.name) ? w0.name : (w0.include || w0.name).split(',')[0])}</h3><div class="f">${meta(w0)}${w0.exclude ? ' · sans : ' + esc(w0.exclude.split(',').slice(0, 4).join(',')) + (w0.exclude.split(',').length > 4 ? '…' : '') : ''}</div></div>${tools(ws)}</div>
      <div class="chips">${ws.map(chip).join('')}<span class="cnt">${total(ws)} trouvée(s)</span></div>
      ${editBox(ws)}</div>`; };
  // Packs : une ligne par famille, repliés par défaut
  const line = (ws) => { const w0 = ws[0]; return `<div class="pl"><span class="pn">${esc(w0.name.replace(/^(💎|🔧|🚗)\s*/, ''))}</span><span class="chips">${ws.map(chip).join('')}</span><span class="cnt">${total(ws)}</span>${tools(ws)}</div>${editBox(ws)}`; };
  const all = [...groups.values()];
  const car = all.filter((ws) => ws[0].car), rep = all.filter((ws) => ws[0].repair), pep = all.filter((ws) => ws[0].minDeal && !ws[0].repair && !ws[0].car), normal = all.filter((ws) => !ws[0].minDeal && !ws[0].repair && !ws[0].car);
  const issues = (list) => list.flat().filter((w) => w.active && w.status === 'blocked').length;
  const box = (key, title, sub, list) => !list.length ? '' : `<details class="pack" data-pack="${key}" ${openPacks.has(key) ? 'open' : ''}><summary><b>${title}</b> <span>${list.length} recherches · ${list.flat().length} sites${issues(list) ? ` · ⚠️ ${issues(list)} à débloquer` : ''}</span><small>${sub}</small></summary><div class="plist">${list.map(line).join('')}</div></details>`;
  el.innerHTML = `<h2 class="sec">🔔 Mes recherches (${normal.length})</h2>` + (normal.map(card).join('') || '<div class="empty" style="grid-column:1/-1">Aucune recherche à toi. Crée-en une dans « + Nouvelle recherche ».</div>')
    + box('pep', '💎 Pack Pépites', 'Alerte seulement sur une vraie bonne affaire, vendeur vérifié.', pep)
    + box('car', '🚗 Voitures ≤ 2 000 €', 'Leboncoin France entière · essence 2005+ · < 200 000 km · alerte seulement si la voiture vaut au moins 500 € de plus après frais, annonce lue (pas de panne, pas de marchand).', car)
    + box('rep', '🔧 Pack À réparer', 'Consoles et PC en panne, panne connue et réparable, marge après réparation.', rep);
  el.querySelectorAll('details.pack').forEach((d) => d.addEventListener('toggle', () => { d.open ? openPacks.add(d.dataset.pack) : openPacks.delete(d.dataset.pack); }));
}
const openPacks = new Set();
let editing = false;
$('#groups').onclick = async (e) => {
  const ed = e.target.closest('[data-gedit]');
  if (ed) { const box = document.querySelector(`[data-editbox="${ed.dataset.gedit}"]`); const open = box.style.display === 'none'; box.style.display = open ? 'grid' : 'none'; editing = open; return; }
  const sv = e.target.closest('[data-gsave]');
  if (sv) {
    const box = document.querySelector(`[data-editbox="${sv.dataset.gsave}"]`);
    const v = (k) => box.querySelector(`[data-k="${k}"]`);
    await act('updateGroup', { ids: sv.dataset.gsave.split(','), include: v('include').value, min: v('min').value, max: v('max').value, exclude: v('exclude').value, strict: v('strict').checked, minDeal: +v('minDeal').value });
    editing = false; toast('Recherche mise à jour'); render(); return;
  }
  const gn = e.target.closest('[data-gnow]');
  if (gn) { toast('Vérification lancée'); for (const id of gn.dataset.gnow.split(',')) act('checkNow', id); return; }
  const gt = e.target.closest('[data-gtog]');
  if (gt) { const list = gt.dataset.gtog.split(','); const on = S.watches.some((w) => list.includes(w.id) && w.active); for (const id of list) { const w = S.watches.find((x) => x.id === id); if (w && w.active === on) await act('toggle', id); } return; }
  const del = e.target.closest('[data-gdel]');
  if (del) {
    if (del.dataset.sure !== '1') { del.dataset.sure = '1'; del.textContent = 'Sûr ?'; setTimeout(() => { del.dataset.sure = ''; del.textContent = '🗑'; }, 3000); return; }
    for (const id of del.dataset.gdel.split(',')) await act('delete', id);
    return toast('Recherche supprimée');
  }
  const b = e.target.closest('button[data-a]'); if (!b) return;
  const w = S.watches.find((x) => x.id === b.dataset.id); if (!w) return;
  if (b.dataset.a === 'open') return act('openBrowser', w.url);
  if (b.dataset.a === 'now') { toast('Vérification lancée'); return act('checkNow', w.id); }
  if (b.dataset.a === 'toggle') return act('toggle', w.id);
};

// ---------- Rendu global ----------
// Son « ping » joué par l'appli à chaque nouvelle annonce
let lastUnread = null;
function ding() {
  try {
    const c = window.__ac || (window.__ac = new AudioContext());
    [880, 1320].forEach((f, i) => { const o = c.createOscillator(), g = c.createGain(); o.frequency.value = f; o.type = 'sine';
      const t = c.currentTime + i * 0.12; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.3, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.4); });
  } catch {}
}
function render(s) {
  if (s) S = s;
  if (lastUnread !== null && S.unread > lastUnread && S.soundOn !== false && S.desktopNotif === false) ding(); // sinon la notification joue déjà le son
  lastUnread = S.unread;
  renderFeed(); if (!editing) renderGroups();
  const active = S.watches.filter((w) => w.active);
  const blocked = active.filter((w) => w.status === 'blocked').length;
  const dot = $('#globalDot'), txt = $('#globalTxt');
  if (!S.watches.length) { dot.className = 'dot'; txt.textContent = 'Aucune recherche'; }
  else if (!active.length) { dot.className = 'dot'; txt.textContent = 'En pause'; }
  else if (blocked) { dot.className = 'dot blocked'; txt.textContent = `${blocked} site(s) demandent une vérification`; }
  else if (S.onBattery) { dot.className = 'dot ok'; txt.textContent = S.ecoLevel === 2 ? `Surveillance active · batterie faible${S.battPct != null ? ' (' + S.battPct + ' %)' : ''} : économie maximale, Pépites presque en pause · ${active.length} site(s)` : `Surveillance active · mode batterie (passages espacés)${S.battPct != null ? ' · ' + S.battPct + ' %' : ''} · ${active.length} site(s)`; }
  else if (S.ntfyBlocked) { dot.className = 'dot blocked'; txt.textContent = 'Surveillance active · envoi au téléphone en pause (limite du jour)'; }
  else { dot.className = 'dot ok'; txt.textContent = `Surveillance active · ${active.length} site(s)`; }
  const ub = $('#unreadBadge'); ub.hidden = !S.unread; ub.textContent = S.unread;
  $('#btnPause').textContent = active.length ? 'Tout mettre en pause' : 'Tout reprendre';
  $('#topic').textContent = S.ntfyTopic;
  if (document.activeElement !== $('#topicEdit')) $('#topicEdit').value = S.ntfyTopic;
  if (S.usage) {
    const { used, limit, src } = S.usage; const pc = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
    $('#usageTxt').textContent = `${used.toLocaleString('fr-FR')} / ${limit.toLocaleString('fr-FR')} (${pc} %)`;
    const f = $('#usageFill'); f.style.width = pc + '%'; f.className = pc >= 100 ? 'full' : pc >= 80 ? 'warn' : '';
    $('#usageSrc').textContent = src === 'ntfy' ? 'Compteur officiel de ton compte ntfy, remis à zéro chaque jour.' : 'Compté par Ping depuis minuit (la version gratuite compte tout ce qui part de ta connexion internet).';
  }
  $('#tokenState').textContent = S.hasNtfyToken ? '✅ Abonnement actif : clé enregistrée. Laisse le champ vide et clique sur Enregistrer pour la retirer.' : 'Aucune clé : version gratuite.';
  $('#desktopNotif').checked = S.desktopNotif !== false;
  $('#soundOn').checked = S.soundOn !== false;
  $('#ecoOn').checked = S.ecoBattery !== false;
  const qu = (S.quietUntil || 0) > Date.now();
  $('#quietState').textContent = qu ? `· actif jusqu'à ${new Date(S.quietUntil).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}` : '· désactivé';
  $('#ver').textContent = S.version || '';
  const u = S.update; $('#updBar').style.display = u ? 'flex' : 'none';
  if (u) {
    $('#updTxt').textContent = u.status === 'installing' ? 'Installation de la mise à jour… Ping va redémarrer.' : u.status === 'error' ? 'La mise à jour a échoué : télécharge-la depuis le site.' : `Nouvelle version de Ping disponible (${u.tag}).`;
    $('#btnUpd').hidden = u.status === 'installing';
  }
}
$('#btnUpd').onclick = () => act('installUpdate');
$('#btnCheckUpd').onclick = (e) => { e.preventDefault(); act('checkUpdate'); toast('Vérification…'); };

const webLink = () => (S.siteUrl || '') + 'app.html#' + S.ntfyTopic;
$('#btnWeb').onclick = () => act('openExternal', webLink());
$('#btnWebCopy').onclick = () => { navigator.clipboard.writeText(webLink()); toast('Lien copié'); };
$('#btnClear').onclick = () => act('clearUnread');
document.querySelectorAll('#feedSeg button').forEach((b) => (b.onclick = () => { feedMode = b.dataset.mode; renderFeed(); }));
$('#btnClearAll').onclick = (e) => {
  const b = e.currentTarget;
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Confirmer : tout effacer ?'; setTimeout(() => { b.dataset.sure = ''; b.textContent = 'Effacer toutes les annonces'; }, 4000); return; }
  act('clearHits'); toast('Annonces effacées (tes favoris sont gardés)');
};
$('#btnCopy').onclick = () => { navigator.clipboard.writeText($('#topic').textContent); toast('Code copié'); };
$('#btnTest').onclick = () => { act('testPush'); toast('Alerte de test envoyée'); };
$('#btnPause').onclick = () => act('pauseAll');
$('#desktopNotif').onchange = (e) => act('setDesktop', e.target.checked);
$('#soundOn').onchange = (e) => act('setSound', e.target.checked);
// Pack Pépites : objets à forte plus-value à la revente, alertes seulement très sous la cote
const WATCH_EXCL = 'cassé, pour pièces, à réparer, en panne, réplique, replica, copie, imitation, inspiré, homage, hommage, aaa, boîte seule, bracelet seul, cadran seul';
const CAR_EXCL = 'accidenté, accidentée, moteur hs, boîte hs, joint de culasse, pour pièces, épave, non roulant, sans ct, export, sans papiers, vendu en l état';
const PACK = [
  ['PS5', 'ps5, playstation 5', 'consoles', ['lbc', 'vinted', 'fb']],
  ['Switch OLED', 'switch oled', 'consoles', ['lbc', 'vinted']],
  ['Steam Deck', 'steam deck', 'consoles', ['lbc', 'fb']],
  ['Cartes graphiques RTX', 'rtx', 'informatique', ['lbc', 'fb', 'ebay']],
  ['PC gamer', 'pc gamer, pc gaming', 'informatique', ['lbc', 'fb']],
  ['MacBook', 'macbook', 'informatique', ['lbc', 'vinted']],
  ['iPhone', 'iphone', 'telephones', ['lbc', 'vinted']],
  ['Dyson', 'dyson', 'electromenager', ['lbc', 'vinted']],
  ['Thermomix', 'thermomix', 'electromenager', ['lbc', 'fb']],
  // 🔧 À réparer : panne connue et réparable, marge après réparation
  ['PS5 HS', 'ps5 hs, ps5, playstation 5', 'consoles', ['lbc', 'vinted', 'fb'], { repair: true }],
  ['PS5 en panne', 'ps5 en panne, ps5, playstation 5', 'consoles', ['lbc', 'fb'], { repair: true }],
  ['Switch HS', 'switch hs, switch', 'consoles', ['lbc', 'vinted', 'fb'], { repair: true }],
  ['Steam Deck HS', 'steam deck hs, steam deck', 'consoles', ['lbc', 'fb'], { repair: true }],
  ['PC gamer HS', 'pc gamer hs, pc gamer, pc gaming, ordinateur gamer', 'informatique', ['lbc', 'fb'], { repair: true }],
  ['MacBook HS', 'macbook hs, macbook', 'informatique', ['lbc', 'vinted', 'fb'], { repair: true }],
  // Consoles portables et VR
  ['PS Portal', 'ps portal, playstation portal', 'consoles', ['lbc', 'vinted', 'fb']],
  ['ROG Ally', 'rog ally', 'consoles', ['lbc', 'vinted', 'fb']],
  ['Meta Quest 3', 'quest 3, meta quest 3', 'consoles', ['lbc', 'vinted', 'fb']],
  ['PS VR2', 'ps vr2, psvr2, playstation vr2', 'consoles', ['lbc', 'vinted', 'fb']],
  // Téléphones Android
  ['Galaxy S25', 'galaxy s25, samsung s25', 'telephones', ['lbc', 'vinted', 'fb']],
  ['Galaxy S24', 'galaxy s24, samsung s24', 'telephones', ['lbc', 'vinted', 'fb']],
  ['Galaxy S23', 'galaxy s23, samsung s23', 'telephones', ['lbc', 'vinted', 'fb']],
  ['Galaxy Z Fold', 'z fold, galaxy fold, samsung fold', 'telephones', ['lbc', 'vinted', 'fb']],
  ['Galaxy Z Flip', 'z flip, galaxy flip, samsung flip', 'telephones', ['lbc', 'vinted', 'fb']],
  ['Google Pixel', 'google pixel, pixel 9, pixel 8', 'telephones', ['lbc', 'vinted', 'fb']],
  // Rétro : vendeurs de grenier qui ne connaissent pas la valeur
  ['Game Boy', 'game boy, gameboy', 'consoles', ['lbc', 'vinted', 'fb']],
  ['GameCube', 'gamecube', 'consoles', ['lbc', 'vinted', 'fb']],
  ['Nintendo 64', 'nintendo 64, n64', 'consoles', ['lbc', 'vinted', 'fb']],
  ['3DS', '3ds', 'consoles', ['lbc', 'vinted']],
  ['PS Vita', 'ps vita, psvita', 'consoles', ['lbc', 'vinted']],
  ['Lots de jeux', 'lot jeux, lot de jeux', 'consoles', ['lbc', 'vinted', 'fb'], { max: '150' }],
  // Fautes de frappe : annonces peu vues, donc encore dispo quand tu arrives
  ['Faute : ipone', 'ipone', 'telephones', ['lbc', 'vinted', 'fb']],
  ['Faute : playstaion', 'playstaion', 'consoles', ['lbc', 'vinted', 'fb']],
  ['Faute : nitendo', 'nitendo', 'consoles', ['lbc', 'vinted', 'fb']],
  ['Faute : macbok', 'macbok', 'informatique', ['lbc', 'vinted', 'fb']],
  // Montres : les copies sont écartées (titre et description), prix plancher sur le luxe
  ['Apple Watch', 'apple watch', 'telephones', ['lbc', 'vinted']],
  ['Garmin', 'garmin fenix, garmin forerunner, garmin epix', 'telephones', ['lbc', 'vinted']],
  ['Tissot PRX', 'tissot prx', 'montres', ['lbc', 'vinted']],
  // Objets à forte valeur qui se revendent vite
  ['iPad Pro', 'ipad pro', 'informatique', ['lbc', 'vinted']],
  ['AirPods Max', 'airpods max', 'image_son', ['lbc', 'vinted']],
  ['Appareil photo hybride', 'sony a7, canon eos r, fujifilm x-t', 'image_son', ['lbc', 'fb']],
  ['Drone DJI', 'dji mini, dji air, dji mavic', 'image_son', ['lbc', 'fb']],
  ['Switch 2', 'switch 2', 'consoles', ['lbc', 'vinted']],
];
$('#btnPack').onclick = async () => {
  const have = new Set(S.watches.filter((w) => w.minDeal).map((w) => w.name));
  let n = 0;
  for (const [name, include, cat, sites, opt = {}] of PACK) {
    const pre = opt.repair ? '🔧 ' : '💎 ';
    if (have.has(pre + name)) continue;
    const base = opt.repair
      ? { group: crypto.randomUUID(), city: '', name: pre + name, cat, min: '20', max: '', include, exclude: 'icloud, bloqué, bloquée, banni, bannie, carte mère, boîte vide, manette, joy-con, coque, housse', interval: 300, strict: true, minDeal: 0, ...opt }
      : { group: crypto.randomUUID(), city: '', name: pre + name, cat, min: '', max: cat === 'voitures' ? '1500' : '', include, exclude: cat === 'montres' ? WATCH_EXCL : 'cassé, pour pièces, à réparer, en panne', interval: 120, strict: true, minDeal: 30, ...opt };
    const q1 = include.split(',')[0].trim();
    await act('addWatches', sites.map((s) => ({ ...base, site: SITE_NAMES[s], url: buildUrl(s, q1, cat, '', '', '') })));
    n++;
  }
  toast(n ? `Pack Pépites ajouté : ${n} recherches 💎` : 'Le pack Pépites est déjà en place');
};
$('#ecoOn').onchange = (e) => act('setEco', e.target.checked);
const quietMinutes = (v) => { if (v !== 'night') return +v; const t = new Date(); t.setDate(t.getDate() + (t.getHours() >= 8 ? 1 : 0)); t.setHours(8, 0, 0, 0); return Math.round((t - Date.now()) / 60000); };
document.querySelectorAll('[data-quiet]').forEach((b) => { b.onclick = () => act('setQuiet', quietMinutes(b.dataset.quiet)); });
$('#btnSound').onclick = () => ding();
$('#btnTopic').onclick = () => {
  const v = $('#topicEdit').value.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (v.length < 6) return toast('6 caractères minimum');
  act('setTopic', v); toast('Code enregistré');
};
$('#btnNtfyLogin').onclick = async () => {
  const user = $('#ntfyUser').value.trim(), pass = $('#ntfyPass').value;
  if (!user || !pass) return toast('Identifiant et mot de passe ntfy');
  $('#btnNtfyLogin').textContent = 'Connexion…';
  const r = await act('ntfyLogin', { user, pass });
  $('#btnNtfyLogin').textContent = 'Connecter'; $('#ntfyPass').value = '';
  toast(r && r.ok ? 'Compte ntfy connecté ✅' : (r && r.err) || 'Échec de la connexion');
};
$('#btnToken').onclick = () => {
  const v = $('#ntfyToken').value.trim();
  if (v && !/^tk_[A-Za-z0-9]{10,}$/.test(v)) return toast('La clé doit commencer par tk_');
  act('setNtfyToken', v); $('#ntfyToken').value = ''; toast(v ? 'Clé enregistrée' : 'Clé retirée');
};
document.querySelectorAll('[data-open]').forEach((b) => (b.onclick = () => act('openBrowser', b.dataset.open)));

window.ping.onState(render);
window.ping.getState().then(render);
setInterval(() => render(), 15000);
