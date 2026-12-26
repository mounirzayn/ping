// Cotes de référence : prix de REVENTE RAPIDE d'occasion en bon état, en France (fin 2026).
// C'est la base des Pépites : un prix qu'on peut vraiment obtenir en revendant vite, pas le prix demandé
// par les vendeurs optimistes. Ping les croise avec les ventes réelles qu'il relève quand il y en a assez.
// À ajuster ici si le marché bouge (une ligne = un modèle).

const N = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9+]+/g, ' ').replace(/\s+/g, ' ').trim()
  // fautes de frappe courantes : ces annonces sont moins vues, donc restent en ligne plus longtemps
  .replace(/\b(?:ipone|iphne|iphnoe|ifone|aiphone|i phone)\b/g, 'iphone').replace(/\b(?:playstaion|plasytation|playsation|playstatoin|play station)\b/g, 'playstation')
  .replace(/\bplaystation ?5\b/g, 'ps5').replace(/\bps ?5\b/g, 'ps5').replace(/\b(?:macbok|mackbook|mac book)\b/g, 'macbook').replace(/\b(?:nitendo|nintedo|nintento|nitnendo)\b/g, 'nintendo')
  .replace(/\b(?:swich|switsh|swicth)\b/g, 'switch').replace(/\b(?:aple|appel)\b/g, 'apple').replace(/\bgame ?boy\b/g, 'gameboy').replace(/\bgame ?cube\b/g, 'gamecube');

const r = (rx, p, label, opt = {}) => ({ rx, p, label, ...opt });
const DIGI = '(?:digital|digitale|numerique|sans lecteur|edition digitale)';

// Cartes graphiques : du plus précis au plus général (4070 ti super avant 4070 ti avant 4070)
const GPU = {
  '5090': 2000, '5080': 850, '5070 ti': 620, '5070': 450, '5060 ti': 330, '5060': 260,
  '4090': 1500, '4080 super': 800, '4080': 750, '4070 ti super': 600, '4070 ti': 520, '4070 super': 460, '4070': 400, '4060 ti': 280, '4060': 230,
  '3090 ti': 650, '3090': 550, '3080 ti': 420, '3080': 360, '3070 ti': 290, '3070': 260, '3060 ti': 210, '3060': 180, '3050': 130,
  '2080 ti': 300, '2080 super': 240, '2080': 220, '2070 super': 190, '2070': 170, '2060 super': 150, '2060': 130,
  '1660 super': 100, '1660 ti': 100, '1660': 90, '1080 ti': 150, '1080': 110, '1070': 90,
  'rx 7900 xtx': 700, 'rx 7900 xt': 550, 'rx 7800 xt': 400, 'rx 7700 xt': 320, 'rx 7600': 200, 'rx 6950 xt': 450, 'rx 6900 xt': 400,
  'rx 6800 xt': 330, 'rx 6800': 280, 'rx 6750 xt': 240, 'rx 6700 xt': 220, 'rx 6650 xt': 180, 'rx 6600 xt': 170, 'rx 6600': 150, 'rx 580': 60,
};
const gpuRules = Object.entries(GPU).sort((a, b) => b[0].length - a[0].length).map(([k, p]) => {
  const parts = k.split(' ');
  const core = parts.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(' ?');
  const tail = parts.length === 1 || /^rx/.test(k) && parts.length === 2 ? '(?! ?(?:ti|super|xt|xtx)\\b)' : '';
  return { re: new RegExp(`\\b(?:rtx |gtx )?${core}${tail}\\b`), p, label: (/^rx/.test(k) ? 'Radeon ' : 'RTX ') + k.replace(/^rx /, 'RX ').toUpperCase() };
});

const IPHONE = [['17 pro max', 950], ['17 pro', 850], ['air', 700], ['17', 680], ['16 pro max', 750], ['16 pro', 650], ['16 plus', 560], ['16e', 380], ['16', 520],
  ['15 pro max', 600], ['15 pro', 500], ['15 plus', 440], ['15', 400], ['14 pro max', 520], ['14 pro', 450], ['14 plus', 360], ['14', 340],
  ['13 pro max', 400], ['13 pro', 350], ['13 mini', 230], ['13', 280], ['12 pro max', 300], ['12 pro', 260], ['12 mini', 160], ['12', 200],
  ['11 pro max', 230], ['11 pro', 200], ['11', 160], ['se', 120], ['xr', 110], ['xs max', 130], ['xs', 110]]
  .map(([k, p]) => r(new RegExp(`\\biphone ?${k.replace(/ /g, ' ?')}(?! ?(?:pro|max|plus|mini|e)\\b)\\b`), p, 'iPhone ' + k.replace(/\b\w/g, (c) => c.toUpperCase()), { storage: true }));

