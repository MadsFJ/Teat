// Små rettelser i sidens egen kode, så webshopvarer ikke vises som tilbudsavis med afstand.
export const SIDEFIL = "page-0e57cb666cfbc8c9.js";
export const VERSION = "web2";
const NOTE = "Priserne kommer fra butikkernes tilbudsaviser via eTilbudsavis. Varer uden for tilbud er ikke med.";
const NY_NOTE = "Priserne kommer fra butikkernes tilbudsaviser via eTilbudsavis og fra udvalgte specialbutikkers webshops.";

// Knap på forsiden. HTML og kode skal give præcis samme indhold.
const KNAP_HTML = '<a class="btn btn-me" href="/soeg-nettet" style="display:flex;margin-bottom:16px">Søg på hele nettet</a>';
const KNAP_KODE = '(0,n.jsx)("a",{className:"btn btn-me",href:"/soeg-nettet",style:{display:"flex",marginBottom:16},children:"Søg på hele nettet"},"net")';

const RETTELSER = [
  ["radius_km:String(t>25?50:25)}", 'radius_km:String(t>25?50:25),web:"1"}'],
  ["(l.lat,l.lng,e.lat,e.lng)]));return e.offers", "(l.lat,l.lng,e.web?l.lat:e.lat,e.web?l.lng:e.lng)]));return e.offers"],
  ['if("distance"===l)return r.sort((e,l)=>', 'if("distance"===l)return r.sort((e,l)=>!!e.web-!!l.web||'],
  ["children:p(u.near[0].km)", 'children:u.web?"Webshop":p(u.near[0].km)'],
  ["children:p(d)", 'children:l.web?"Webshop":p(d)'],
  ["children:p(e.near[0].km)", 'children:e.web?"Webshop":p(e.near[0].km)'],
  ["children:p(t)", 'children:l.web?"Sendes til hele landet":p(t)'],
  ["return eU.near.slice(0,8)", "return eU.near.filter(e=>!e.store.web).slice(0,8)"],
  ["for(let l of[...eV,...eI]){", "for(let l of[...eV,...eI]){if(l.web)continue;"],
  ["let t=v(e.validTo,l);return t<=0", 'if(e.web)return{tone:"normal",label:"På lager i webshop"};let t=v(e.validTo,l);return t<=0'],
  [/children:\[l\.dealer\.name," t(?:æ|\\xe6)t p(?:å|\\xe5) dig"\]/, 'children:l.web?[l.dealer.name," på nettet"]:[l.dealer.name," tæt på dig"]'],
  [/children:("Tilbuddet g(?:æ|\\xe6)lder i butikker med denne avis\.[^"]*")/, 'children:l.web?"Pris og lager er læst i butikkens webshop. Fragt er ikke med i prisen.":$1'],
  [':"Prisen er fra tilbudsavisen"', ':l.web?"Prisen er fra butikkens webshop":"Prisen er fra tilbudsavisen"'],
  ['" via eTilbudsavis."', 'l.web?"":" via eTilbudsavis."'],
  ['children:"Se avisen"', 'children:l.web?"Gå til varen":"Se avisen"'],
  ["s&&(0,n.jsx)(\"a\",{href:o,", "s&&!l.web&&(0,n.jsx)(\"a\",{href:o,"],
  ['"aria-label":"Find vej til ".concat(c,', '"aria-label":(l.web?"Gå til ":"Find vej til ").concat(c,'],
  ['href:s?"https://maps.apple.com/?daddr=".concat(i):o', 'href:l.web?a.source.url:s?"https://maps.apple.com/?daddr=".concat(i):o'],
  ['"Find vej"]', 'l.web?"Gå til webshop":"Find vej"]'],
  [`children:"${NOTE}"`, `children:[${KNAP_KODE},"${NY_NOTE}"]`],
];

/** Returnerer den rettede kode, eller null hvis siden er ændret, så rettelserne ikke passer. */
export function retKode(kode) {
  for (const [fra, til] of RETTELSER) {
    const antal = typeof fra === "string" ? kode.split(fra).length - 1 : (kode.match(new RegExp(fra, "g")) ?? []).length;
    if (antal !== 1) return null;
    kode = typeof fra === "string" ? kode.replace(fra, () => til) : kode.replace(fra, til);
  }
  return kode;
}

export const retSide = (html) => html.replaceAll(SIDEFIL, `${SIDEFIL}?v=${VERSION}`).replaceAll(NOTE, KNAP_HTML + NY_NOTE);
