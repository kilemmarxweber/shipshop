/**
 * Données du seed boutiques (scripts/seedshop.ts).
 *
 * CATALOG : chaque entrée = un article réel photographié dans le dossier
 * d'uploads (UPLOAD_DIR). Les noms de fichiers sont gardés tels quels pour que
 * le même dossier puisse être copié sur le VPS (/var/www/chipshop-uploads).
 */

export type CatalogKind =
  | "femme"
  | "soiree"
  | "bureau"
  | "casual"
  | "enfant"
  | "sac"
  | "nuit"
  | "meuble";

export type CatalogItem = {
  key: string;
  kind: CatalogKind;
  title: string;
  category: "Mode" | "Maison" | "Tech";
  /** Prix USD min / max. */
  min: number;
  max: number;
  colors: string[];
  sizes: string[];
  /** Fichiers (images ou vidéo) à la racine du dossier d'uploads. */
  files: string[];
};

export const CATALOG: CatalogItem[] = [
  { key: "blouses-fluides", kind: "femme", title: "Blouse fluide manches chauve-souris", category: "Mode", min: 12, max: 25, colors: ["Beige","Bordeaux","Rose poudré","Vert"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261017-201808.jpg"] },
  { key: "ensemble-imprime-jupe", kind: "femme", title: "Ensemble top et jupe longue imprimés", category: "Mode", min: 25, max: 45, colors: ["Multicolore"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261017-201812.jpg"] },
  { key: "robe-ceremonie-fuchsia", kind: "soiree", title: "Robe de cérémonie fuchsia avec veste", category: "Mode", min: 45, max: 90, colors: ["Fuchsia"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261017-201837.jpg"] },
  { key: "debardeurs-cotele", kind: "nuit", title: "Débardeur côtelé (lot de couleurs)", category: "Mode", min: 5, max: 12, colors: ["Orange","Vert anis","Blanc","Noir"], sizes: ["S","M","L"],
    files: ["Screenshot_20261017-202455.jpg"] },
  { key: "robe-tulle-degradee", kind: "femme", title: "Robe portefeuille jupe tulle dégradée", category: "Mode", min: 35, max: 60, colors: ["Bordeaux","Noir","Marron"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261017-202841.jpg","Screenshot_20261017-202853.jpg","Screenshot_20261017-202913.jpg"] },
  { key: "robe-jean-oversize", kind: "casual", title: "Robe longue en jean oversize", category: "Mode", min: 25, max: 45, colors: ["Jean clair","Jean brut"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261017-202904.jpg","Screenshot_20261017-202922.jpg","Screenshot_20261017-202928.jpg"] },
  { key: "robe-fillette-fete", kind: "enfant", title: "Robe fillette de fête à nœud", category: "Mode", min: 15, max: 30, colors: ["Crème","Rouge","Fuchsia"], sizes: ["4 ans","6 ans","8 ans","10 ans","12 ans"],
    files: ["Screenshot_20261017-202950.jpg","Screenshot_20261017-202953.jpg","Screenshot_20261017-203002.jpg"] },
  { key: "robe-crayon-fendue", kind: "bureau", title: "Robe crayon fendue", category: "Mode", min: 25, max: 45, colors: ["Bleu ciel","Beige","Noir"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261017-203007.jpg","Screenshot_20261017-203015.jpg","Screenshot_20261017-203020.jpg","robe belge.jpeg"] },
  { key: "robe-epaules-denudees", kind: "soiree", title: "Robe moulante épaules dénudées", category: "Mode", min: 30, max: 50, colors: ["Rouge","Lilas","Noir"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261017-203010.jpg"] },
  { key: "robe-pagne-kaftan", kind: "femme", title: "Robe kaftan en pagne wax", category: "Mode", min: 25, max: 50, colors: ["Wax multicolore"], sizes: ["Taille unique"],
    files: ["Screenshot_20261017-203032.jpg","Screenshot_20261017-203036.jpg"] },
  { key: "robe-evasee-brodee", kind: "soiree", title: "Robe évasée brodée manches bouffantes", category: "Mode", min: 40, max: 70, colors: ["Moutarde","Blanc","Rouge","Marron"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261017-203042.jpg","Screenshot_20261017-203044.jpg","Screenshot_20261017-203051.jpg","Screenshot_20261017-203100.jpg"] },
  { key: "sac-cabas-noir", kind: "sac", title: "Sac cabas noir élégant", category: "Mode", min: 30, max: 70, colors: ["Noir"], sizes: [],
    files: ["Screenshot_20261018-064809.jpg","sac.jpeg"] },
  { key: "robe-ajouree-rose", kind: "casual", title: "Robe midi ajourée rose", category: "Mode", min: 30, max: 50, colors: ["Rose"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261018-072557.jpg","sacrob.jpeg"] },
  { key: "ensemble-gilet-pois", kind: "bureau", title: "Gilet long à pois", category: "Mode", min: 30, max: 55, colors: ["Blanc à pois noirs"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261018-072607.jpg"] },
  { key: "survetement-trois-bandes", kind: "casual", title: "Ensemble veste et short sport", category: "Mode", min: 25, max: 45, colors: ["Rouge","Bleu marine","Blanc"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261018-130714.jpg","Screenshot_20261018-130726.jpg","Screenshot_20261018-130737.jpg"] },
  { key: "robe-sirene-verte", kind: "soiree", title: "Robe sirène verte épaules dénudées", category: "Mode", min: 45, max: 80, colors: ["Vert émeraude"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261018-130745.jpg"] },
  { key: "chemise-homme-carreaux", kind: "casual", title: "Chemise homme à carreaux", category: "Mode", min: 12, max: 25, colors: ["Marron","Bleu","Gris"], sizes: ["M","L","XL","XXL"],
    files: ["Screenshot_20261018-130807.jpg"] },
  { key: "escarpins-noeud", kind: "sac", title: "Escarpins à nœud bout pointu", category: "Mode", min: 20, max: 40, colors: ["Noir","Bleu","Vert","Rouge","Léopard"], sizes: ["36","37","38","39","40","41"],
    files: ["Screenshot_20261018-130827.jpg"] },
  { key: "gilet-boutonne", kind: "bureau", title: "Gilet sans manches boutonné", category: "Mode", min: 15, max: 28, colors: ["Jaune","Fuchsia"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261018-130832.jpg"] },
  { key: "ensemble-tunique-pantalon", kind: "bureau", title: "Ensemble tunique et pantalon large", category: "Mode", min: 30, max: 50, colors: ["Rouge","Vert anis","Vert d'eau","Brique"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261018-223644.jpg","Screenshot_20261018-223651.jpg"] },
  { key: "ensemble-gilet-volants", kind: "bureau", title: "Ensemble gilet à volants et pantalon", category: "Mode", min: 35, max: 55, colors: ["Bleu ciel","Marron","Vert anis","Jaune"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261018-223657.jpg","Screenshot_20261018-223701.jpg"] },
  { key: "ensemble-col-contraste", kind: "bureau", title: "Ensemble veste col contrasté et pantalon", category: "Mode", min: 40, max: 65, colors: ["Bordeaux","Vert anis","Marron"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261018-223706.jpg","Screenshot_20261018-223710.jpg"] },
  { key: "tailleur-pantalon-chic", kind: "bureau", title: "Tailleur pantalon chic", category: "Mode", min: 45, max: 85, colors: ["Bleu nuit","Camel","Noir","Blanc"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261018-223713.jpg","Screenshot_20261018-223726.jpg","Screenshot_20261018-223731.jpg"] },
  { key: "combinaison-ceinturee", kind: "bureau", title: "Combinaison pantalon ceinturée", category: "Mode", min: 35, max: 60, colors: ["Violet","Taupe","Orange"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261018-223715.jpg"] },
  { key: "robe-plissee-strass", kind: "soiree", title: "Robe plissée col strass", category: "Mode", min: 40, max: 70, colors: ["Bordeaux"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261018-223721.jpg"] },
  { key: "robe-maille-perlee", kind: "femme", title: "Robe longue en maille boutons perlés", category: "Mode", min: 30, max: 55, colors: ["Noir","Jaune"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261018-223739.jpg","Screenshot_20261018-223744.jpg"] },
  { key: "robe-dos-nu-halter", kind: "femme", title: "Robe longue col halter dos nu", category: "Mode", min: 30, max: 50, colors: ["Noir"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261018-223746.jpg"] },
  { key: "robe-plissee-jaune", kind: "femme", title: "Robe longue plissée", category: "Mode", min: 30, max: 50, colors: ["Jaune"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261018-223756.jpg","Screenshot_20261018-223807.jpg"] },
  { key: "ensemble-pois", kind: "casual", title: "Ensemble chemise et pantalon à pois", category: "Mode", min: 30, max: 50, colors: ["Marron à pois"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261018-223802.jpg"] },
  { key: "robe-maille-cotelee", kind: "femme", title: "Robe longue en maille côtelée", category: "Mode", min: 30, max: 55, colors: ["Marron","Bordeaux"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261018-223811.jpg","Screenshot_20261018-223816.jpg"] },
  { key: "robe-crochet", kind: "casual", title: "Robe en crochet beige", category: "Mode", min: 25, max: 45, colors: ["Beige"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261018-223839.jpg"] },
  { key: "robe-dos-cape", kind: "soiree", title: "Robe dos cape boutonnée", category: "Mode", min: 40, max: 70, colors: ["Rouge","Noir","Blanc"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261019-151438.jpg","Screenshot_20261019-151442.jpg","Screenshot_20261019-151448.jpg"] },
  { key: "robe-soiree-volants", kind: "soiree", title: "Robe de soirée évasée à volants", category: "Mode", min: 55, max: 95, colors: ["Noir","Bleu nuit","Orange","Rouge"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261019-151456.jpg","Screenshot_20261019-151501.jpg","Screenshot_20261019-151508.jpg","Screenshot_20261019-151514.jpg"] },
  { key: "chemise-femme-imprimee", kind: "casual", title: "Chemise femme imprimée", category: "Mode", min: 12, max: 25, colors: ["Gris","Noir et blanc","Vert","Rose"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261019-151522.jpg","Screenshot_20261019-151532.jpg","Screenshot_20261019-151546.jpg","Screenshot_20261019-151549.jpg","WhatsApp Image 2026-11-23 at 11.10.30.jpeg"] },
  { key: "ensemble-chemise-pantalon-large", kind: "bureau", title: "Ensemble chemise imprimée et pantalon large", category: "Mode", min: 30, max: 50, colors: ["Brique","Moutarde","Turquoise","Noir"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261019-151557.jpg","Screenshot_20261019-151600.jpg"] },
  { key: "robe-col-volants", kind: "bureau", title: "Robe boutonnée col à volants", category: "Mode", min: 35, max: 60, colors: ["Orange","Vert","Bleu","Bordeaux"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261019-151605.jpg","Screenshot_20261019-151607.jpg"] },
  { key: "robe-jean", kind: "casual", title: "Robe en jean", category: "Mode", min: 25, max: 45, colors: ["Jean clair","Jean brut"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261019-151634.jpg","Screenshot_20261019-151637.jpg","Screenshot_20261111-142755.jpg"] },
  { key: "ensemble-pagne", kind: "femme", title: "Ensemble tunique et pantalon en pagne", category: "Mode", min: 25, max: 45, colors: ["Wax multicolore"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261019-151641.jpg"] },
  { key: "ensemble-veste-col-blanc", kind: "bureau", title: "Ensemble veste col blanc et pantalon", category: "Mode", min: 40, max: 65, colors: ["Bordeaux","Marron","Kaki","Noir"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261019-151645.jpg","Screenshot_20261019-151651.jpg"] },
  { key: "ensemble-satin-imprime", kind: "femme", title: "Ensemble blouse satinée et pantalon imprimé", category: "Mode", min: 30, max: 50, colors: ["Bleu","Noir"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261019-151705.jpg"] },
  { key: "robe-portefeuille-bleue", kind: "bureau", title: "Robe portefeuille ceinturée", category: "Mode", min: 30, max: 50, colors: ["Bleu ciel"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261019-151709.jpg"] },
  { key: "robe-longue-tie-dye", kind: "femme", title: "Robe longue imprimée", category: "Mode", min: 25, max: 45, colors: ["Jaune","Bleu","Orange"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261019-151714.jpg"] },
  { key: "robe-fleurie-ceinturee", kind: "femme", title: "Robe fleurie ceinturée", category: "Mode", min: 30, max: 50, colors: ["Bleu imprimé"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261019-151719.jpg"] },
  { key: "robe-zippee-cotelee", kind: "casual", title: "Robe moulante zippée côtelée", category: "Mode", min: 25, max: 40, colors: ["Bleu"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261019-151722.jpg"] },
  { key: "robe-tailleur", kind: "bureau", title: "Robe tailleur ceinturée", category: "Mode", min: 35, max: 60, colors: ["Marron"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261019-151747.jpg"] },
  { key: "sac-leopard", kind: "sac", title: "Sac léopard à cadenas", category: "Mode", min: 25, max: 50, colors: ["Léopard"], sizes: [],
    files: ["Screenshot_20261019-151759.jpg"] },
  { key: "sac-cuir-marron", kind: "sac", title: "Sac à main en cuir marron", category: "Mode", min: 40, max: 90, colors: ["Marron"], sizes: [],
    files: ["Screenshot_20261019-151814.jpg"] },
  { key: "sac-tresse-dore", kind: "sac", title: "Sac tressé doré", category: "Mode", min: 25, max: 55, colors: ["Doré"], sizes: [],
    files: ["Screenshot_20261019-151819.jpg","Screenshot_20261019-151837.jpg"] },
  { key: "sac-bowling", kind: "sac", title: "Sac bowling à motifs", category: "Mode", min: 30, max: 60, colors: ["Marron","Bleu"], sizes: [],
    files: ["Screenshot_20261019-151840.jpg"] },
  { key: "robe-fillette-lavalliere", kind: "enfant", title: "Robe fillette à nœud lavallière", category: "Mode", min: 15, max: 30, colors: ["Vert","Caramel","Rouge"], sizes: ["4 ans","6 ans","8 ans","10 ans","12 ans"],
    files: ["Screenshot_20261019-151852.jpg","Screenshot_20261019-151856.jpg","Screenshot_20261019-151911.jpg"] },
  { key: "robe-uniforme-fillette", kind: "enfant", title: "Robe chasuble et chemise fillette", category: "Mode", min: 15, max: 28, colors: ["Bordeaux"], sizes: ["4 ans","6 ans","8 ans","10 ans","12 ans"],
    files: ["Screenshot_20261019-151908.jpg"] },
  { key: "robe-enfant-bolero", kind: "enfant", title: "Robe enfant plissée et boléro fleuri", category: "Mode", min: 18, max: 32, colors: ["Caramel"], sizes: ["4 ans","6 ans","8 ans","10 ans","12 ans"],
    files: ["Screenshot_20261019-151918.jpg"] },
  { key: "robe-pull-plissee", kind: "casual", title: "Robe pull plissée", category: "Mode", min: 25, max: 40, colors: ["Rose"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261019-160622.jpg"] },
  { key: "chaise-bureau", kind: "meuble", title: "Chaise de bureau ergonomique", category: "Maison", min: 90, max: 180, colors: ["Noir"], sizes: [],
    files: ["Screenshot_20261020-164510.jpg"] },
  { key: "lit-superpose", kind: "meuble", title: "Lit superposé en métal", category: "Maison", min: 180, max: 380, colors: ["Noir","Gris","Blanc"], sizes: ["1 place","2 places en bas"],
    files: ["Screenshot_20261020-164515.jpg","Screenshot_20261020-164519.jpg","Screenshot_20261020-164524.jpg","Screenshot_20261020-164542.jpg"] },
  { key: "lit-metal-bois", kind: "meuble", title: "Lit double métal et bois", category: "Maison", min: 200, max: 420, colors: ["Noir et bois"], sizes: ["140x190","160x200"],
    files: ["Screenshot_20261020-164528.jpg"] },
  { key: "lit-capitonne", kind: "meuble", title: "Lit capitonné tête de lit grise", category: "Maison", min: 250, max: 480, colors: ["Gris"], sizes: ["140x190","160x200","180x200"],
    files: ["Screenshot_20261020-164539.jpg"] },
  { key: "tabouret-bar", kind: "meuble", title: "Tabouret de bar réglable", category: "Maison", min: 35, max: 70, colors: ["Rouge","Noir"], sizes: [],
    files: ["Screenshot_20261020-164556.jpg"] },
  { key: "smart-tv-55", kind: "meuble", title: "Smart TV 55\" UHD 4K", category: "Tech", min: 380, max: 620, colors: ["Noir"], sizes: [],
    files: ["Screenshot_20261020-164632.jpg"] },
  { key: "lit-enfant-coquillage", kind: "meuble", title: "Lit enfant tête de lit coquillage", category: "Maison", min: 220, max: 450, colors: ["Blanc","Bleu"], sizes: ["90x190","120x190"],
    files: ["Screenshot_20261020-164706.jpg"] },
  { key: "robe-sirene-drapee", kind: "soiree", title: "Robe de soirée sirène drapée", category: "Mode", min: 55, max: 95, colors: ["Rouge","Rose","Noir","Vert"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261111-142409.jpg","Screenshot_20261111-142413.jpg"] },
  { key: "robe-volants-asymetrique", kind: "soiree", title: "Robe longue à volants asymétriques", category: "Mode", min: 45, max: 80, colors: ["Marron","Noir"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261111-142437.jpg","Screenshot_20261111-142440.jpg"] },
  { key: "robe-dentelle-col-montant", kind: "soiree", title: "Robe en dentelle col montant", category: "Mode", min: 35, max: 60, colors: ["Lilas","Bleu","Rouge"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261111-142443.jpg"] },
  { key: "robe-lilas-volants", kind: "soiree", title: "Robe lilas à volants", category: "Mode", min: 45, max: 75, colors: ["Lilas"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261111-142446.jpg"] },
  { key: "ensemble-veste-jean", kind: "casual", title: "Ensemble veste et jean", category: "Mode", min: 35, max: 60, colors: ["Jean"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261111-142456.jpg"] },
  { key: "robe-bretelles-fines", kind: "femme", title: "Robe longue à bretelles fines", category: "Mode", min: 30, max: 50, colors: ["Noir","Crème","Jaune","Rouge","Bleu","Vert"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261111-142459.jpg"] },
  { key: "robe-col-croise", kind: "soiree", title: "Robe longue col croisé", category: "Mode", min: 40, max: 70, colors: ["Bleu ciel","Noir","Kaki"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261111-142502.jpg","Screenshot_20261111-142504.jpg","Screenshot_20261111-142545.jpg"] },
  { key: "robe-chemise-rouge", kind: "bureau", title: "Robe chemise boutonnée", category: "Mode", min: 30, max: 50, colors: ["Rouge"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261111-142508.jpg"] },
  { key: "combishort-jean", kind: "casual", title: "Combishort en jean", category: "Mode", min: 20, max: 35, colors: ["Jean","Rose"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261111-142535.jpg"] },
  { key: "robe-sequins", kind: "soiree", title: "Robe sirène à sequins", category: "Mode", min: 70, max: 130, colors: ["Noir","Vert","Bordeaux","Bleu ciel"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261111-142551.jpg","Screenshot_20261111-142553.jpg","Screenshot_20261111-142555.jpg","Screenshot_20261111-142557.jpg","Screenshot_20261111-142559.jpg"] },
  { key: "robe-bustier-satin", kind: "soiree", title: "Robe bustier en satin avec étole", category: "Mode", min: 70, max: 120, colors: ["Blanc","Bordeaux"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261111-142603.jpg","Screenshot_20261111-142605.jpg"] },
  { key: "tshirt-col-bijou", kind: "nuit", title: "T-shirt col bijou", category: "Mode", min: 10, max: 20, colors: ["Noir","Blanc"], sizes: ["S","M","L"],
    files: ["Screenshot_20261111-142611.jpg"] },
  { key: "robe-sirene-bouffante", kind: "soiree", title: "Robe sirène manches bouffantes", category: "Mode", min: 45, max: 75, colors: ["Bordeaux","Caramel"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261111-142613.jpg","Screenshot_20261111-142615.jpg"] },
  { key: "robe-chemise-ceinturee", kind: "bureau", title: "Robe chemise ceinturée midi", category: "Mode", min: 35, max: 60, colors: ["Marron","Beige"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261111-142618.jpg","Screenshot_20261111-142620.jpg"] },
  { key: "ensemble-sweat", kind: "casual", title: "Ensemble sweat et pantalon", category: "Mode", min: 25, max: 45, colors: ["Bordeaux","Blanc et bleu"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261111-142627.jpg","Screenshot_20261111-142643.jpg"] },
  { key: "ensemble-blouse-volants", kind: "bureau", title: "Ensemble blouse à volants et pantalon", category: "Mode", min: 35, max: 55, colors: ["Orange","Vert","Beige"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261111-142630.jpg"] },
  { key: "ensemble-satine-bretelles", kind: "nuit", title: "Ensemble satiné à bretelles", category: "Mode", min: 35, max: 55, colors: ["Vert sauge","Marron","Bleu"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261111-142633.jpg"] },
  { key: "combinaison-chemise", kind: "casual", title: "Combinaison pantalon col chemise", category: "Mode", min: 30, max: 50, colors: ["Vert anis","Orange"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261111-142639.jpg","Screenshot_20261111-142646.jpg"] },
  { key: "ensemble-tshirt-blanc", kind: "casual", title: "Ensemble t-shirt et pantalon blanc", category: "Mode", min: 25, max: 40, colors: ["Blanc"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261111-142655.jpg"] },
  { key: "ensemble-beige", kind: "bureau", title: "Ensemble chemise et pantalon beige", category: "Mode", min: 30, max: 50, colors: ["Beige"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261111-142658.jpg","Screenshot_20261111-142701.jpg"] },
  { key: "trench-ceinture", kind: "bureau", title: "Trench-coat ceinturé", category: "Mode", min: 50, max: 90, colors: ["Rouge","Camel","Blanc"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261111-142707.jpg"] },
  { key: "ensemble-chemise-large", kind: "bureau", title: "Ensemble chemise et pantalon large", category: "Mode", min: 30, max: 50, colors: ["Bordeaux","Noir"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261111-142711.jpg","Screenshot_20261111-142720.jpg"] },
  { key: "robe-pois-manches-longues", kind: "femme", title: "Robe à pois manches longues", category: "Mode", min: 30, max: 50, colors: ["Bordeaux"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261111-142724.jpg"] },
  { key: "robe-evasee-degradee", kind: "soiree", title: "Robe évasée en dégradé", category: "Mode", min: 45, max: 75, colors: ["Bleu","Marron","Vert"], sizes: ["S","M","L","XL","XXL"],
    files: ["Screenshot_20261111-142740.jpg","Screenshot_20261111-142743.jpg","Screenshot_20261111-142745.jpg"] },
  { key: "ensemble-enfant-polo", kind: "enfant", title: "Ensemble enfant polo et short", category: "Mode", min: 15, max: 28, colors: ["Beige","Bordeaux"], sizes: ["4 ans","6 ans","8 ans","10 ans","12 ans"],
    files: ["Screenshot_20261111-142747.jpg","Screenshot_20261111-142750.jpg"] },
  { key: "nuisette-tulle", kind: "nuit", title: "Nuisette longue en tulle", category: "Mode", min: 15, max: 30, colors: ["Lilas","Rouge"], sizes: ["S","M","L"],
    files: ["WhatsApp Image 2026-10-17 at 10.40.42 (1).jpeg","WhatsApp Image 2026-10-17 at 10.40.42.jpeg"] },
  { key: "pyjama-coeurs-1", kind: "nuit", title: "Ensemble pyjama cœurs bleus (débardeur + short)", category: "Mode", min: 5, max: 8, colors: ["Blanc et bleu"], sizes: ["S", "M", "L", "XL"],
    files: ["WhatsApp Video 2026-10-17 at 10.40.37.mp4"] },
  { key: "pyjama-coeurs-2", kind: "nuit", title: "Ensemble pyjama cœurs roses (débardeur + short)", category: "Mode", min: 5, max: 8, colors: ["Rose"], sizes: ["S", "M", "L", "XL"],
    files: ["WhatsApp Video 2026-10-17 at 10.40.40.mp4"] },
];

/* ------------------------------------------------------------------ */
/* Villes de la RDC (hors Kinshasa : voir src/lib/kinshasa-geo.ts).    */
/* ------------------------------------------------------------------ */

export type CityCommune = { name: string; quartiers: string[] };
export type CongoCity = {
  name: string;
  province: string;
  lat: number;
  lng: number;
  /** Poids relatif dans la répartition des boutiques. */
  weight: number;
  communes: CityCommune[];
  avenues: string[];
};

export const CONGO_CITIES: CongoCity[] = [
  {
    name: "Lubumbashi", province: "Haut-Katanga", lat: -11.664, lng: 27.482, weight: 12,
    communes: [
      { name: "Lubumbashi", quartiers: ["Centre-ville", "Makomeno", "Golf"] },
      { name: "Kampemba", quartiers: ["Bel-Air", "Kigoma", "Kafubu"] },
      { name: "Kenya", quartiers: ["Kenya", "Lualaba", "Matshipisha"] },
      { name: "Katuba", quartiers: ["Katuba I", "Katuba II", "Mwana Shaba"] },
      { name: "Kamalondo", quartiers: ["Kamalondo", "Njanja"] },
      { name: "Ruashi", quartiers: ["Ruashi", "Luano", "Kalukuluku"] },
      { name: "Annexe", quartiers: ["Kasungami", "Naviundu", "Kimbeimbe"] },
    ],
    avenues: ["Kasa-Vubu", "Mama Yemo", "Moero", "Lomami", "Likasi", "Sendwe", "des Chutes", "Kilela Balanda", "Munongo", "Lumumba", "du 30 Juin", "Kapenda"],
  },
  {
    name: "Goma", province: "Nord-Kivu", lat: -1.679, lng: 29.228, weight: 7,
    communes: [
      { name: "Goma", quartiers: ["Himbi", "Les Volcans", "Katindo", "Mikeno", "Lac Vert"] },
      { name: "Karisimbi", quartiers: ["Birere", "Majengo", "Mabanga Nord", "Katoyi", "Ndosho", "Virunga"] },
    ],
    avenues: ["du Rond-Point", "Boulevard Kanyamuhanga", "des Volcans", "Mont Goma", "de la Paix", "du Lac", "Kibati", "Président de la République"],
  },
  {
    name: "Bukavu", province: "Sud-Kivu", lat: -2.508, lng: 28.861, weight: 6,
    communes: [
      { name: "Ibanda", quartiers: ["Nyalukemba", "Ndendere", "Panzi", "Nyawera"] },
      { name: "Kadutu", quartiers: ["Kasali", "Nyamugo", "Nkafu", "Cimpunda"] },
      { name: "Bagira", quartiers: ["Bagira", "Lumumba", "Nyakavogo"] },
    ],
    avenues: ["Patrice-Emery Lumumba", "Kabare", "Lundula", "Industrielle", "de l'Hippodrome", "du Lac", "Vamaro", "Hôpital"],
  },
  {
    name: "Kisangani", province: "Tshopo", lat: 0.515, lng: 25.191, weight: 6,
    communes: [
      { name: "Makiso", quartiers: ["Plateau Boyoma", "Commercial", "Résidentiel"] },
      { name: "Tshopo", quartiers: ["Tshopo", "Simi-Simi", "Kabondo"] },
      { name: "Mangobo", quartiers: ["Mangobo", "Lubuya", "Matete"] },
      { name: "Kabondo", quartiers: ["Kabondo", "Plateau Médical"] },
      { name: "Lubunga", quartiers: ["Lubunga", "Lokele"] },
    ],
    avenues: ["de l'Église", "Lumumba", "Tshatshi", "Boulevard Kabila", "du 30 Juin", "des Martyrs", "Kisimba", "Sergent Ketele"],
  },
  {
    name: "Mbuji-Mayi", province: "Kasaï-Oriental", lat: -6.136, lng: 23.59, weight: 5,
    communes: [
      { name: "Bipemba", quartiers: ["Bipemba", "Tshiamala", "Bonzola"] },
      { name: "Dibindi", quartiers: ["Dibindi", "Kasa-Vubu", "Lukelenge"] },
      { name: "Diulu", quartiers: ["Diulu", "Mpokolo"] },
      { name: "Kanshi", quartiers: ["Kanshi", "Bupole", "Tshikama"] },
      { name: "Muya", quartiers: ["Muya", "Nyongolo"] },
    ],
    avenues: ["Inga", "Kalonji", "Bwanga", "Lukonga", "de la Mission", "Kasa-Vubu", "Lumumba", "du Marché"],
  },
  {
    name: "Kananga", province: "Kasaï-Central", lat: -5.896, lng: 22.417, weight: 3,
    communes: [
      { name: "Kananga", quartiers: ["Centre", "Malole", "Tshinsambi"] },
      { name: "Katoka", quartiers: ["Katoka", "Plateau"] },
      { name: "Ndesha", quartiers: ["Ndesha", "Biancky"] },
      { name: "Nganza", quartiers: ["Nganza", "Tshibashi"] },
      { name: "Lukonga", quartiers: ["Lukonga", "Kamayi"] },
    ],
    avenues: ["Lumumba", "Kasa-Vubu", "Lulua", "de la Révolution", "du Commerce", "Mobutu"],
  },
  {
    name: "Matadi", province: "Kongo-Central", lat: -5.816, lng: 13.45, weight: 3,
    communes: [
      { name: "Matadi", quartiers: ["Ville Haute", "Soyo", "Kinkanda"] },
      { name: "Mvuzi", quartiers: ["Mvuzi", "Belvédère", "Nzanza Village"] },
      { name: "Nzanza", quartiers: ["Nzanza", "Mpozo", "Ango-Ango"] },
    ],
    avenues: ["Kinkanda", "du Marché", "du Port", "Soyo", "Lumumba", "Kasa-Vubu", "de la Poste"],
  },
  {
    name: "Kolwezi", province: "Lualaba", lat: -10.714, lng: 25.466, weight: 3,
    communes: [
      { name: "Dilala", quartiers: ["Mutoshi", "Kasulo", "Biashara"] },
      { name: "Manika", quartiers: ["Manika", "Golf", "Musonoie"] },
    ],
    avenues: ["Kasulo", "Kapata", "Lumumba", "Musonoie", "du 30 Juin", "Laurent-Désiré Kabila"],
  },
  {
    name: "Likasi", province: "Haut-Katanga", lat: -10.981, lng: 26.733, weight: 2,
    communes: [
      { name: "Likasi", quartiers: ["Centre", "Mission"] },
      { name: "Kikula", quartiers: ["Kikula", "Kiwele"] },
      { name: "Panda", quartiers: ["Panda", "Kambove Route"] },
      { name: "Shituru", quartiers: ["Shituru", "Toyota"] },
    ],
    avenues: ["Lumumba", "Kasa-Vubu", "des Cheminots", "Mama Yemo", "du Commerce"],
  },
  {
    name: "Boma", province: "Kongo-Central", lat: -5.853, lng: 13.05, weight: 2,
    communes: [
      { name: "Kalamu", quartiers: ["Kalamu", "Mbuandingi"] },
      { name: "Nzadi", quartiers: ["Nzadi", "Kabondo"] },
      { name: "Kabondo", quartiers: ["Kabondo", "Boma-Bungu"] },
    ],
    avenues: ["Royale", "du Fleuve", "Lumumba", "de la Marine", "Kasa-Vubu"],
  },
  {
    name: "Mbandaka", province: "Équateur", lat: 0.048, lng: 18.26, weight: 2,
    communes: [
      { name: "Mbandaka", quartiers: ["Centre", "Bongondjo", "Air Congo"] },
      { name: "Wangata", quartiers: ["Wangata", "Mbandaka II", "Basoko"] },
    ],
    avenues: ["du Commerce", "Lumumba", "Mundji", "de l'Équateur", "Bokatola"],
  },
  {
    name: "Kikwit", province: "Kwilu", lat: -5.041, lng: 18.816, weight: 2,
    communes: [
      { name: "Lukolela", quartiers: ["Lukolela", "Ville Basse"] },
      { name: "Nzinda", quartiers: ["Nzinda", "Ndeke"] },
      { name: "Kazamba", quartiers: ["Kazamba", "Kimbuta"] },
      { name: "Lukemi", quartiers: ["Lukemi", "Sankuru"] },
    ],
    avenues: ["Lumumba", "du Marché", "Kasa-Vubu", "Mobutu", "de la Gare"],
  },
  {
    name: "Bunia", province: "Ituri", lat: 1.566, lng: 30.25, weight: 2,
    communes: [
      { name: "Mbunya", quartiers: ["Mbunya", "Saio"] },
      { name: "Nyakasanza", quartiers: ["Nyakasanza", "Lumumba"] },
      { name: "Shari", quartiers: ["Shari", "Ngezi"] },
    ],
    avenues: ["de la Libération", "du 30 Juin", "Ituri", "Kisangani", "Ngezi"],
  },
  {
    name: "Butembo", province: "Nord-Kivu", lat: 0.142, lng: 29.291, weight: 2,
    communes: [
      { name: "Bulengera", quartiers: ["Bulengera", "Kitulu"] },
      { name: "Kimemi", quartiers: ["Kimemi", "Matanda"] },
      { name: "Mususa", quartiers: ["Mususa", "Vungi"] },
      { name: "Vulamba", quartiers: ["Vulamba", "Rughenda"] },
    ],
    avenues: ["Président de la République", "du Marché", "Matokeo", "Kinshasa", "Beni"],
  },
  {
    name: "Uvira", province: "Sud-Kivu", lat: -3.395, lng: 29.138, weight: 1,
    communes: [
      { name: "Kalundu", quartiers: ["Kalundu", "Kilomoni"] },
      { name: "Kavimvira", quartiers: ["Kavimvira", "Rombe"] },
      { name: "Mulongwe", quartiers: ["Mulongwe", "Kasenga"] },
    ],
    avenues: ["de la Paix", "Lumumba", "du Lac Tanganyika", "Kalundu"],
  },
  {
    name: "Kindu", province: "Maniema", lat: -2.95, lng: 25.92, weight: 1,
    communes: [
      { name: "Alunguli", quartiers: ["Alunguli", "Lwama"] },
      { name: "Kasuku", quartiers: ["Kasuku", "Basoko"] },
      { name: "Mikelenge", quartiers: ["Mikelenge", "Tokolote"] },
    ],
    avenues: ["Lumumba", "du Port", "Maniema", "Kasa-Vubu"],
  },
];

/** Poids de Kinshasa face aux autres villes (somme des autres = 59). */
export const KINSHASA_WEIGHT = 41;

/* ------------------------------------------------------------------ */
/* Vendeurs et noms de boutiques                                       */
/* ------------------------------------------------------------------ */

export const FIRST_NAMES_F = [
  "Grâce", "Merveille", "Esther", "Ruth", "Sarah", "Divine", "Gloire", "Bénédicte",
  "Nadège", "Christelle", "Patience", "Rachel", "Mamie", "Josiane", "Prisca", "Dorcas",
  "Plamedi", "Exaucée", "Naomie", "Arlette", "Chancelvie", "Falonne", "Gracia", "Ornella",
  "Rebecca", "Sandrine", "Tina", "Valentine", "Yvette", "Benie", "Fanny", "Daniella",
];
export const FIRST_NAMES_M = [
  "Jonathan", "Patrick", "Héritier", "Christian", "Fiston", "Cédric", "Glody", "Trésor",
  "Dieumerci", "Jean-Marc", "Serge", "Blaise", "Arsène", "Joël", "Michée", "Emmanuel",
];
export const LAST_NAMES = [
  "Mbuyi", "Ilunga", "Kasongo", "Mukendi", "Tshibangu", "Kalala", "Mutombo", "Nzuzi",
  "Lukusa", "Mbala", "Makiese", "Kanku", "Ngalula", "Mwamba", "Kabeya", "Bokele",
  "Lokwa", "Matondo", "Nsimba", "Kiala", "Mpiana", "Banza", "Mulumba", "Ngoy",
  "Kayembe", "Bisimwa", "Mushagalusa", "Kahindo", "Kambale", "Paluku", "Masika", "Mbiya",
  "Tshiala", "Lusamba", "Bolamba", "Ekofo", "Mabiala", "Kapinga", "Mbombo", "Nkulu",
];

/** Mots lingala / français pour les enseignes. */
export const BRAND_WORDS = [
  "Kitoko", "Bolingo", "Elonga", "Esengo", "Malamu", "Mwasi", "Lisanga", "Nkembo",
  "Motema", "Lola", "Bomoko", "Nzela", "Etoile", "Victoire", "Lumière", "Prestige",
  "Élégance", "Royale", "Diamant", "Perle", "Saphir", "Ivoire", "Okapi", "Fleuve",
  "Sango", "Bilenge", "Mboka", "Moninga", "Kimia", "Bondeko",
];

/** Gabarits d'enseigne par type de boutique ({w} mot, {f} prénom, {c} ville). */
export const SHOP_NAME_PATTERNS: Record<string, string[]> = {
  femme: ["{w} Fashion", "{w} Couture", "Maison {w}", "Dressing de {f}", "{f} Collection", "Mwasi {w}", "Chez Maman {f}", "Boutique {w}", "{w} Mode {c}", "Atelier {f}"],
  soiree: ["{w} Soirée", "{w} Gala", "Robes {w}", "{f} Cérémonie", "Maison {w} Soirée", "La Belle de {c}", "{w} Glamour"],
  bureau: ["{w} Office", "Tailleurs {w}", "{f} Business Wear", "{w} Classe", "Maison {w} Pro"],
  casual: ["{w} Street", "{w} Jeans", "{f} Casual", "Bilenge {w}", "{w} Style"],
  enfant: ["Bébé {w}", "Mwana {w}", "{w} Kids", "Petits {w}", "Chez Tantine {f}"],
  sac: ["{w} Maroquinerie", "Sacs {w}", "{f} Accessoires", "{w} Bags", "Pieds & Sacs {w}"],
  nuit: ["{w} Lingerie", "Nuits {w}", "{f} Intime", "{w} Douceur", "Pyjama {w}"],
  meuble: ["Meubles {w}", "Ets {l} & Fils", "{w} Déco", "{w} Home", "Maison & Confort {w}", "Ets {l} Mobilier"],
};

export const SHOP_PITCH: Record<string, string[]> = {
  femme: [
    "Robes, ensembles et pagnes pour femmes, nouvelles pièces chaque semaine.",
    "Mode femme tendance, du quotidien aux grandes occasions.",
    "Prêt-à-porter féminin sélectionné, toutes tailles du S au XXL.",
  ],
  soiree: [
    "Robes de soirée, de mariage et de cérémonie. Essayage sur rendez-vous.",
    "Tenues de gala et robes à sequins pour vos grands soirs.",
  ],
  bureau: [
    "Tailleurs, ensembles et robes de bureau pour femmes actives.",
    "Élégance au travail : ensembles pantalon, robes chemises et trench-coats.",
  ],
  casual: [
    "Jeans, ensembles décontractés et chemises imprimées à petits prix.",
    "Style urbain et confortable pour tous les jours.",
  ],
  enfant: [
    "Robes de fête, uniformes et ensembles pour enfants de 4 à 12 ans.",
    "Habillez vos petits pour l'école, la fête et le dimanche.",
  ],
  sac: [
    "Sacs à main, cabas et escarpins : l'accessoire qui fait la tenue.",
    "Maroquinerie et chaussures femme, arrivages réguliers.",
  ],
  nuit: [
    "Pyjamas, nuisettes et débardeurs doux, livrés discrètement.",
    "Lingerie et vêtements de nuit confortables, toutes tailles.",
  ],
  meuble: [
    "Lits, chaises et téléviseurs livrés et montés à domicile.",
    "Mobilier et électroménager pour la maison et le bureau, paiement sécurisé.",
  ],
};

/** Répartition des 500 boutiques par type (poids relatifs). */
export const SHOP_TYPES: { type: CatalogKind; weight: number; pool: CatalogKind[] }[] = [
  { type: "femme", weight: 30, pool: ["femme", "casual", "bureau", "soiree", "sac"] },
  { type: "soiree", weight: 15, pool: ["soiree", "sac"] },
  { type: "bureau", weight: 12, pool: ["bureau", "sac"] },
  { type: "casual", weight: 12, pool: ["casual", "nuit"] },
  { type: "enfant", weight: 8, pool: ["enfant"] },
  { type: "sac", weight: 7, pool: ["sac"] },
  { type: "nuit", weight: 7, pool: ["nuit"] },
  { type: "meuble", weight: 9, pool: ["meuble"] },
];

/** Préfixes mobiles RDC : Vodacom 81/82/83, Orange 84/85/89, Airtel 97/98/99, Africell 90. */
export const PHONE_PREFIXES = ["81", "82", "83", "84", "85", "89", "97", "98", "99", "90"];

/* ------------------------------------------------------------------ */
/* Événements (billetterie) — organisateurs fictifs                    */
/* ------------------------------------------------------------------ */

export type SeedEvent = {
  key: string;
  title: string;
  description: string;
  venue: string;
  city: string;
  organizerName: string;
  organizerKind: "ARTIST" | "ORGANIZATION";
  currency: "USD" | "CDF";
  /** Jours à partir d'aujourd'hui (négatif = passé). */
  inDays: number;
  startHour: number;
  durationHours: number;
  status: "ON_SALE" | "ENDED" | "DRAFT";
  capacity: number;
  accessNote: string;
  /** [nom, description, prix (unités de la devise), quota] */
  types: [string, string, number, number][];
  /** Billets déjà vendus (approx.). */
  sold: number;
};

export const SEED_EVENTS: SeedEvent[] = [
  {
    key: "kin-fashion-night", title: "Kin Fashion Night — Défilé Wax & Couture",
    description: "Une soirée de défilés avec une vingtaine de créatrices kinoises : wax, robes de soirée et prêt-à-porter. Cocktail et rencontre avec les stylistes après le show.",
    venue: "Halle de la Gombe", city: "Kinshasa", organizerName: "Kitoko Events", organizerKind: "ORGANIZATION",
    currency: "USD", inDays: 12, startHour: 18, durationHours: 5, status: "ON_SALE", capacity: 600,
    accessNote: "Ouverture des portes à 17 h 30. Tenue de soirée conseillée.",
    types: [["Standard", "Accès au défilé", 15, 400], ["VIP", "Places assises premier rang + cocktail", 50, 150], ["VVIP", "Table de 4 + rencontre créatrices", 150, 50]],
    sold: 74,
  },
  {
    key: "rumba-live-gombe", title: "Rumba Live au bord du fleuve",
    description: "Concert de rumba congolaise en plein air avec l'orchestre Bana Malamu. Restauration et boissons sur place.",
    venue: "Esplanade du Fleuve, Gombe", city: "Kinshasa", organizerName: "Bana Malamu", organizerKind: "ARTIST",
    currency: "CDF", inDays: 20, startHour: 19, durationHours: 4, status: "ON_SALE", capacity: 1500,
    accessNote: "Billet à présenter (QR) à l'entrée. Pas de boissons extérieures.",
    types: [["Pelouse", "Accès général", 25_000, 1200], ["Carré VIP", "Espace réservé + 1 boisson", 80_000, 300]],
    sold: 132,
  },
  {
    key: "salon-entrepreneures", title: "Salon des Entrepreneures de Kinshasa",
    description: "Deux jours d'exposition, d'ateliers et de conférences pour les vendeuses en ligne : photo produit, paiement mobile, livraison.",
    venue: "Pullman Kinshasa Grand Hotel", city: "Kinshasa", organizerName: "Mwasi Business Club", organizerKind: "ORGANIZATION",
    currency: "USD", inDays: 30, startHour: 9, durationHours: 9, status: "ON_SALE", capacity: 400,
    accessNote: "Badge remis à l'accueil sur présentation du billet.",
    types: [["Visiteur", "Accès exposition", 5, 300], ["Atelier", "Exposition + 2 ateliers pratiques", 20, 80], ["Exposant", "Stand de 2 m² les deux jours", 120, 20]],
    sold: 58,
  },
  {
    key: "lushi-afro-party", title: "Lushi Afro Party",
    description: "La grande soirée afrobeats et ndombolo de Lubumbashi, avec DJ invités et animation toute la nuit.",
    venue: "Hôtel Pullman Lubumbashi Grand Karavia", city: "Lubumbashi", organizerName: "Katanga Vibes", organizerKind: "ORGANIZATION",
    currency: "USD", inDays: 9, startHour: 21, durationHours: 6, status: "ON_SALE", capacity: 800,
    accessNote: "Réservé aux 18 ans et plus. Pièce d'identité demandée.",
    types: [["Early bird", "Tarif réduit, quantité limitée", 10, 150], ["Standard", "Entrée générale", 15, 550], ["VIP", "Accès lounge + 2 boissons", 40, 100]],
    sold: 96,
  },
  {
    key: "goma-peace-concert", title: "Concert pour la Paix — Goma",
    description: "Artistes du Nord-Kivu réunis pour un concert solidaire. Une partie des recettes soutient des associations locales.",
    venue: "Stade de l'Unité", city: "Goma", organizerName: "Kivu Sound Collective", organizerKind: "ORGANIZATION",
    currency: "USD", inDays: 25, startHour: 15, durationHours: 6, status: "ON_SALE", capacity: 3000,
    accessNote: "Entrée par la porte principale. Fouille à l'entrée.",
    types: [["Tribune", "Place en tribune", 5, 2500], ["VIP", "Tribune d'honneur", 25, 300]],
    sold: 210,
  },
  {
    key: "bukavu-jazz-lac", title: "Jazz au bord du lac Kivu",
    description: "Soirée jazz et soul avec vue sur le lac, dîner en option.",
    venue: "Orchids Safari Club", city: "Bukavu", organizerName: "Ivoire Jazz Band", organizerKind: "ARTIST",
    currency: "USD", inDays: 16, startHour: 19, durationHours: 3, status: "ON_SALE", capacity: 200,
    accessNote: "Places limitées. Dîner à réserver avec le billet Dîner-concert.",
    types: [["Concert", "Accès concert", 20, 150], ["Dîner-concert", "Concert + dîner 3 plats", 60, 50]],
    sold: 37,
  },
  {
    key: "kisangani-gospel", title: "Nuit de louange Kisangani",
    description: "Grande veillée de louange avec chorales et groupes gospel de la Tshopo.",
    venue: "Salle des fêtes de la Makiso", city: "Kisangani", organizerName: "Chorale Nkembo", organizerKind: "ARTIST",
    currency: "CDF", inDays: 7, startHour: 18, durationHours: 5, status: "ON_SALE", capacity: 700,
    accessNote: "Entrée libre pour les enfants de moins de 10 ans accompagnés.",
    types: [["Entrée", "Accès général", 10_000, 600], ["Réservé", "Place assise réservée", 30_000, 100]],
    sold: 64,
  },
  {
    key: "matadi-food-fest", title: "Matadi Food & Music Festival",
    description: "Cuisine du Kongo-Central, stands de producteurs locaux et concerts l'après-midi.",
    venue: "Place de la Poste, Ville Haute", city: "Matadi", organizerName: "Bilenge ya Matadi", organizerKind: "ORGANIZATION",
    currency: "CDF", inDays: 40, startHour: 11, durationHours: 9, status: "ON_SALE", capacity: 1000,
    accessNote: "Billet valable toute la journée (sortie et retour possibles).",
    types: [["Pass journée", "Accès festival", 15_000, 850], ["Pass gourmand", "Accès + 3 dégustations", 45_000, 150]],
    sold: 41,
  },
  {
    key: "kin-comedy-club", title: "Kin Comedy Club — Spécial fêtes",
    description: "Stand-up en lingala et en français avec cinq humoristes de la nouvelle scène kinoise.",
    venue: "Théâtre de Verdure, Mont-Ngaliema", city: "Kinshasa", organizerName: "Esengo Comedy", organizerKind: "ORGANIZATION",
    currency: "USD", inDays: 18, startHour: 20, durationHours: 3, status: "ON_SALE", capacity: 500,
    accessNote: "Spectacle déconseillé aux moins de 16 ans.",
    types: [["Standard", "Placement libre", 10, 400], ["Premium", "Trois premiers rangs", 25, 100]],
    sold: 88,
  },
  {
    key: "lushi-salon-mariage", title: "Salon du Mariage de Lubumbashi",
    description: "Robes de mariée, traiteurs, décorateurs et photographes réunis le temps d'un week-end.",
    venue: "Salle Mama Yemo, Kampemba", city: "Lubumbashi", organizerName: "Bolingo Wedding", organizerKind: "ORGANIZATION",
    currency: "USD", inDays: 45, startHour: 10, durationHours: 8, status: "ON_SALE", capacity: 600,
    accessNote: "Entrée gratuite pour les futurs mariés avec le billet Couple.",
    types: [["Visiteur", "Accès salon", 3, 500], ["Couple", "Deux entrées + tombola", 5, 100]],
    sold: 23,
  },
  {
    key: "kin-marathon-run", title: "Course solidaire de la Gombe — 10 km",
    description: "Course et marche populaire de 10 km le long du boulevard du 30 Juin. T-shirt et médaille pour chaque finisher.",
    venue: "Boulevard du 30 Juin, Gombe", city: "Kinshasa", organizerName: "Kin Runners", organizerKind: "ORGANIZATION",
    currency: "USD", inDays: -10, startHour: 6, durationHours: 4, status: "ENDED", capacity: 1000,
    accessNote: "Retrait des dossards la veille au départ de la course.",
    types: [["Coureur", "Dossard + t-shirt + médaille", 10, 800], ["Marcheur", "Dossard + t-shirt", 5, 200]],
    sold: 150,
  },
  {
    key: "goma-expo-artisanat", title: "Expo Artisanat du Kivu",
    description: "Vannerie, sculpture et textile des artisans du Kivu. Programme en cours de finalisation.",
    venue: "Centre culturel de Goma", city: "Goma", organizerName: "Kivu Sound Collective", organizerKind: "ORGANIZATION",
    currency: "USD", inDays: 60, startHour: 10, durationHours: 7, status: "DRAFT", capacity: 300,
    accessNote: "",
    types: [["Entrée", "Accès exposition", 3, 300]],
    sold: 0,
  },
];

/** Stories Découvrir (pubs partenaires) : catégories gérées par l'app. */
export const SEED_STORIES: { title: string; body: string; category: "cover" | "quote" | "product" | "split" }[] = [
  { title: "Nouveautés soirée", body: "Robes à sequins et tenues de gala : les boutiques vérifiées ont reçu leurs arrivages.", category: "cover" },
  { title: "Le pagne à l'honneur", body: "« Porter le wax, c'est porter notre histoire. » — Créatrices de Kinshasa.", category: "quote" },
  { title: "Coup de cœur de la semaine", body: "Voir la fiche et commander en un tap, paiement sécurisé.", category: "product" },
  { title: "Spécial bureau", body: "Tailleurs et ensembles pantalon : livraison dans toute la ville.", category: "split" },
  { title: "Rentrée des petits", body: "Robes de fête et uniformes pour enfants de 4 à 12 ans.", category: "product" },
  { title: "Sacs & escarpins", body: "L'accessoire qui fait la tenue, chez les maroquiniers vérifiés.", category: "cover" },
  { title: "Maison & confort", body: "Lits, chaises et TV livrés et montés à domicile.", category: "split" },
  { title: "Nuits douces", body: "Pyjamas et nuisettes en vidéo, avec le son.", category: "product" },
];