// Samsung : la marque (samsung / galaxy) doit apparaître, puis le modèle exact
const SAMSUNG = [
  [/\bs25 ?ultra\b/, 750, 'Galaxy S25 Ultra'], [/\bs25 ?(?:\+|plus)/, 600, 'Galaxy S25+'], [/\bs25 ?fe\b/, 380, 'Galaxy S25 FE'], [/\bs25\b/, 500, 'Galaxy S25'],
  [/\bs24 ?ultra\b/, 600, 'Galaxy S24 Ultra'], [/\bs24 ?(?:\+|plus)/, 450, 'Galaxy S24+'], [/\bs24 ?fe\b/, 300, 'Galaxy S24 FE'], [/\bs24\b/, 380, 'Galaxy S24'],
  [/\bs23 ?ultra\b/, 450, 'Galaxy S23 Ultra'], [/\bs23 ?(?:\+|plus)/, 340, 'Galaxy S23+'], [/\bs23 ?fe\b/, 220, 'Galaxy S23 FE'], [/\bs23\b/, 300, 'Galaxy S23'],
  [/\bs22 ?ultra\b/, 300, 'Galaxy S22 Ultra'], [/\bs22\b/, 200, 'Galaxy S22'],
  [/\b(?:z )?fold ?7\b/, 1100, 'Galaxy Z Fold 7'], [/\b(?:z )?fold ?6\b/, 800, 'Galaxy Z Fold 6'], [/\b(?:z )?fold ?5\b/, 550, 'Galaxy Z Fold 5'], [/\b(?:z )?fold ?4\b/, 400, 'Galaxy Z Fold 4'],
  [/\b(?:z )?flip ?7\b/, 650, 'Galaxy Z Flip 7'], [/\b(?:z )?flip ?6\b/, 450, 'Galaxy Z Flip 6'], [/\b(?:z )?flip ?5\b/, 300, 'Galaxy Z Flip 5'], [/\b(?:z )?flip ?4\b/, 200, 'Galaxy Z Flip 4'],
  [/\ba56\b/, 250, 'Galaxy A56'], [/\ba55\b/, 200, 'Galaxy A55'], [/\ba54\b/, 150, 'Galaxy A54'],
].map(([m, p, label]) => ({ rx: { test: (t) => /\b(?:samsung|galaxy)\b/.test(t) && m.test(t) }, p, label: 'Samsung ' + label, storage: true }));

