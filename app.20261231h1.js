"use strict";
/* Vue invitée : lecture seule. La seule requête est GET /api/donnees.
   null veut dire « inconnu » et s'affiche « indisponible », jamais 0. */

const PERIODE_MS = 60000;
const PERIME_MS = 11 * 60000;          // deux envois de 5 minutes manqués
const PERIME_LS6_MS = 26 * 3600000;    // LS6 est recalculé une fois par jour
const CAPITAL = 100000, PLANCHER = 90000, PERTE_JOUR = 5000;
const PAGE_TRADES = 12;
const GROUPES = ["Fusion V", "Claude C", "Autonomes", "Séries I/R/S", "Série L", "Série D"];
const IND = "indisponible";

const $ = (id) => document.getElementById(id);
let donnees = null, panne = "", attente = false, vue = "tableau", choix = null, ls6Ouvert = false, montres = PAGE_TRADES, tour = 0;

/* ===== Outils : tout passe par des nœuds texte, jamais par du HTML ===== */
function h(balise, attributs, ...enfants) {
  const e = document.createElement(balise);
  for (const [k, v] of Object.entries(attributs || {})) {
    if (k === "class") e.className = v;
    else if (k === "onclick") e.addEventListener("click", v);
    else e.setAttribute(k, v);
  }
  e.append(...enfants.flat().filter((x) => x !== null));
  return e;
}
const connu = (n) => typeof n === "number";
const deux = new Intl.NumberFormat("fr-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rond = new Intl.NumberFormat("fr-CA", { maximumFractionDigits: 0 });
const usd = (n) => (connu(n) ? (Number.isInteger(n) ? rond : deux).format(n) + "\u00a0$" : IND); // montants reçus déjà arrondis
const usdTrade = (n) => (connu(n) ? deux.format(n) + "\u00a0$" : IND);
const nombre = (n, d = 5) => (connu(n) ? new Intl.NumberFormat("fr-CA", { maximumFractionDigits: d }).format(n) : IND);
const pct = (n) => (connu(n) ? nombre(n, 2) + "\u00a0%" : IND);
const avecSigne = (n, format) => (connu(n) ? (n > 0 ? "+" : n < 0 ? "−" : "") + format(Math.abs(n)) : IND);
const signe = (n) => avecSigne(n, usd);
const signeTrade = (n) => avecSigne(n, usdTrade);
const signePct = (n) => avecSigne(n, pct);
const ton = (n) => (!connu(n) ? "indispo" : Math.abs(n) < 0.005 ? "nul" : n > 0 ? "gain" : "perte");
const tonSens = (s) => (s === "ACHAT" || s === "LONG" ? "gain" : s ? "perte" : "indispo");
const ecart = (n, base) => (connu(n) && connu(base) ? n - base : null);
function toronto(iso) {
  if (!iso) return IND;
  return new Intl.DateTimeFormat("fr-CA", { timeZone: "America/Toronto", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}
function torontoTrade(iso) {
  if (!iso) return IND;
  return new Intl.DateTimeFormat("fr-CA", { timeZone: "America/Toronto", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}
const ageMs = (iso) => (iso ? Math.max(0, Date.now() - Date.parse(iso)) : null);
function age(iso) {
  const ms = ageMs(iso);
  if (ms === null) return IND;
  const m = Math.floor(ms / 60000);
  if (m < 1) return "moins d’une minute";
  if (m < 60) return m + " min";
  return m < 2880 ? Math.floor(m / 60) + " h " + String(m % 60).padStart(2, "0") : Math.floor(m / 1440) + " jours";
}
const perime = (iso, seuil) => { const ms = ageMs(iso); return ms === null || ms > seuil; };

const p = (texte, classe = "petit") => h("p", { class: classe }, texte);
const stat = (nom, valeur, classe = "") => h("div", null, h("dt", null, nom), h("dd", { class: valeur === IND ? "indispo" : classe }, valeur));
const pnl = (nom, n) => stat(nom, signe(n), ton(n));
const carte = (titre, ...enfants) => h("section", { class: "carte" }, h("h2", null, titre), ...enfants);
const etat = (...paires) => h("div", { class: "etat" }, paires.map(([k, v]) => h("span", null, k + " : ", h("b", null, v))));

/* Cellule : texte simple, ou [texte, classe]. */
function tableau(legende, noms, lignes) {
  const cellule = (c) => { const [t, k] = Array.isArray(c) ? c : [c, ""]; return h("td", { class: t === IND ? "indispo" : k }, t); };
  return h("div", { class: "defile", tabindex: "0", role: "region", "aria-label": legende },
    h("table", null,
      h("thead", null, h("tr", null, noms.map((n) => h("th", { scope: "col" }, n)))),
      h("tbody", null, lignes.map((l) => h("tr", null, l.map(cellule))))));
}
function liste(titre, rangs, vide, noms, ligne) {
  if (!rangs) return [h("h3", null, titre), p(IND, "indispo")];
  return [h("h3", null, `${titre} (${rangs.length})`), rangs.length ? tableau(titre, noms, rangs.map(ligne)) : p(vide)];
}
/* Une position ne montre que le symbole, le sens et le P&L : rien d'autre n'est reçu. */
const listePositions = (titre, rangs, vide) => liste(titre, rangs, vide, ["Symbole", "Sens", "P&L (% du capital)"],
  (x) => [x.symbole || IND, [x.sens || IND, tonSens(x.sens)], [signePct(x.pnl_pct), ton(x.pnl_pct)]]);
function jauge(nom, reste, total, note) {
  const piste = h("div", { class: "piste" + (reste === null ? " vide" : "") });
  if (reste !== null) {
    const part = Math.max(0, Math.min(100, reste / total * 100)), barre = h("i");
    barre.style.width = part + "%";
    barre.style.background = part < 25 ? "var(--perte)" : part < 50 ? "var(--alerte)" : "var(--gain)";
    piste.append(barre);
  }
  return h("div", { class: "jauge" },
    h("div", { class: "ligne" }, h("span", null, nom), h("span", { class: reste === null ? "indispo" : "" }, reste === null ? IND : usd(reste) + " restants")),
    piste, p(note));
}
function graphe(points, legende) {
  const connus = (points || []).filter((x) => x.jour && connu(x.equite));
  if (connus.length < 3) return h("div", { class: "absence" }, "Historique insuffisant : aucune courbe n’est tracée.");
  const t = connus.map((x) => Date.parse(x.jour)), v = connus.map((x) => x.equite);
  const t0 = Math.min(...t), dt = Math.max(Math.max(...t) - t0, 1), v0 = Math.min(...v), dv = Math.max(...v) - v0;
  const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg"), trace = document.createElementNS(ns, "path");
  trace.setAttribute("d", connus.map((x, i) => `${i ? "L" : "M"}${((t[i] - t0) / dt * 100).toFixed(2)},${(dv < 0.01 ? 50 : 92 - (v[i] - v0) / dv * 84).toFixed(2)}`).join(" "));
  for (const [k, x] of [["class", "graphe"], ["viewBox", "0 0 100 100"], ["preserveAspectRatio", "none"], ["role", "img"], ["aria-label", legende]]) svg.setAttribute(k, x);
  svg.append(trace);
  return svg;
}

function heureTrade(iso, statut, fermeture) {
  if (iso) return torontoTrade(iso);
  if (fermeture && statut === "ouvert") return "—";
  return IND;
}
function prixTrade(n, statut, sortie) {
  if (connu(n)) return nombre(n, 5);
  if (sortie && statut === "ouvert") return "—";
  return IND;
}
const tradeFerme = (ligne) => Boolean(ligne && ligne.statut && ligne.statut !== "ouvert");
function ficheTrade(ligne) {
  const ferme = tradeFerme(ligne);
  return h("article", { class: "trade" },
    h("div", { class: "trade-tete" },
      h("b", null, ligne.symbole || IND),
      h("span", { class: tonSens(ligne.sens) }, ligne.sens || IND),
      h("span", { class: "etat-trade" }, ferme ? "Fermé" : ligne.statut === "ouvert" ? "Ouvert" : IND)),
    h("dl", { class: "trade-grille" },
      stat("Ouvert", heureTrade(ligne.ouvert_a, ligne.statut, false)),
      stat("Fermé", heureTrade(ligne.ferme_a, ligne.statut, true)),
      stat("Volume", nombre(ligne.volume, 8)),
      stat("Entrée", prixTrade(ligne.entree, ligne.statut, false)),
      stat("Sortie", prixTrade(ligne.sortie, ligne.statut, true)),
      stat("Résultat", connu(ligne.resultat) ? signeTrade(ligne.resultat) : IND, ton(ligne.resultat))));
}
function historiqueBloc(rangs, fermesAttendus) {
  const blocs = [h("h3", null, "Historique des trades")];
  if (!rangs) {
    blocs.push(p("L’historique détaillé n’est pas dans les données reçues.", "petit"));
    return blocs;
  }
  const fermes = rangs.filter(tradeFerme).length;
  if (connu(fermesAttendus) && fermesAttendus > fermes) {
    blocs.push(p("Le détail des trades fermés n’est pas dans les données reçues.", "petit"));
  }
  if (!fermes) {
    blocs.push(p("Aucun trade fermé depuis la remise à zéro", "petit"));
  }
  if (!rangs.length) {
    blocs.push(p("Aucun trade."));
    return blocs;
  }
  const visibles = rangs.slice(0, montres);
  blocs.push(h("p", { class: "petit" }, `${rangs.length} trade${rangs.length > 1 ? "s" : ""}, du plus récent au plus ancien. Heures de Toronto.`));
  blocs.push(h("div", { class: "trades" }, visibles.map(ficheTrade)));
  if (rangs.length > visibles.length) {
    blocs.push(h("button", { type: "button", class: "suite", onclick: () => { montres += PAGE_TRADES; rendre(); } }, "Afficher les trades suivants"));
  }
  return blocs;
}

/* ===== Tableau : comptes du courtier ===== */
function carteCompte(c) {
  const plancherJour = connu(c.solde_debut_jour) ? c.solde_debut_jour - PERTE_JOUR : null;
  return h("section", { class: "carte" },
    h("div", { class: "tete" },
      h("span", { class: "etiq demo" }, c.demo ? `Démo FTMO · ${c.terminal}` : `${c.terminal} · type ${IND}`),
      p(c.disponible ? "Lu il y a " + age(c.lu_a) : "Données indisponibles")),
    p("Équité"), p(usd(c.equite), c.equite === null ? "grand indispo" : "grand"),
    h("dl", { class: "stats" },
      stat("Solde", usd(c.solde)),
      pnl("P&L du jour (Prague)", c.pnl_jour),
      pnl("Écart avec 100 000 $", ecart(c.equite, CAPITAL)),
      stat("Positions ouvertes", nombre(c.positions ? c.positions.length : null))),
    h("div", { class: "jauges" },
      jauge("Marge avant −5 % du jour", ecart(c.equite, plancherJour), PERTE_JOUR, plancherJour === null ? "Solde de début de journée inconnu." : `Plancher du jour : ${usd(plancherJour)}.`),
      jauge("Marge avant −10 % total", ecart(c.equite, PLANCHER), CAPITAL - PLANCHER, "Plancher : 90 000 $.")));
}
function vueTableau(d) {
  return [
    h("div", { class: "deux" }, (d.comptes || []).map(carteCompte)),
    ...(d.comptes || []).map((c) => carte(`Positions ouvertes · ${c.terminal}`,
      ...listePositions("Positions", c.positions, "Aucune position ouverte."))),
  ];
}

/* ===== Robots crypto : une carte par robot ===== */
function carteLs6(l) {
  const tete = h("div", { class: "tete" }, h("h2", null, "Robot crypto LS6"), h("span", { class: "etiq virt" }, "Simulation"));
  if (!l) return h("section", { class: "carte" }, tete, p(IND, "indispo"));
  const r = l.releve || {}, equite = connu(r.equite) ? r.equite : null, latent = connu(r.latent) ? r.latent : null;
  const ouvrir = () => { ls6Ouvert = true; montres = PAGE_TRADES; rendre(); const bloc = $("historique-ls6"); if (bloc) bloc.scrollIntoView({ block: "start" }); };
  return h("section", { class: "carte" }, tete,
    etat(["Instantané", toronto(l.etat_a) + ", heure de Toronto"], ["Âge", age(l.etat_a)], ["Test", `${l.test_debut || IND} au ${l.test_fin || IND}`]),
    p(`Équité fictive au relevé du ${toronto(r.t)}`), p(usd(equite), equite === null ? "grand indispo" : "grand"),
    h("dl", { class: "stats" },
      pnl("Écart avec le capital initial", ecart(equite, l.capital_initial)),
      stat("Capital initial", usd(l.capital_initial)),
      pnl("P&L latent au relevé", latent), pnl("P&L réalisé", l.pnl_realise),
      stat("Drawdown au relevé", pct(r.drawdown_pct)),
      stat("Arrêt d’urgence", l.arret_urgence === null ? IND : l.arret_urgence ? "Déclenché" : "Non déclenché", l.arret_urgence ? "perte" : "")),
    ...listePositions("Positions fictives", l.positions, "Aucune position ouverte."),
    h("button", { type: "button", class: "suite", "aria-expanded": String(ls6Ouvert), onclick: ouvrir }, ls6Ouvert ? "Historique des trades" : "Voir l’historique des trades"),
    ls6Ouvert ? h("div", { id: "historique-ls6", class: "historique" }, ...historiqueBloc(l.historique, null)) : null,
    h("h3", null, "Courbe d’équité fictive"), graphe(l.courbe, "Courbe d’équité fictive de LS6"));
}
const vueCrypto = (d) => [carteLs6(d.ls6)];

/* ===== Robots actions : aucune donnée pour l'instant ===== */
const vueActions = () => [carte("Robots actions", p("À venir"))];

/* ===== Testeur : comptes virtuels ===== */
const actif = (v) => v.trades > 0 || v.positions > 0;
const sansTrade = (v) => v.trades === 0 && v.positions === 0;
const nomDe = (v) => (v.nom || "Nom masqué");
const pnlV = (v, n) => (sansTrade(v) ? "Aucun trade" : signe(n));

function detail(v, positions) {
  const siens = positions && positions.filter((x) => x.variante === v.id), sans = sansTrade(v);
  const siFerme = (texte) => (sans ? "Aucun trade" : v.trades === 0 ? "aucun trade fermé" : texte);
  const fidelite = v.gabarit ? "Gabarit, aucun robot" : v.approximation === null ? IND : v.approximation ? "Approximation" : "Non signalée comme approximation";
  return h("section", { class: "carte detail", id: "detail" },
    h("div", { class: "tete" }, h("h2", null, nomDe(v)), h("span", { class: "etiq virt" }, v.replique ? `Réplique virtuelle de ${v.replique}` : "Virtuel")),
    p("Équité virtuelle"), p(usd(v.equite), v.equite === null ? "grand indispo" : "grand"),
    h("dl", { class: "stats" },
      stat("P&L virtuel du jour", pnlV(v, v.pnl_jour), sans ? "nul" : ton(v.pnl_jour)),
      stat("P&L virtuel total", pnlV(v, v.pnl_total), sans ? "nul" : ton(v.pnl_total)),
      stat("Solde virtuel", usd(v.solde)), stat("Trades fermés", nombre(v.trades)),
      stat("Taux de réussite", siFerme(pct(v.taux_reussite))), stat("Profit factor", siFerme(nombre(v.profit_factor, 2))),
      stat("Drawdown maximal", sans ? "Aucun trade" : usd(v.drawdown_max)), stat("Jours de trading", nombre(v.jours_trading)),
      stat("Phase simulée", nombre(v.phase)), stat("Statut", v.statut || IND), stat("Fidélité", fidelite)),
    ...listePositions("Positions simulées", siens, "Aucune position simulée ouverte."),
    h("div", { id: "historique-variante", class: "historique" }, ...historiqueBloc(v.historique, v.trades)));
}
function tuile(v) {
  return h("button", {
    type: "button", class: `tuile${actif(v) ? "" : " sans"}${v.statut === "BLOQUÉ JOUR" ? " bloque" : ""}${v.pnl_total < 0 ? " baisse" : actif(v) && v.pnl_total > 0 ? " hausse" : ""}`,
    "aria-pressed": String(v.id !== null && v.id === choix),
    onclick: () => { choix = v.id; montres = PAGE_TRADES; rendre(); const bloc = $("historique-variante"); if (bloc) bloc.scrollIntoView({ block: "start" }); },
  }, h("b", null, nomDe(v)), h("span", null, pnlV(v, v.pnl_total)));
}
function vueTesteur(d) {
  const t = d.testeur, vs = t && t.variantes;
  if (!vs) return [carte("Comptes virtuels", p(IND, "indispo"))];
  const choisie = vs.find((v) => v.id !== null && v.id === choix);
  const blocs = [...GROUPES, null].map((g) => {
    const m = vs.filter((v) => v.groupe === g);
    return m.length ? h("div", null, h("h3", null, `${g || "Groupe " + IND} · ${m.length} comptes`),
      h("div", { class: "tuiles" }, [...m.filter(actif), ...m.filter((v) => !actif(v))].map(tuile))) : null;
  });
  return [
    etat(["Marché", t.flux_direct === null ? IND : t.flux_direct ? "en direct" : "en défaut"]),
    h("div", { class: "compteurs" }, [[vs.filter(actif).length, "Avec trades ou positions"], [vs.filter(sansTrade).length, "Aucun trade"], [vs.filter((v) => v.statut === "BLOQUÉ JOUR").length, "Bloqués pour la journée"]]
      .map(([n, x]) => h("div", null, h("b", null, String(n)), h("span", null, x)))),
    choisie ? detail(choisie, t.positions) : null,
    carte(`Les ${vs.length} comptes virtuels`, p("Sélectionnez un robot pour ouvrir son historique."), ...blocs),
  ];
}

/* ===== Rendu, accès et actualisation ===== */
const VUES = { tableau: vueTableau, testeur: vueTesteur, crypto: vueCrypto, actions: vueActions };
function notesDe(d) {
  const notes = [];
  if (vue === "tableau") {
    if ((d.comptes || []).some((c) => c.disponible && perime(c.lu_a, PERIME_MS))) notes.push("Lecture périmée.");
    notes.push("Montants arrondis à 100 $ et P&L des positions à 0,1 %. « Indisponible » ne veut pas dire « aucune position ».");
  }
  if (vue === "testeur") {
    notes.push("SIMULATION · aucun ordre envoyé");
    notes.push("Comptes virtuels. Ils n’appartiennent ni à MT5 ni à MT6.");
    notes.push("Résultats provisoires : ne pas classer les variantes.");
    if (d.testeur && d.testeur.anomalie) notes.push("Le moteur signale une anomalie : chiffres à lire avec prudence.");
  }
  if (vue === "crypto") {
    notes.push("SIMULATION · aucun ordre envoyé");
    notes.push("Paper trading : montants fictifs.");
    if (d.ls6 && perime(d.ls6.etat_a, PERIME_LS6_MS)) notes.push("Instantané LS6 périmé.");
  }
  return notes;
}
function rendre() {
  for (const b of document.querySelectorAll("[data-vue]")) {
    if (b.dataset.vue === vue) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  }
  const messages = [];
  if (panne) messages.push(p(panne + (donnees ? " Dernières données reçues affichées." : ""), "note"));
  if (!panne && attente) messages.push(p("En attente des premières données.", "note"));
  if (!panne && !attente && !donnees) messages.push(p("Chargement…", "note"));
  if (donnees) {
    if (perime(donnees.envoye_a, PERIME_MS)) messages.push(p(donnees.envoye_a ? "Données périmées : dernier envoi il y a " + age(donnees.envoye_a) + "." : "Heure d’envoi des comptes inconnue.", "note"));
    const notes = notesDe(donnees);
    if (notes.length) messages.push(p(notes.join(" "), "note"));
    messages.push(etat(["Données envoyées", toronto(donnees.envoye_a) + ", heure de Toronto"], ["Âge", age(donnees.envoye_a)], ["Mise à jour", "chaque minute"]));
  }
  // « Robots actions » n'affiche que « À venir » : l'âge des données n'y a pas de sens.
  $("messages").replaceChildren(...(vue === "actions" && donnees ? [] : messages));
  const blocs = donnees ? VUES[vue](donnees) : [];
  $("contenu").replaceChildren(...blocs.filter((x) => x !== null));
}
async function charger() {
  const moi = ++tour;
  let reponse, corps;
  try {
    reponse = await fetch("https://ghost-phoenix-invite.apps.grok.bot/api/donnees", { cache: "no-store", credentials: "omit", signal: AbortSignal.timeout(15000) });
    if (reponse.ok) corps = await reponse.json();
  } catch { reponse = null; }
  if (moi !== tour) return; // une demande plus récente a pris le relais
  if (corps && corps.etat === "attente") { donnees = null; attente = true; panne = ""; }
  else if (corps && corps.format === "invite-2") { donnees = corps; attente = false; panne = ""; }
  else panne = reponse ? "Données indisponibles." : "Serveur injoignable.";
  rendre();
}

for (const b of document.querySelectorAll("[data-vue]")) b.addEventListener("click", () => { vue = b.dataset.vue; montres = PAGE_TRADES; rendre(); scrollTo(0, 0); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) charger(); });
setInterval(() => { if (!document.hidden) charger(); }, PERIODE_MS);
rendre();
charger();
