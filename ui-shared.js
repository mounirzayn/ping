// Ping : affichage des propositions, identique sur l'ordinateur et le téléphone.
// Ce fichier existe en deux copies identiques : mac/ui-shared.js (appli) et ui-shared.js (site / téléphone).
(function (root) {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const eur = (n) => (n == null || isNaN(n) ? '—' : Math.round(n).toLocaleString('fr-FR') + ' €');
  const ago = (t) => { const m = Math.round((Date.now() - (t || 0)) / 60000); return m < 1 ? "à l'instant" : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.round(m / 60)} h` : `il y a ${Math.round(m / 1440)} j`; };

  const THEMES = [
    ['tout', 'Tout'],
    ['hightech', '💎 High-tech'],
    ['nego', '💬 Négociable'],
    ['jeux', '🎮 Jeux'],
    ['voitures', '🚗 Voitures'],
    ['reparer', '🔧 À réparer'],
    ['perso', '🔎 Mes recherches'],
    ['favoris', '★ Favoris'],
  ];
  const THEME_LABEL = { nego: '💬 Négociable', jeux: '🎮 Jeux', hightech: '💎 High-tech', voitures: '🚗 Voitures', reparer: '🔧 À réparer', perso: '🔎 Mes recherches' };

  // Note sur 100 : plus c'est haut, plus c'est une vraie affaire (calculée par l'ordinateur, recalculée ici si absente)
  function scoreOf(h) {
    if (typeof h.score === 'number') return h.score;
    const v = vkey(h);
    let s = { top: 80, repair: 74, nego: 70, ok: 60, '': 45, cher: 25, arnaque: 5 }[v] ?? 45;
    if (h.cote && h.marge != null) s += Math.max(-10, Math.min(15, (h.marge / h.cote) * 40));
    return Math.max(0, Math.min(100, Math.round(s)));
  }
  function vkey(h) {
    if (h.verdict && /^(top|ok|cher|arnaque|repair|nego)$/.test(h.verdict)) return h.verdict;
    const t = h.verdictTxt || h.verdict || '';
    return /^💬/.test(t) ? 'nego' : /^🔧/.test(t) ? 'repair' : /^(✅|🎯)/.test(t) ? 'top' : /^🟡/.test(t) ? 'ok' : /^❌/.test(t) ? 'cher' : /^⚠️/.test(t) ? 'arnaque' : '';
  }
  const tone = (s) => (s >= 75 ? 'hi' : s >= 55 ? 'mid' : s >= 35 ? 'lo' : 'bad');
  const themeOf = (h) => h.theme || 'perso';

  function counts(hits) {
    const c = { tout: hits.length, favoris: 0, nego: 0, jeux: 0, hightech: 0, voitures: 0, reparer: 0, perso: 0 };
    for (const h of hits) { c[themeOf(h)] = (c[themeOf(h)] || 0) + 1; if (h.fav) c.favoris++; }
    return c;
  }

  function filterSort(hits, f, sort) {
    let list = f === 'favoris' ? hits.filter((h) => h.fav) : f === 'tout' ? hits.slice() : hits.filter((h) => themeOf(h) === f);
    list.sort(sort === 'recent' ? (a, b) => (b.at || 0) - (a.at || 0) : (a, b) => scoreOf(b) - scoreOf(a) || (b.at || 0) - (a.at || 0));
    return list;
  }

  function chips(hits, f, sort) {
    const c = counts(hits);
    return `<div class="pchips">${THEMES.map(([k, l]) => `<button class="pchip ${k === f ? 'on' : ''}" data-pf="${k}">${l} <span>${c[k] || 0}</span></button>`).join('')}
      <span class="psort"><button class="${sort !== 'recent' ? 'on' : ''}" data-ps="score">Meilleures</button><button class="${sort === 'recent' ? 'on' : ''}" data-ps="recent">Récentes</button></span></div>`;
  }

  function card(h, opt = {}) {
    const s = scoreOf(h), v = vkey(h);
    const vt = h.verdictTxt || (typeof h.verdict === 'string' && !/^(top|ok|cher|arnaque|repair|nego)$/.test(h.verdict) ? h.verdict : '');
    const marge = h.marge != null && (v === 'top' || v === 'ok' || v === 'repair' || v === 'nego') ? `<span class="pmg">${h.marge >= 0 ? '+' : ''}${eur(h.marge)}</span>` : '';
    const cote = h.cote ? `<span class="pct">cote ~${eur(h.cote)}</span>` : '';
    return `<article class="pcard ${opt.isNew ? 'new' : ''} ${h.fav ? 'fav' : ''}" data-id="${esc(h.id)}">
      <div class="pimg" ${h.img ? `style="background-image:url('${esc(h.img)}')"` : ''}>${h.img ? '' : '<span class="noimg">Pas de photo</span>'}
        <span class="pscore t-${tone(s)}" title="Note Ping sur 100">${s}</span><span class="psite">${esc(h.site || '')}</span></div>
      <div class="pbody">
        <div class="pprice">${eur(h.price)} ${marge}</div>
        <div class="ptitle">${esc(h.title)}</div>
        ${vt ? `<div class="pverdict v-${v || 'na'}">${esc(vt)}</div>` : `<div class="pverdict v-na">Pas de cote sûre pour ce modèle : juge toi-même</div>`}
        <div class="pmeta">${esc(THEME_LABEL[themeOf(h)] || '')}${h.watchName ? ' · ' + esc(String(h.watchName).replace(/^(💎|🔧|🚗)\s*/, '')) : ''} · ${ago(h.at)} ${cote}</div>
        ${opt.extra ? opt.extra(h) : ''}
        <div class="pacts">
          <button class="pbtn" data-fav="${esc(h.id)}" title="${h.fav ? 'Retirer des favoris' : 'Garder (ne s’efface pas)'}">${h.fav ? '★' : '☆'}</button>
          <button class="pbtn" data-del="${esc(h.id)}" title="Pas intéressé">✕</button>
          ${opt.info ? `<button class="pbtn wide" data-info="${esc(h.id)}">ℹ️ Infos</button>` : ''}
          <button class="pbtn go" data-url="${esc(h.url)}">Voir ↗</button>
        </div>
      </div></article>`;
  }

  // Rend la page Propositions complète dans `el`
  function render(el, hits, state, opt = {}) {
    const f = state.filter || 'tout', sort = state.sort || 'score';
    const list = filterSort(hits, f, sort);
    const empty = {
      tout: ['Rien pour le moment', 'Ping surveille tes recherches : les nouvelles propositions arrivent ici, les meilleures en haut.'],
      favoris: ['Aucun favori', 'Touche ☆ sur une proposition pour la garder : elle ne s’effacera pas.'],
    }[f] || ['Rien dans ce thème pour le moment', 'Les propositions arrivent ici dès que Ping en trouve.'];
    const newIds = opt.newIds || new Set();
    el.innerHTML = chips(hits, f, sort) + (list.length
      ? `<div class="pgrid">${list.slice(0, opt.limit || 300).map((h) => card(h, { isNew: newIds.has(h.id), info: opt.info, extra: opt.extra })).join('')}</div>`
      : `<div class="pempty"><b>${empty[0]}</b><span>${empty[1]}</span></div>`);
  }

  root.PingUI = { render, scoreOf, vkey, esc, eur, ago, THEMES, THEME_LABEL };
})(typeof window !== 'undefined' ? window : globalThis);