const RULES = [
  // Consoles
  r(new RegExp(`\\bps5 ?pro\\b`), 550, 'PS5 Pro'),
  r(new RegExp(`\\bps5\\b(?=.*\\bslim\\b)(?=.*\\b${DIGI}\\b)`), 320, 'PS5 Slim Digital'),
  r(/\bps5\b(?=.*\bslim\b)|\bslim\b(?=.*\bps5\b)/, 380, 'PS5 Slim'),
  r(new RegExp(`\\bps5\\b(?=.*\\b${DIGI}\\b)`), 280, 'PS5 Digital'),
  r(/\bps5\b(?=.*\b(?:standard|lecteur|disque|blu ?ray|fat)\b)/, 340, 'PS5 standard'),
  r(/\b(?:ps5|playstation 5)\b/, 300, 'PS5 (version non précisée)', { vague: true }),
  r(/\bswitch 2\b/, 380, 'Switch 2'),
  r(/\bswitch\b(?=.*\boled\b)|\boled\b(?=.*\bswitch\b)/, 220, 'Switch OLED'),
  r(/\bswitch lite\b/, 110, 'Switch Lite'),
  r(/\b(?:nintendo )?switch\b(?! ?(?:2|oled|lite)\b)/, 140, 'Switch (modèle classique)'),
  r(/\bsteam deck\b(?=.*\boled\b)(?=.*\b(?:1 ?to|1 ?tb)\b)/, 500, 'Steam Deck OLED 1 To'),
  r(/\bsteam deck\b(?=.*\boled\b)/, 430, 'Steam Deck OLED'),
  r(/\bsteam deck\b(?=.*\b512\b)/, 320, 'Steam Deck 512 Go'),
  r(/\bsteam deck\b(?=.*\b256\b)/, 290, 'Steam Deck 256 Go'),
  r(/\bsteam deck\b(?=.*\b64\b)/, 250, 'Steam Deck 64 Go'),
  r(/\bsteam deck\b/, 270, 'Steam Deck (version non précisée)', { vague: true }),
  // Consoles portables, VR
  r(/\b(?:ps|playstation) ?portal\b/, 140, 'PS Portal'),
  r(/\brog ally\b(?=.*\bx\b)|\bally x\b/, 520, 'ROG Ally X'),
  r(/\brog ally\b/, 360, 'ROG Ally'),
  r(/\blegion go\b/, 400, 'Lenovo Legion Go'),
  r(/\bquest 3 ?s\b/, 220, 'Meta Quest 3S'),
  r(/\bquest 3\b(?=.*\b512\b)/, 380, 'Meta Quest 3 512 Go'),
  r(/\bquest 3\b/, 330, 'Meta Quest 3'),
  r(/\bquest 2\b/, 130, 'Meta Quest 2'),
  r(/\bps ?vr ?2\b/, 250, 'PS VR2'),
  r(/\bps4\b(?=.*\bpro\b)/, 150, 'PS4 Pro'),
  r(/\bps4\b(?=.*\bslim\b)/, 110, 'PS4 Slim'),
  // iPhone
  ...IPHONE,
  // Android : Samsung (Galaxy), Google Pixel
  ...SAMSUNG,
  ...[['10 pro xl', 850], ['10 pro', 750], ['10', 550], ['9 pro xl', 600], ['9 pro', 550], ['9a', 300], ['9', 400], ['8 pro', 380], ['8a', 250], ['8', 280], ['7 pro', 230], ['7a', 160], ['7', 170]]
    .map(([k, p]) => r(new RegExp(`\\bpixel ${k.replace(/ /g, ' ?')}(?! ?(?:pro|xl|a)\\b)\\b`), p, 'Google Pixel ' + k.replace(/\b\w/g, (c) => c.toUpperCase()), { storage: true })),
  // MacBook (puce Apple)
  ...[['air', 'm4', 900], ['air', 'm3', 800], ['air', 'm2', 650], ['air', 'm1', 450],
    ['', 'm4 max', 2200], ['', 'm4 pro', 1600], ['', 'm3 max', 1800], ['', 'm3 pro', 1300], ['', 'm2 max', 1500], ['', 'm2 pro', 1100], ['', 'm1 max', 1100], ['', 'm1 pro', 900],
    ['pro', 'm4', 1200], ['pro', 'm3', 1000], ['pro', 'm2', 750], ['pro', 'm1', 550]]
    .map(([fam, chip, p]) => r(new RegExp(`\\bmacbook\\b${fam ? `(?=.*\\b${fam}\\b)` : ''}(?=.*\\b${chip.replace(' ', ' ?')}${chip.includes(' ') ? '' : '(?! ?(?:pro|max)\\b)'}\\b)`), p,
      `MacBook ${fam ? fam[0].toUpperCase() + fam.slice(1) + ' ' : ''}${chip.toUpperCase()}`, { storage: true })),
  r(/\bmacbook\b(?=.*\b(?:i5|i7|i9|intel|core|20(?:0\d|1\d))\b)/, 200, 'MacBook Intel (ancien)'),
  // iPad Pro
  r(/\bipad pro\b(?=.*\bm4\b)/, 750, 'iPad Pro M4', { storage: true }),
  r(/\bipad pro\b(?=.*\bm2\b)/, 550, 'iPad Pro M2', { storage: true }),
  r(/\bipad pro\b(?=.*\bm1\b)/, 450, 'iPad Pro M1', { storage: true }),
  // Montres
  r(/\bapple watch\b(?=.*\bultra ?3\b)/, 550, 'Apple Watch Ultra 3'),
  r(/\bapple watch\b(?=.*\bultra ?2\b)/, 450, 'Apple Watch Ultra 2'),
  r(/\bapple watch\b(?=.*\bultra\b)/, 330, 'Apple Watch Ultra'),
  r(/\bapple watch\b(?=.*\b(?:series|serie|s)? ?11\b)/, 330, 'Apple Watch Series 11'),
  r(/\bapple watch\b(?=.*\b(?:series|serie|s)? ?10\b)/, 280, 'Apple Watch Series 10'),
  r(/\bapple watch\b(?=.*\b(?:series|serie|s) ?9\b)/, 220, 'Apple Watch Series 9'),
  r(/\bapple watch\b(?=.*\b(?:series|serie|s) ?8\b)/, 180, 'Apple Watch Series 8'),
  r(/\bapple watch\b(?=.*\b(?:series|serie|s) ?7\b)/, 140, 'Apple Watch Series 7'),
  r(/\bapple watch\b(?=.*\bse\b)/, 110, 'Apple Watch SE'),
  r(/\bfenix ?8\b/, 550, 'Garmin Fenix 8'), r(/\bfenix ?7(?: ?x)? ?pro\b/, 400, 'Garmin Fenix 7 Pro'), r(/\bfenix ?7\b/, 320, 'Garmin Fenix 7'), r(/\bfenix ?6\b/, 180, 'Garmin Fenix 6'),
  r(/\bepix\b(?=.*\bpro\b)/, 550, 'Garmin Epix Pro'), r(/\bepix\b/, 380, 'Garmin Epix'),
  r(/\bforerunner ?965\b/, 350, 'Forerunner 965'), r(/\bforerunner ?955\b/, 250, 'Forerunner 955'), r(/\bforerunner ?265\b/, 230, 'Forerunner 265'),
  r(/\bforerunner ?255\b/, 160, 'Forerunner 255'), r(/\bforerunner ?165\b/, 170, 'Forerunner 165'),
  r(/\btissot prx\b(?=.*\b(?:powermatic|automatique|automatic|80)\b)/, 450, 'Tissot PRX Powermatic 80'),
  r(/\btissot prx\b/, 220, 'Tissot PRX quartz'),
  // Rétro : les vendeurs de grenier ne connaissent souvent pas la valeur
  r(/\bgameboy\b(?=.*\badvance\b)(?=.*\bsp\b)|\bgba sp\b/, 90, 'Game Boy Advance SP'),
  r(/\bgameboy\b(?=.*\badvance\b)|\bgba\b/, 60, 'Game Boy Advance'),
  r(/\bgameboy\b(?=.*\bcolor\b)/, 60, 'Game Boy Color'),
  r(/\bgameboy\b(?=.*\bpocket\b)/, 50, 'Game Boy Pocket'),
  r(/\bgameboy\b/, 50, 'Game Boy', { vague: true }),
  r(/\bnintendo 64\b|\bn64\b/, 70, 'Nintendo 64'),
  r(/\bgamecube\b/, 90, 'GameCube'),
  r(/\bsuper nintendo\b|\bsnes\b/, 90, 'Super Nintendo'),
  r(/\bnew (?:nintendo )?3ds xl\b/, 160, 'New 3DS XL'),
  r(/\b3ds xl\b/, 110, '3DS XL'), r(/\b2ds xl\b/, 100, 'New 2DS XL'), r(/\b3ds\b/, 80, '3DS'),
  r(/\bds lite\b/, 35, 'DS Lite'), r(/\bps ?vita\b/, 120, 'PS Vita'), r(/\bpsp\b/, 55, 'PSP'),
  r(/\bps2\b(?=.*\bslim\b)/, 50, 'PS2 Slim'),
  // Audio, maison
  r(/\bairpods max\b/, 280, 'AirPods Max'),
  r(/\bdyson\b(?=.*\bgen ?5\b)/, 350, 'Dyson Gen5'), r(/\bdyson\b(?=.*\bv ?15\b)/, 280, 'Dyson V15'), r(/\bdyson\b(?=.*\bv ?12\b)/, 200, 'Dyson V12'),
  r(/\bdyson\b(?=.*\bv ?11\b)/, 170, 'Dyson V11'), r(/\bdyson\b(?=.*\bv ?10\b)/, 130, 'Dyson V10'), r(/\bdyson\b(?=.*\bv ?8\b)/, 90, 'Dyson V8'),
  r(/\bairwrap\b/, 280, 'Dyson Airwrap'), r(/\bsupersonic\b/, 180, 'Dyson Supersonic'),
  r(/\btm ?7\b/, 1000, 'Thermomix TM7'), r(/\btm ?6\b/, 750, 'Thermomix TM6'), r(/\btm ?5\b/, 350, 'Thermomix TM5'),
  // Drones, photo
  r(/\bmini ?4 ?pro\b/, 550, 'DJI Mini 4 Pro'), r(/\bmini ?3 ?pro\b/, 400, 'DJI Mini 3 Pro'), r(/\bmini ?4 ?k\b/, 200, 'DJI Mini 4K'),
  r(/\bdji\b(?=.*\bmini ?3\b)/, 280, 'DJI Mini 3'), r(/\bdji\b(?=.*\bmini ?2\b)/, 200, 'DJI Mini 2'),
  r(/\bair ?3 ?s\b/, 900, 'DJI Air 3S'), r(/\bdji\b(?=.*\bair ?3\b)/, 750, 'DJI Air 3'), r(/\bair ?2 ?s\b/, 550, 'DJI Air 2S'),
  r(/\bmavic ?3 ?pro\b/, 1500, 'DJI Mavic 3 Pro'), r(/\bmavic ?3\b/, 1100, 'DJI Mavic 3'), r(/\bavata ?2\b/, 450, 'DJI Avata 2'),
  r(/\ba7 ?(?:iv|4|m4)\b/, 1550, 'Sony A7 IV'), r(/\ba7 ?(?:iii|3|m3)\b/, 950, 'Sony A7 III'), r(/\ba7c ?(?:ii|2)\b/, 1500, 'Sony A7C II'), r(/\ba7c\b/, 900, 'Sony A7C'),
  r(/\br6 ?(?:mark ?ii|mk ?ii|ii|2)\b/, 1650, 'Canon R6 Mark II'), r(/\beos r6\b|\bcanon r6\b/, 1150, 'Canon R6'), r(/\b(?:eos|canon) r8\b/, 1100, 'Canon R8'),
  r(/\b(?:eos|canon) r7\b/, 1000, 'Canon R7'), r(/\b(?:eos|canon) r10\b/, 650, 'Canon R10'), r(/\b(?:eos|canon) r50\b/, 550, 'Canon R50'), r(/\b(?:eos|canon) rp\b/, 550, 'Canon RP'),
  r(/\beos r\b(?! ?\d)/, 750, 'Canon EOS R'),
  r(/\bx ?t5\b/, 1200, 'Fujifilm X-T5'), r(/\bx ?t4\b/, 850, 'Fujifilm X-T4'), r(/\bx ?t30\b/, 500, 'Fujifilm X-T30'), r(/\bx ?t3\b/, 550, 'Fujifilm X-T3'), r(/\bx ?s20\b/, 900, 'Fujifilm X-S20'),
];

