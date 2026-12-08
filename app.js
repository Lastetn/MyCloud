
const $ = id => document.getElementById(id);
const liste = $('liste'), vide = $('vide'), chemin = $('chemin'), recherche = $('recherche');
let pile = [];
let elements = [];

const racine = () => pile[pile.length - 1];

async function charger() {
  chemin.textContent = '/' + pile.slice(1).map(h => h.name).join('/');
  elements = [];
  for await (const [nom, h] of racine().entries()) elements.push({ nom, h });
  elements.sort((a, b) => (a.h.kind === 'file') - (b.h.kind === 'file') || a.nom.localeCompare(b.nom));
  afficher();
}

function afficher() {
  const filtre = recherche.value.toLowerCase();
  const res = elements.filter(e => e.nom.toLowerCase().includes(filtre));
  liste.innerHTML = '';
  vide.hidden = res.length > 0;
  for (const e of res) {
    const li = document.createElement('li');
    const dossier = e.h.kind === 'directory';
    const nom = document.createElement('span');
    nom.className = 'nom';
    nom.textContent = (dossier ? '📁 ' : '📄 ') + e.nom;
    nom.onclick = () => dossier ? (pile.push(e.h), charger()) : exporter(e);

    const actions = document.createElement('span');
    if (!dossier) actions.append(bouton('⬇', () => exporter(e)));
    actions.append(bouton('🗑', () => supprimer(e), 'petit'));
    li.append(nom, actions);
    liste.append(li);
  }
}

function bouton(txt, fn, cls = '') {
  const b = document.createElement('button');
  b.textContent = txt;
  b.className = 'petit ' + cls;
  b.onclick = fn;
  return b;
}

$('retour').onclick = () => { if (pile.length > 1) { pile.pop(); charger(); } };

$('nouveau').onclick = async () => {
  const nom = prompt('Nom du dossier :');
  if (!nom) return;
  await racine().getDirectoryHandle(nom, { create: true });
  charger();
};

$('importer').onclick = () => $('fichier').click();

$('fichier').onchange = async e => {
  for (const f of e.target.files) {
    const h = await racine().getFileHandle(f.name, { create: true });
    const w = await h.createWritable();
    await w.write(f);
    await w.close();
  }
  e.target.value = '';
  charger();
};

async function exporter(e) {
  const f = await e.h.getFile();
  const url = URL.createObjectURL(f);
  const a = document.createElement('a');
  a.href = url;
  a.download = f.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function supprimer(e) {
  if (!confirm(`Supprimer « ${e.nom} » ?`)) return;
  await racine().removeEntry(e.nom, { recursive: true });
  charger();
}

recherche.oninput = afficher;

(async () => {
  pile = [await navigator.storage.getDirectory()];
  await charger();
})();
