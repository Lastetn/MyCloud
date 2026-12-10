const $ = id => document.getElementById(id);
const liste = $('liste'), vide = $('vide'), chemin = $('chemin'), recherche = $('recherche');
const LIMITE = 50 * 1024 * 1024;
let rel = '';
let branche = 'main';
let distant = new Map(); // chemin -> { sha, taille }
let local = new Map();   // chemin -> { sha, taille }

const LIBELLES = {
  synchro: ['✓ Synchronisé', 'ok'],
  local: ['⬆ Sur le téléphone seulement', 'attente'],
  modifie: ['⬆ Modifié, à envoyer', 'attente'],
  distant: ['☁ Sur GitHub seulement', 'distant'],
  'trop-gros': ['Trop gros pour GitHub', 'alerte'],
};

// ---------- Réglages (propres à ce navigateur) ----------
const conf = {
  lire() { try { return JSON.parse(localStorage.getItem('monCloud') || '{}'); } catch { return {}; } },
  ecrire(v) { try { localStorage.setItem('monCloud', JSON.stringify(v)); } catch {} },
};

const setStatut = t => { $('statut').textContent = t; };
const span = (cls, txt) => { const s = document.createElement('span'); s.className = cls; s.textContent = txt; return s; };
function bouton(txt, fn, cls = '') {
  const b = document.createElement('button');
  b.textContent = txt; b.className = cls; b.onclick = fn;
  return b;
}