const BUNDLE = /\+|\b(?:lot|pack|bundle)\b|\b(?:avec|plus|et)\b.{0,25}\b(?:jeux?|manettes?)\b|\b\d+ (?:jeux|manettes)\b/;
const PC = /\b(?:pc|tour|ordinateur|ordi|config|setup|unite centrale|uc)\b/;


// ---------- Jeux vidéo (recherches 🎮) : revente rapide à l'unité, cartouche/boîte en bon état ----------
// Le rétro Pokémon et les exclus Nintendo tiennent leur prix : c'est là que sont les marges.
const PLAT = [
  ['switch', /\bswitch\b|\bnintendo\b(?!.*\b(?:ds|3ds|gameboy|gamecube|wii|64)\b)/, 16], ['ps5', /\bps5\b/, 14], ['ps4', /\bps4\b|playstation 4/, 4],
  ['3ds', /\b3ds\b/, 8], ['ds', /\bds\b/, 6], ['gba', /\bgba\b|\bgameboy advance\b/, 10], ['gb', /\bgameboy\b/, 10],
  ['gamecube', /\bgamecube\b|\bngc\b/, 12], ['n64', /\bn64\b|nintendo 64/, 12], ['wii', /\bwii\b/, 3], ['ps3', /\bps3\b/, 3], ['ps2', /\bps2\b/, 3], ['xbox', /\bxbox\b/, 4],
];
const G = (rx, p, label, plat) => ({ rx, p, label, plat });
const GAMES = [
  // Rétro Pokémon (cartouche seule ; complet en boîte vaut plus, Ping reste prudent)
  G(/\bpokemon\b.*\bcristal\b|\bcristal\b.*\bpokemon\b/, 90, 'Pokémon Cristal (GB)'), G(/\bpokemon\b.*\bemeraude\b|\bemeraude\b.*\bpokemon\b/, 110, 'Pokémon Émeraude (GBA)'),
  G(/\bpokemon\b.*\b(?:rouge feu|vert feuille)\b/, 75, 'Pokémon Rouge Feu / Vert Feuille (GBA)'), G(/\bpokemon\b.*\b(?:rubis|saphir)\b/, 45, 'Pokémon Rubis / Saphir (GBA)'),
  G(/\bpokemon\b.*\bjaune\b/, 40, 'Pokémon Jaune (GB)'), G(/\bpokemon\b.*\b(?:or|argent)\b(?!.*\b(?:heartgold|soulsilver|ds)\b)/, 40, 'Pokémon Or / Argent (GB)'),
  G(/\bpokemon\b.*\b(?:rouge|bleu)\b(?!.*\b(?:feu|let)\b)/, 35, 'Pokémon Rouge / Bleu (GB)'),
  G(/\b(?:heartgold|soulsilver|heart gold|soul silver)\b/, 100, 'Pokémon HeartGold / SoulSilver (DS)'), G(/\bpokemon\b.*\b(?:noire|blanche|noir|blanc) 2\b/, 80, 'Pokémon Noire 2 / Blanche 2 (DS)'),
  G(/\bpokemon\b.*\bplatine\b/, 70, 'Pokémon Platine (DS)'), G(/\bpokemon\b.*\b(?:noire|blanche|noir|blanc)\b/, 45, 'Pokémon Noire / Blanche (DS)'), G(/\bpokemon\b.*\b(?:diamant|perle)\b(?!.*etincelant|.*scintillante)/, 30, 'Pokémon Diamant / Perle (DS)'),
  G(/\bpokemon\b.*\bcolosseum\b/, 65, 'Pokémon Colosseum (GameCube)'), G(/\bpokemon\b.*\bxd\b/, 75, 'Pokémon XD (GameCube)'),
  G(/\bsmash\b.*\bmelee\b|\bmelee\b.*\bsmash\b/, 45, 'Smash Bros Melee (GameCube)'), G(/\bmario kart\b.*\bdouble dash\b/, 45, 'Mario Kart Double Dash (GameCube)'),
  G(/\bzelda\b.*\b(?:wind waker|twilight)\b.*\bgamecube\b|\bgamecube\b.*\bzelda\b/, 45, 'Zelda (GameCube)'),
  G(/\bocarina\b|\bmajora\b/, 30, 'Zelda N64'), G(/\bmario 64\b|\bsuper mario 64\b/, 30, 'Super Mario 64'),
  // Switch
  G(/\bpokemon\b.*\b(?:ecarlate|violet)\b/, 30, 'Pokémon Écarlate / Violet', 'switch'), G(/\bpokemon\b.*\b(?:legendes|legends)\b.*\barceus\b|\barceus\b/, 30, 'Pokémon Légendes Arceus', 'switch'),
  G(/\bpokemon\b.*\b(?:legendes|legends)\b.*\bz ?a\b/, 40, 'Pokémon Légendes Z-A', 'switch'),
  G(/\bpokemon\b.*\b(?:epee|bouclier)\b/, 25, 'Pokémon Épée / Bouclier', 'switch'), G(/\bpokemon\b.*\b(?:diamant etincelant|perle scintillante)\b/, 28, 'Pokémon Diamant Étincelant / Perle Scintillante', 'switch'),
  G(/\bpokemon\b.*\blet ?s go\b/, 25, 'Pokémon Let\'s Go', 'switch'),
  G(/\btears of the kingdom\b|\btotk\b/, 35, 'Zelda Tears of the Kingdom', 'switch'), G(/\bbreath of the wild\b|\bbotw\b/, 30, 'Zelda Breath of the Wild', 'switch'),
  G(/\bzelda\b.*\b(?:echoes|link ?s awakening|skyward)\b/, 30, 'Zelda (Switch)', 'switch'),
  G(/\bmario kart (?:8|world)\b/, 32, 'Mario Kart 8 Deluxe', 'switch'), G(/\bsmash\b.*\bultimate\b/, 35, 'Smash Bros Ultimate', 'switch'),
  G(/\bmario\b.*\bwonder\b/, 38, 'Super Mario Bros Wonder', 'switch'), G(/\bmario\b.*\bodyssey\b/, 28, 'Super Mario Odyssey', 'switch'), G(/\bmario party\b/, 33, 'Mario Party', 'switch'),
  G(/\banimal crossing\b/, 30, 'Animal Crossing', 'switch'), G(/\bsplatoon 3\b/, 28, 'Splatoon 3', 'switch'), G(/\bluigi ?s mansion\b/, 30, 'Luigi\'s Mansion', 'switch'),
  G(/\bxenoblade\b/, 33, 'Xenoblade', 'switch'), G(/\bmetroid\b/, 28, 'Metroid', 'switch'), G(/\bkirby\b/, 28, 'Kirby', 'switch'), G(/\bdonkey kong\b/, 30, 'Donkey Kong', 'switch'),
  G(/\bmario\b.*\b(?:3d world|bowser)\b/, 30, 'Mario 3D World', 'switch'), G(/\bpikmin\b/, 30, 'Pikmin', 'switch'), G(/\bfire emblem\b/, 30, 'Fire Emblem', 'switch'),
  // PS5
  G(/\bastro ?bot\b/, 35, 'Astro Bot', 'ps5'), G(/\bspider ?man 2\b/, 25, 'Spider-Man 2', 'ps5'), G(/\bgod of war\b.*\bragnarok\b/, 20, 'God of War Ragnarök', 'ps5'),
  G(/\belden ring\b/, 20, 'Elden Ring', 'ps5'), G(/\bgran turismo 7\b/, 20, 'Gran Turismo 7', 'ps5'), G(/\bhogwarts\b/, 20, 'Hogwarts Legacy', 'ps5'),
  G(/\bgta (?:v|5)\b/, 14, 'GTA V', 'ps5'), G(/\bblack myth\b|\bwukong\b/, 28, 'Black Myth Wukong', 'ps5'),
];
// Prix d'un jeu (ou d'un lot) dans une recherche 🎮 ; null si on ne sait pas l'estimer
function gameRef(t) {
  const plat = (PLAT.find(([, rx]) => rx.test(t)) || [])[0];
  const lot = t.match(/\blot (?:de )?(\d{1,3}) ?jeux\b|\b(\d{1,3}) jeux\b/);
  if (lot) {
    const n = +(lot[1] || lot[2]); const unit = (PLAT.find(([k]) => k === plat) || [])[2];
    if (unit && n >= 3 && n <= 200) return { p: Math.round(n * unit * 0.8), label: `Lot de ${n} jeux ${plat.toUpperCase()} (~${unit} €/jeu)`, estimate: true };
    return null;
  }
  if (/\b(?:console|manettes?|joy ?cons?)\b/.test(t)) return null; // une console dans une recherche jeux : pas de cote jeu
  for (const g of GAMES) if (g.rx.test(t) && (!g.plat || !plat || g.plat === plat || (g.plat === 'switch' && plat === 'switch'))) {
    const boxed = /\b(?:complet|cib|boite|notice|neuf|blister)\b/.test(t) && !g.plat ? 1.4 : 1; // rétro complet en boîte
    return { p: Math.round(g.p * boxed), label: g.label + (boxed > 1 ? ' complet' : '') };
  }
  return null;
}

// Renvoie { p, label, vague? } ou null si le modèle n'est pas identifiable avec certitude
function refFor(text, cat) {
  const t = N(text);
  if (cat === 'jeux') return gameRef(t);
  // Cartes graphiques : carte seule, ou PC complet (estimation : la carte fait l'essentiel du prix)
  if (cat === 'informatique' || /\b(?:rtx|gtx|radeon|rx \d)\b/.test(t)) {
    for (const g of gpuRules) if (g.re.test(t)) {
      if (PC.test(t) && !/\bmacbook\b/.test(t)) return { p: Math.round(g.p * 1.5 + 150), label: `PC avec ${g.label} (estimation)`, estimate: true };
      return { p: g.p, label: g.label };
    }
  }
  // Lot de jeux : valeur à la pièce (~5 € le jeu en revente groupée prudente)
  const lot = t.match(/\blot (?:de )?(\d{1,3}) ?jeux\b|\b(\d{1,3}) jeux\b/);
  if (lot && !/\b(?:ps5|switch 2)\b/.test(t)) { const n = +(lot[1] || lot[2]); if (n >= 8 && n <= 300) return { p: n * 5, label: `Lot de ${n} jeux (~5 €/jeu)`, estimate: true }; }
  for (const x of RULES) {
    if (!x.rx.test(t)) continue;
    let p = x.p;
    if (x.storage) p = Math.round(p * (/\b(?:2 ?to|2 ?tb)\b/.test(t) ? 1.4 : /\b(?:1 ?to|1 ?tb)\b/.test(t) ? 1.3 : /\b512 ?(?:go|gb)?\b/.test(t) ? 1.2 : /\b256 ?(?:go|gb)?\b/.test(t) && !/ultra|fold/.test(t) ? 1.1 : 1));
    if (/\b(?:ps5|switch|steam deck)\b/.test(t) && BUNDLE.test(t)) p += 30; // jeux / 2e manette : un peu plus
    return { p, label: x.label, vague: !!x.vague };
  }
  return null;
}