// ---------- GitHub ----------
async function gh(chemin, opts = {}) {
  const c = conf.lire();
  if (!c.depot || !c.token) throw new Error('renseigne le dépôt et le token (⚙).');
  const r = await fetch(`https://api.github.com/repos/${c.depot}${chemin}`, {
    ...opts,
    headers: {
      Authorization: `Bearer ${c.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  if (!r.ok) throw new Error(`GitHub ${r.status} : ${(await r.text()).slice(0, 150)}`);
  return r.json();
}

// ---------- Outils de hachage et d'encodage ----------
async function shaBlob(buf) {
  const entete = new TextEncoder().encode(`blob ${buf.byteLength}\0`);
  const tout = new Uint8Array(entete.length + buf.byteLength);
  tout.set(entete);
  tout.set(new Uint8Array(buf), entete.length);
  const h = await crypto.subtle.digest('SHA-1', tout);
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function versBase64(buf) {
  const u = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

function depuisBase64(b64) {
  const s = atob(b64.replace(/\n/g, ''));
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}

// ---------- Stockage local du téléphone (OPFS) ----------
async function dossierPour(parts, creer) {
  let d = await navigator.storage.getDirectory();
  for (const p of parts) d = await d.getDirectoryHandle(p, { create: creer });
  return d;
}

async function fichierLocal(chemin, creer = false) {
  const parts = chemin.split('/');
  const nom = parts.pop();
  const d = await dossierPour(parts, creer);
  return d.getFileHandle(nom, { create: creer });
}

async function listerLocal(dir = null, prefixe = '', out = new Map()) {
  dir = dir || await navigator.storage.getDirectory();
  for await (const [nom, h] of dir.entries()) {
    const chemin = prefixe ? `${prefixe}/${nom}` : nom;
    if (h.kind === 'directory') await listerLocal(h, chemin, out);
    else out.set(chemin, await h.getFile());
  }
  return out;
}

// ---------- Actualisation : compare GitHub et le téléphone ----------
async function actualiser() {
  setStatut('Lecture de GitHub…');
  let erreur = '';
  try {
    const info = await gh('');
    branche = info.default_branch;
    const arbre = await gh(`/git/trees/${encodeURIComponent(branche)}?recursive=1`);
    distant = new Map(arbre.tree.filter(e => e.type === 'blob').map(e => [e.path, { sha: e.sha, taille: e.size }]));
  } catch (e) {
    erreur = e.message;
    distant = new Map();
  }
  local = new Map();
  for (const [chemin, f] of await listerLocal()) {
    local.set(chemin, { taille: f.size, sha: f.size > LIMITE ? null : await shaBlob(await f.arrayBuffer()) });
  }
  setStatut(erreur ? 'Erreur : ' + erreur : `${distant.size} fichier(s) sur GitHub · ${local.size} sur le téléphone`);
  afficher();
}

function statutDe(chemin) {
  const d = distant.get(chemin), l = local.get(chemin);
  if (l && l.sha === null) return 'trop-gros';
  if (l && !d) return 'local';
  if (!l && d) return 'distant';
  return l.sha === d.sha ? 'synchro' : 'modifie';
}

// ---------- Affichage du dossier courant ----------
function afficher() {
  chemin.textContent = '/' + rel;
  const pre = rel ? rel + '/' : '';
  const q = recherche.value.toLowerCase();
  const dossiers = new Map();
  const fichiers = [];
  const ajouterDossier = nom => { if (!dossiers.has(nom)) dossiers.set(nom, []); return dossiers.get(nom); };

  for (const chemin of new Set([...distant.keys(), ...local.keys()])) {
    if (!chemin.startsWith(pre)) continue;
    const reste = chemin.slice(pre.length);
    const i = reste.indexOf('/');
    if (i === -1) fichiers.push({ chemin, nom: reste, statut: statutDe(chemin) });
    else ajouterDossier(reste.slice(0, i)).push({ chemin, statut: statutDe(chemin) });
  }

  const entrees = [
    ...[...dossiers].sort((a, b) => a[0].localeCompare(b[0])).map(([nom, fs]) => ({ dossier: true, nom, fs })),
    ...fichiers.sort((a, b) => a.nom.localeCompare(b.nom)),
  ].filter(e => e.nom.toLowerCase().includes(q));

  liste.innerHTML = '';
  vide.hidden = entrees.length > 0;
  for (const e of entrees) liste.append(e.dossier ? ligneDossier(e) : ligneFichier(e));
}

function ligneFichier(f) {
  const li = document.createElement('li');
  const [txt, cls] = LIBELLES[f.statut];
  const actions = document.createElement('span');
  actions.className = 'actions-ligne';
  if (f.statut === 'distant') actions.append(bouton('⬇ Télécharger', () => lot([f.chemin], telecharger), 'petit'));
  if (f.statut === 'local' || f.statut === 'modifie') actions.append(bouton('⬆ Envoyer', () => lot([f.chemin], envoyer), 'petit'));
  if (f.statut !== 'distant' && f.statut !== 'trop-gros') actions.append(bouton('Retirer du téléphone', () => retirer(f.chemin, f.nom), 'petit rouge'));
  li.append(span('nom', '📄 ' + f.nom), span('badge ' + cls, txt), actions);
  return li;
}

function ligneDossier(d) {
  const li = document.createElement('li');
  const chemin = (rel ? rel + '/' : '') + d.nom;
  const statuts = d.fs.map(f => f.statut);
  let txt = '', cls = '';
  if (statuts.includes('distant')) [txt, cls] = ['☁ Contient des fichiers GitHub', 'distant'];
  else if (statuts.some(s => s === 'local' || s === 'modifie')) [txt, cls] = ['⬆ Envoi en attente', 'attente'];
  else [txt, cls] = ['✓ Synchronisé', 'ok'];

  const nom = span('nom', '📁 ' + d.nom);
  nom.onclick = () => { rel = chemin; recherche.value = ''; afficher(); };
  const actions = document.createElement('span');
  actions.className = 'actions-ligne';
  const distants = d.fs.filter(f => f.statut === 'distant').map(f => f.chemin);
  const enAttente = d.fs.filter(f => f.statut === 'local' || f.statut === 'modifie').map(f => f.chemin);
  if (distants.length) actions.append(bouton(`⬇ Tout (${distants.length})`, () => lot(distants, telecharger), 'petit'));
  if (enAttente.length) actions.append(bouton(`⬆ Tout (${enAttente.length})`, () => lot(enAttente, envoyer), 'petit'));
  li.append(nom, span('badge ' + cls, txt), actions);
  return li;
}

// ---------- Actions ----------
async function lot(chemins, action) {
  let fait = 0;
  const erreurs = [];
  for (const c of chemins) {
    setStatut(`${action === envoyer ? 'Envoi' : 'Téléchargement'} ${fait + 1}/${chemins.length} : ${c}`);
    try { await action(c); fait++; } catch (e) { erreurs.push(`${c} : ${e.message}`); }
  }
  setStatut(erreurs.length ? 'Erreur : ' + erreurs[0] : `${fait} fichier(s) traité(s)`);
  await actualiser();
}

async function envoyer(chemin) {
  const l = local.get(chemin);
  if (!l || l.sha === null) throw new Error('fichier absent ou trop gros');
  const f = await (await fichierLocal(chemin)).getFile();
  const corps = { message: `Sync ${chemin}`, content: versBase64(await f.arrayBuffer()), branch: branche };
  const d = distant.get(chemin);
  if (d) corps.sha = d.sha;
  const enc = chemin.split('/').map(encodeURIComponent).join('/');
  await gh(`/contents/${enc}`, { method: 'PUT', body: JSON.stringify(corps) });
}

async function telecharger(chemin) {
  const d = distant.get(chemin);
  const b = await gh(`/git/blobs/${d.sha}`);
  const h = await fichierLocal(chemin, true);
  const w = await h.createWritable();
  await w.write(depuisBase64(b.content));
  await w.close();
}

async function retirer(chemin, nom) {
  if (!confirm(`Retirer « ${nom} » du téléphone ?\nLa copie sur GitHub reste en place.`)) return;
  const parts = chemin.split('/');
  const nomFichier = parts.pop();
  const d = await dossierPour(parts, false);
  await d.removeEntry(nomFichier);
  await actualiser();
}

// ---------- Interface ----------
$('actualiser').onclick = actualiser;
$('reglages').onclick = () => { $('reglages-panel').hidden = !$('reglages-panel').hidden; };
$('enregistrer').onclick = async () => {
  const c = conf.lire();
  const depot = $('depot').value.trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(depot)) { setStatut('Format attendu : pseudo/nom-du-depot'); return; }
  conf.ecrire({ depot, token: $('token').value.trim() || c.token || '' });
  $('token').value = '';
  $('reglages-panel').hidden = true;
  await actualiser();
};
$('retour').onclick = () => { if (rel) { rel = rel.split('/').slice(0, -1).join('/'); afficher(); } };
recherche.oninput = afficher;

$('importer').onclick = () => $('fichier').click();
$('fichier').onchange = async e => {
  setStatut('Ajout des fichiers…');
  const chemins = [];
  for (const f of e.target.files) {
    const chemin = rel ? rel + '/' + f.name : f.name;
    const h = await fichierLocal(chemin, true);
    const w = await h.createWritable();
    await w.write(f);
    await w.close();
    chemins.push(chemin);
  }
  e.target.value = '';
  await lot(chemins, envoyer);
};

(async () => {
  const c = conf.lire();
  $('depot').value = c.depot || '';
  if (!c.depot || !c.token) {
    $('reglages-panel').hidden = false;
    setStatut('Renseigne ton dépôt et ton token pour commencer.');
  }
  await actualiser();
})();