module.exports = { refFor, N };

// ---------- Mode « À réparer » ----------
// Pannes courantes et ce qu'elles coûtent à réparer (pièce si tu le fais toi-même / réparateur).
// Une panne non identifiée = trop risqué, jamais proposé comme Pépite.
const FIX = [
  // consoles
  { m: /\bps5\b/, rx: /\bhdmi\b|pas d.?image|pas d.?affichage|[ée]cran noir/, label: 'port HDMI', diy: 15, pro: 90 },
  { m: /\bps5\b/, rx: /lecteur|ne lit (?:pas|plus)|disques?/, label: 'lecteur de disque', diy: 45, pro: 90 },
  { m: /\bps5\b/, rx: /surchauff|ventil|bruit|s.?[ée]teint (?:tout seul|seule)|p[aâ]te thermique/, label: 'surchauffe / ventilateur', diy: 15, pro: 60 },
  { m: /\bps5\b/, rx: /mode sans [ée]chec|boucle|mise [àa] jour|logiciel|bloqu[ée]e? au d[ée]marrage/, label: 'logiciel (réinstallation)', diy: 0, pro: 30 },
  { m: /\bswitch\b/, rx: /[ée]cran (?:cass|fissur|bris)|vitre/, label: 'écran / vitre', diy: 35, pro: 80 },
  { m: /\bswitch\b/, rx: /(?:ne )?charge (?:pas|plus)|chargement|usb ?c|port de charge|ne s.?allume (?:pas|plus)/, label: 'charge (port USB-C / puce)', diy: 20, pro: 70 },
  { m: /\bswitch\b/, rx: /lecteur (?:de )?(?:cartouche|jeu|carte)|ne lit (?:pas|plus)/, label: 'lecteur de cartouche', diy: 12, pro: 50 },
  { m: /\bswitch\b/, rx: /joy.?con|drift/, label: 'Joy-Con (drift)', diy: 8, pro: 30 },
  { m: /\bsteam deck\b/, rx: /[ée]cran|joystick|drift|ventil|ssd/, label: 'écran / joystick / ventilateur', diy: 30, pro: 90 },
  // ordinateurs
  { m: /\bmacbook\b/, rx: /[ée]cran (?:cass|fissur|ray|ligne)|dalle/, label: 'écran', diy: 180, pro: 350 },
  { m: /\bmacbook\b/, rx: /clavier|touche/, label: 'clavier', diy: 60, pro: 180 },
  { m: /\bmacbook\b/, rx: /batterie|ne tient (?:pas|plus) la charge|gonfl/, label: 'batterie', diy: 60, pro: 140 },
  { m: /\bmacbook\b/, rx: /ne charge (?:pas|plus)|magsafe|port usb/, label: 'charge', diy: 25, pro: 120 },
  { m: /\b(?:pc|tour|ordinateur|config)\b/, rx: /ne d[ée]marre (?:pas|plus)|ne s.?allume (?:pas|plus)|alim(?:entation)?/, label: 'alimentation (le plus fréquent)', diy: 50, pro: 90 },
  { m: /\b(?:pc|tour|ordinateur|config)\b/, rx: /windows|logiciel|[ée]cran bleu|bsod|formater/, label: 'logiciel (réinstallation Windows)', diy: 0, pro: 40 },
  { m: /\b(?:pc|tour|ordinateur|config)\b/, rx: /\bssd\b|disque dur/, label: 'disque / SSD', diy: 40, pro: 70 },
  { m: /\b(?:pc|tour|ordinateur|config)\b/, rx: /\bram\b|m[ée]moire/, label: 'mémoire RAM', diy: 30, pro: 60 },
  { m: /\b(?:pc|tour|ordinateur|config|portable)\b/, rx: /ventil|surchauff|bruit/, label: 'ventilateur / surchauffe', diy: 15, pro: 50 },
];
// Pannes qu'on ne répare pas (ou pas légalement) : on n'achète pas
const NOFIX = /icloud|bloqu[ée]e? (?:compte|apple|icloud|activation)|verrou d.?activation|\bbanni|\bban\b|carte m[èe]re|\bapu\b|court.?circuit|oxyd|liquide|\bdans l.eau\b|noy[ée]|fondu|br[ûu]l|vol[ée]e?\b|sans papiers|pi[èe]ces manquantes|bo[iî]te vide/;
const BROKEN = /\bhs\b|en panne|pour pi[èe]ces|[àa] r[ée]parer|ne marche (?:pas|plus)|ne fonctionne (?:pas|plus)|d[ée]fectueu|cass[ée]|fissur|probl[èe]me|bug|ne s.?allume|ne d[ée]marre|ne charge|ne lit|[ée]cran noir|pas d.?image/;

// Renvoie { broken, fixable, label, diy, pro } d'après le titre + la description
function diagnose(text) {
  const t = N(text);
  if (!BROKEN.test(t)) return { broken: false };
  if (NOFIX.test(t)) return { broken: true, fixable: false, label: 'panne non réparable (carte mère, liquide, compte bloqué ou banni)' };
  const hits = FIX.filter((f) => f.m.test(t) && f.rx.test(t));
  if (!hits.length) return { broken: true, fixable: false, label: 'panne non précisée : trop risqué' };
  const worst = hits.reduce((a, b) => (b.pro > a.pro ? b : a));
  return { broken: true, fixable: true, label: hits.map((h) => h.label).join(' + '), diy: hits.reduce((n, h) => n + h.diy, 0), pro: hits.reduce((n, h) => n + h.pro, 0), worst: worst.label };
}

module.exports.diagnose = diagnose;

// ---------- Voitures (≤ 2 000 € à l'achat) ----------
// Prix de revente réaliste par modèle et par année (essence, < 190 000 km), tiré des annonces Leboncoin France entière
// relevées le 4/12/2026 (40e centile des prix demandés × 0,85). À rafraîchir de temps en temps.
const CAR = {"107": {"2005": 1600, "2006": 1650, "2007": 1700, "2008": 1700, "2009": 2100, "2010": 2400, "2011": 2900, "2012": 2900, "2013": 4200, "2014": 4700}, "207": {"2006": 1700, "2007": 1700, "2008": 1700, "2009": 1700, "2010": 1700, "2011": 2450, "2012": 3000, "2013": 3400, "2014": 3800}, "twingo": {"2005": 1300, "2006": 1300, "2007": 1600, "2008": 1700, "2009": 2100, "2010": 2300, "2011": 3400, "2012": 3750, "2013": 3800, "2014": 4700}, "picanto": {"2005": 1700, "2006": 1700, "2007": 1700, "2008": 2550, "2009": 2550, "2010": 3150, "2011": 3400, "2012": 3400, "2013": 3800, "2014": 4100}, "c1": {"2005": 1350, "2006": 1550, "2007": 1650, "2008": 2300, "2009": 2300, "2010": 2400, "2011": 2800, "2012": 3250, "2013": 3250, "2014": 3250}, "c3": {"2005": 1600, "2006": 1700, "2007": 1700, "2008": 1700, "2009": 2400, "2010": 3550, "2011": 3800, "2012": 3800, "2013": 3800, "2014": 3800}, "aygo": {"2005": 1700, "2006": 1700, "2007": 3000, "2008": 3000, "2009": 3000, "2010": 3400, "2011": 3650, "2012": 4000, "2013": 4250, "2014": 4250}, "polo": {"2005": 2100, "2006": 2100, "2007": 2100, "2008": 2550, "2009": 3800, "2010": 3800, "2011": 3800, "2012": 4700, "2013": 4700, "2014": 4700}, "yaris": {"2005": 1550, "2006": 1700, "2007": 3400, "2008": 3650, "2009": 4250, "2010": 4250, "2011": 4250, "2012": 4250, "2013": 4250, "2014": 4250}, "corsa": {"2005": 1200, "2006": 1300, "2007": 1450, "2008": 1700, "2009": 1700, "2010": 2950, "2011": 3000, "2012": 3400, "2013": 3400, "2014": 4100}, "fiesta": {"2005": 1450, "2006": 1450, "2007": 1450, "2008": 1550, "2009": 2700, "2010": 3750, "2011": 3750, "2012": 3750, "2013": 4250, "2014": 4250}, "panda": {"2005": 1450, "2006": 1450, "2007": 1500, "2008": 1600, "2009": 1800, "2010": 2200, "2011": 2550, "2012": 3300, "2013": 4000, "2014": 4150}, "clio": {"2005": 1450, "2006": 1450, "2007": 1450, "2008": 1700, "2009": 1850, "2010": 2900, "2011": 3250, "2012": 3300, "2013": 3800, "2014": 5100}, "i10": {"2006": 3400, "2007": 3400, "2008": 3400, "2009": 3400, "2010": 3400, "2011": 3400, "2012": 3800, "2013": 4100, "2014": 4250}, "sandero": {"2007": 2550, "2008": 2550, "2009": 2700, "2010": 3250, "2011": 3800, "2012": 4000, "2013": 4000, "2014": 4000}};
const CAR_RX = [['twingo', /\btwingo\b/], ['clio', /\bclio\b/], ['c1', /\bc1\b/], ['107', /\b107\b/], ['aygo', /\baygo\b/], ['yaris', /\byaris\b/],
  ['207', /\b207\b/], ['picanto', /\bpicanto\b/], ['fiesta', /\bfiesta\b/], ['corsa', /\bcorsa\b/], ['polo', /\bpolo\b/], ['sandero', /\bsandero\b/],
  ['c3', /\bc3\b/], ['panda', /\bpanda\b/], ['i10', /\bi10\b/]];
function carCote(text, year, km) {
  const t = N(text); const hit = CAR_RX.find(([, rx]) => rx.test(t)); if (!hit || !year) return null;
  const row = CAR[hit[0]]; if (!row) return null;
  const ys = Object.keys(row).map(Number); const y = Math.max(Math.min(year, Math.max(...ys)), Math.min(...ys));
  let p = row[y]; if (!p) return null;
  if (km) { if (km > 150000) p *= 1 - Math.min(0.3, ((km - 150000) / 20000) * 0.1); else if (km < 100000) p *= 1.08; }
  return { p: Math.round(p / 50) * 50, label: `${hit[0].replace(/^\w/, (c) => c.toUpperCase())} ${year}${km ? ' · ' + Math.round(km / 1000) + ' 000 km' : ''}`, car: true };
}
module.exports.carCote = carCote;
