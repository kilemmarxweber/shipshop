export const COUNTRY_DIALS = [
  // Pays prioritaires (région, diaspora) en tête de liste.
  { iso: "CD", label: "RDC", dial: "+243", min: 9, max: 9 },
  { iso: "CG", label: "Congo-Brazzaville", dial: "+242", min: 9, max: 9 },
  { iso: "AO", label: "Angola", dial: "+244", min: 9, max: 9 },
  { iso: "RW", label: "Rwanda", dial: "+250", min: 9, max: 9 },
  { iso: "BI", label: "Burundi", dial: "+257", min: 8, max: 8 },
  { iso: "UG", label: "Ouganda", dial: "+256", min: 9, max: 9 },
  { iso: "TZ", label: "Tanzanie", dial: "+255", min: 9, max: 9 },
  { iso: "KE", label: "Kenya", dial: "+254", min: 9, max: 9 },
  { iso: "CM", label: "Cameroun", dial: "+237", min: 9, max: 9 },
  { iso: "GA", label: "Gabon", dial: "+241", min: 7, max: 8 },
  { iso: "CF", label: "Centrafrique", dial: "+236", min: 8, max: 8 },
  { iso: "TD", label: "Tchad", dial: "+235", min: 8, max: 8 },
  { iso: "NG", label: "Nigeria", dial: "+234", min: 10, max: 10 },
  { iso: "GH", label: "Ghana", dial: "+233", min: 9, max: 9 },
  { iso: "SN", label: "Sénégal", dial: "+221", min: 9, max: 9 },
  { iso: "CI", label: "Côte d'Ivoire", dial: "+225", min: 10, max: 10 },
  { iso: "ZA", label: "Afrique du Sud", dial: "+27", min: 9, max: 9 },
  { iso: "PT", label: "Portugal", dial: "+351", min: 9, max: 9 },
  { iso: "FR", label: "France", dial: "+33", min: 9, max: 9 },
  { iso: "BE", label: "Belgique", dial: "+32", min: 8, max: 9 },
  { iso: "DE", label: "Allemagne", dial: "+49", min: 10, max: 11 },
  { iso: "GB", label: "Royaume-Uni", dial: "+44", min: 10, max: 10 },
  { iso: "US", label: "États-Unis", dial: "+1", min: 10, max: 10 },
  // Tous les autres pays (métadonnées libphonenumber, comme l'app mobile).
  { iso: "AF", label: "Afghanistan", dial: "+93", min: 9, max: 9 },
  { iso: "AL", label: "Albanie", dial: "+355", min: 9, max: 9 },
  { iso: "DZ", label: "Algérie", dial: "+213", min: 9, max: 9 },
  { iso: "AD", label: "Andorre", dial: "+376", min: 6, max: 9 },
  { iso: "AI", label: "Anguilla", dial: "+1", min: 10, max: 10 },
  { iso: "AG", label: "Antigua-et-Barbuda", dial: "+1", min: 10, max: 10 },
  { iso: "SA", label: "Arabie saoudite", dial: "+966", min: 9, max: 9 },
  { iso: "AR", label: "Argentine", dial: "+54", min: 10, max: 11 },
  { iso: "AM", label: "Arménie", dial: "+374", min: 8, max: 8 },
  { iso: "AW", label: "Aruba", dial: "+297", min: 7, max: 7 },
  { iso: "AU", label: "Australie", dial: "+61", min: 9, max: 9 },
  { iso: "AT", label: "Autriche", dial: "+43", min: 7, max: 13 },
  { iso: "AZ", label: "Azerbaïdjan", dial: "+994", min: 9, max: 9 },
  { iso: "BS", label: "Bahamas", dial: "+1", min: 10, max: 10 },
  { iso: "BH", label: "Bahreïn", dial: "+973", min: 8, max: 8 },
  { iso: "BD", label: "Bangladesh", dial: "+880", min: 10, max: 10 },
  { iso: "BB", label: "Barbade", dial: "+1", min: 10, max: 10 },
  { iso: "BZ", label: "Belize", dial: "+501", min: 7, max: 7 },
  { iso: "BJ", label: "Bénin", dial: "+229", min: 8, max: 8 },
  { iso: "BM", label: "Bermudes", dial: "+1", min: 10, max: 10 },
  { iso: "BT", label: "Bhoutan", dial: "+975", min: 8, max: 8 },
  { iso: "BY", label: "Biélorussie", dial: "+375", min: 9, max: 9 },
  { iso: "BO", label: "Bolivie", dial: "+591", min: 8, max: 8 },
  { iso: "BA", label: "Bosnie-Herzégovine", dial: "+387", min: 8, max: 9 },
  { iso: "BW", label: "Botswana", dial: "+267", min: 8, max: 8 },
  { iso: "BR", label: "Brésil", dial: "+55", min: 10, max: 11 },
  { iso: "BN", label: "Brunei", dial: "+673", min: 7, max: 7 },
  { iso: "BG", label: "Bulgarie", dial: "+359", min: 8, max: 9 },
  { iso: "BF", label: "Burkina Faso", dial: "+226", min: 8, max: 8 },
  { iso: "KH", label: "Cambodge", dial: "+855", min: 8, max: 9 },
  { iso: "CA", label: "Canada", dial: "+1", min: 10, max: 10 },
  { iso: "CV", label: "Cap-Vert", dial: "+238", min: 7, max: 7 },
  { iso: "CL", label: "Chili", dial: "+56", min: 9, max: 9 },
  { iso: "CN", label: "Chine", dial: "+86", min: 11, max: 11 },
  { iso: "CY", label: "Chypre", dial: "+357", min: 8, max: 8 },
  { iso: "CO", label: "Colombie", dial: "+57", min: 10, max: 10 },
  { iso: "KM", label: "Comores", dial: "+269", min: 7, max: 7 },
  { iso: "KP", label: "Corée du Nord", dial: "+850", min: 10, max: 10 },
  { iso: "KR", label: "Corée du Sud", dial: "+82", min: 9, max: 10 },
  { iso: "CR", label: "Costa Rica", dial: "+506", min: 8, max: 8 },
  { iso: "HR", label: "Croatie", dial: "+385", min: 8, max: 9 },
  { iso: "CU", label: "Cuba", dial: "+53", min: 8, max: 8 },
  { iso: "CW", label: "Curaçao", dial: "+599", min: 7, max: 8 },
  { iso: "DK", label: "Danemark", dial: "+45", min: 8, max: 8 },
  { iso: "DJ", label: "Djibouti", dial: "+253", min: 8, max: 8 },
  { iso: "DM", label: "Dominique", dial: "+1", min: 10, max: 10 },
  { iso: "EG", label: "Égypte", dial: "+20", min: 10, max: 10 },
  { iso: "AE", label: "Émirats", dial: "+971", min: 9, max: 9 },
  { iso: "EC", label: "Équateur", dial: "+593", min: 9, max: 9 },
  { iso: "ER", label: "Érythrée", dial: "+291", min: 7, max: 7 },
  { iso: "ES", label: "Espagne", dial: "+34", min: 9, max: 9 },
  { iso: "EE", label: "Estonie", dial: "+372", min: 7, max: 8 },
  { iso: "SZ", label: "Eswatini", dial: "+268", min: 8, max: 8 },
  { iso: "VA", label: "État de la Cité du Vatican", dial: "+39", min: 9, max: 10 },
  { iso: "ET", label: "Éthiopie", dial: "+251", min: 9, max: 9 },
  { iso: "FJ", label: "Fidji", dial: "+679", min: 7, max: 7 },
  { iso: "FI", label: "Finlande", dial: "+358", min: 6, max: 10 },
  { iso: "GM", label: "Gambie", dial: "+220", min: 7, max: 7 },
  { iso: "GE", label: "Géorgie", dial: "+995", min: 9, max: 9 },
  { iso: "GI", label: "Gibraltar", dial: "+350", min: 8, max: 8 },
  { iso: "GR", label: "Grèce", dial: "+30", min: 10, max: 10 },
  { iso: "GD", label: "Grenade", dial: "+1", min: 10, max: 10 },
  { iso: "GL", label: "Groenland", dial: "+299", min: 6, max: 6 },
  { iso: "GP", label: "Guadeloupe", dial: "+590", min: 9, max: 9 },
  { iso: "GU", label: "Guam", dial: "+1", min: 10, max: 10 },
  { iso: "GT", label: "Guatemala", dial: "+502", min: 8, max: 8 },
  { iso: "GG", label: "Guernesey", dial: "+44", min: 10, max: 10 },
  { iso: "GN", label: "Guinée", dial: "+224", min: 9, max: 9 },
  { iso: "GQ", label: "Guinée équatoriale", dial: "+240", min: 9, max: 9 },
  { iso: "GW", label: "Guinée-Bissau", dial: "+245", min: 9, max: 9 },
  { iso: "GY", label: "Guyana", dial: "+592", min: 7, max: 7 },
  { iso: "GF", label: "Guyane française", dial: "+594", min: 9, max: 9 },
  { iso: "HT", label: "Haïti", dial: "+509", min: 8, max: 8 },
  { iso: "HN", label: "Honduras", dial: "+504", min: 8, max: 8 },
  { iso: "HU", label: "Hongrie", dial: "+36", min: 9, max: 9 },
  { iso: "CX", label: "Île Christmas", dial: "+61", min: 9, max: 9 },
  { iso: "AC", label: "Île de l’Ascension", dial: "+247", min: 5, max: 5 },
  { iso: "IM", label: "Île de Man", dial: "+44", min: 10, max: 10 },
  { iso: "NF", label: "Île Norfolk", dial: "+672", min: 6, max: 6 },
  { iso: "AX", label: "Îles Åland", dial: "+358", min: 6, max: 10 },
  { iso: "KY", label: "Îles Caïmans", dial: "+1", min: 10, max: 10 },
  { iso: "CC", label: "Îles Cocos", dial: "+61", min: 9, max: 9 },
  { iso: "CK", label: "Îles Cook", dial: "+682", min: 5, max: 5 },
  { iso: "FO", label: "Îles Féroé", dial: "+298", min: 6, max: 6 },
  { iso: "FK", label: "Îles Malouines", dial: "+500", min: 5, max: 5 },
  { iso: "MP", label: "Îles Mariannes du Nord", dial: "+1", min: 10, max: 10 },
  { iso: "MH", label: "Îles Marshall", dial: "+692", min: 7, max: 7 },
  { iso: "SB", label: "Îles Salomon", dial: "+677", min: 5, max: 7 },
  { iso: "TC", label: "Îles Turques-et-Caïques", dial: "+1", min: 10, max: 10 },
  { iso: "VG", label: "Îles Vierges britanniques", dial: "+1", min: 10, max: 10 },
  { iso: "VI", label: "Îles Vierges des États-Unis", dial: "+1", min: 10, max: 10 },
  { iso: "IN", label: "Inde", dial: "+91", min: 10, max: 10 },
  { iso: "ID", label: "Indonésie", dial: "+62", min: 9, max: 12 },
  { iso: "IQ", label: "Irak", dial: "+964", min: 10, max: 10 },
  { iso: "IR", label: "Iran", dial: "+98", min: 10, max: 10 },
  { iso: "IE", label: "Irlande", dial: "+353", min: 9, max: 9 },
  { iso: "IS", label: "Islande", dial: "+354", min: 7, max: 9 },
  { iso: "IL", label: "Israël", dial: "+972", min: 9, max: 9 },
  { iso: "IT", label: "Italie", dial: "+39", min: 9, max: 10 },
  { iso: "JM", label: "Jamaïque", dial: "+1", min: 10, max: 10 },
  { iso: "JP", label: "Japon", dial: "+81", min: 10, max: 10 },
  { iso: "JE", label: "Jersey", dial: "+44", min: 10, max: 10 },
  { iso: "JO", label: "Jordanie", dial: "+962", min: 9, max: 9 },
  { iso: "KZ", label: "Kazakhstan", dial: "+7", min: 10, max: 10 },
  { iso: "KG", label: "Kirghizstan", dial: "+996", min: 9, max: 9 },
  { iso: "KI", label: "Kiribati", dial: "+686", min: 8, max: 8 },
  { iso: "XK", label: "Kosovo", dial: "+383", min: 8, max: 8 },
  { iso: "KW", label: "Koweït", dial: "+965", min: 8, max: 8 },
  { iso: "RE", label: "La Réunion", dial: "+262", min: 9, max: 9 },
  { iso: "LA", label: "Laos", dial: "+856", min: 10, max: 10 },
  { iso: "LS", label: "Lesotho", dial: "+266", min: 8, max: 8 },
  { iso: "LV", label: "Lettonie", dial: "+371", min: 8, max: 8 },
  { iso: "LB", label: "Liban", dial: "+961", min: 7, max: 8 },
  { iso: "LR", label: "Liberia", dial: "+231", min: 7, max: 9 },
  { iso: "LY", label: "Libye", dial: "+218", min: 9, max: 9 },
  { iso: "LI", label: "Liechtenstein", dial: "+423", min: 7, max: 9 },
  { iso: "LT", label: "Lituanie", dial: "+370", min: 8, max: 8 },
  { iso: "LU", label: "Luxembourg", dial: "+352", min: 9, max: 9 },
  { iso: "MK", label: "Macédoine du Nord", dial: "+389", min: 8, max: 8 },
  { iso: "MG", label: "Madagascar", dial: "+261", min: 9, max: 9 },
  { iso: "MY", label: "Malaisie", dial: "+60", min: 9, max: 10 },
  { iso: "MW", label: "Malawi", dial: "+265", min: 9, max: 9 },
  { iso: "MV", label: "Maldives", dial: "+960", min: 7, max: 7 },
  { iso: "ML", label: "Mali", dial: "+223", min: 8, max: 8 },
  { iso: "MT", label: "Malte", dial: "+356", min: 8, max: 8 },
  { iso: "MA", label: "Maroc", dial: "+212", min: 9, max: 9 },
  { iso: "MQ", label: "Martinique", dial: "+596", min: 9, max: 9 },
  { iso: "MU", label: "Maurice", dial: "+230", min: 8, max: 8 },
  { iso: "MR", label: "Mauritanie", dial: "+222", min: 8, max: 8 },
  { iso: "YT", label: "Mayotte", dial: "+262", min: 9, max: 9 },
  { iso: "MX", label: "Mexique", dial: "+52", min: 10, max: 10 },
  { iso: "FM", label: "Micronésie", dial: "+691", min: 7, max: 7 },
  { iso: "MD", label: "Moldavie", dial: "+373", min: 8, max: 8 },
  { iso: "MC", label: "Monaco", dial: "+377", min: 8, max: 9 },
  { iso: "MN", label: "Mongolie", dial: "+976", min: 8, max: 8 },
  { iso: "ME", label: "Monténégro", dial: "+382", min: 8, max: 8 },
  { iso: "MS", label: "Montserrat", dial: "+1", min: 10, max: 10 },
  { iso: "MZ", label: "Mozambique", dial: "+258", min: 9, max: 9 },
  { iso: "MM", label: "Myanmar (Birmanie)", dial: "+95", min: 7, max: 10 },
  { iso: "NA", label: "Namibie", dial: "+264", min: 9, max: 9 },
  { iso: "NR", label: "Nauru", dial: "+674", min: 7, max: 7 },
  { iso: "NP", label: "Népal", dial: "+977", min: 10, max: 10 },
  { iso: "NI", label: "Nicaragua", dial: "+505", min: 8, max: 8 },
  { iso: "NE", label: "Niger", dial: "+227", min: 8, max: 8 },
  { iso: "NU", label: "Niue", dial: "+683", min: 4, max: 7 },
  { iso: "NO", label: "Norvège", dial: "+47", min: 8, max: 8 },
  { iso: "NC", label: "Nouvelle-Calédonie", dial: "+687", min: 6, max: 6 },
  { iso: "NZ", label: "Nouvelle-Zélande", dial: "+64", min: 8, max: 10 },
  { iso: "OM", label: "Oman", dial: "+968", min: 8, max: 8 },
  { iso: "UZ", label: "Ouzbékistan", dial: "+998", min: 9, max: 9 },
  { iso: "PK", label: "Pakistan", dial: "+92", min: 10, max: 10 },
  { iso: "PW", label: "Palaos", dial: "+680", min: 7, max: 7 },
  { iso: "PA", label: "Panama", dial: "+507", min: 7, max: 8 },
  { iso: "PG", label: "Papouasie-Nouvelle-Guinée", dial: "+675", min: 8, max: 8 },
  { iso: "PY", label: "Paraguay", dial: "+595", min: 9, max: 9 },
  { iso: "NL", label: "Pays-Bas", dial: "+31", min: 9, max: 11 },
  { iso: "BQ", label: "Pays-Bas caribéens", dial: "+599", min: 7, max: 7 },
  { iso: "PE", label: "Pérou", dial: "+51", min: 9, max: 9 },
  { iso: "PH", label: "Philippines", dial: "+63", min: 10, max: 10 },
  { iso: "PL", label: "Pologne", dial: "+48", min: 9, max: 9 },
  { iso: "PF", label: "Polynésie française", dial: "+689", min: 8, max: 8 },
  { iso: "PR", label: "Porto Rico", dial: "+1", min: 10, max: 10 },
  { iso: "QA", label: "Qatar", dial: "+974", min: 8, max: 8 },
  { iso: "HK", label: "R.A.S. chinoise de Hong Kong", dial: "+852", min: 8, max: 8 },
  { iso: "MO", label: "R.A.S. chinoise de Macao", dial: "+853", min: 8, max: 8 },
  { iso: "DO", label: "République dominicaine", dial: "+1", min: 10, max: 10 },
  { iso: "RO", label: "Roumanie", dial: "+40", min: 9, max: 9 },
  { iso: "RU", label: "Russie", dial: "+7", min: 10, max: 10 },
  { iso: "EH", label: "Sahara occidental", dial: "+212", min: 9, max: 9 },
  { iso: "BL", label: "Saint-Barthélemy", dial: "+590", min: 9, max: 9 },
  { iso: "KN", label: "Saint-Christophe-et-Niévès", dial: "+1", min: 10, max: 10 },
  { iso: "SM", label: "Saint-Marin", dial: "+378", min: 8, max: 8 },
  { iso: "MF", label: "Saint-Martin", dial: "+590", min: 9, max: 9 },
  { iso: "SX", label: "Saint-Martin (partie néerlandaise)", dial: "+1", min: 10, max: 10 },
  { iso: "PM", label: "Saint-Pierre-et-Miquelon", dial: "+508", min: 6, max: 9 },
  { iso: "VC", label: "Saint-Vincent-et-les Grenadines", dial: "+1", min: 10, max: 10 },
  { iso: "SH", label: "Sainte-Hélène", dial: "+290", min: 5, max: 5 },
  { iso: "LC", label: "Sainte-Lucie", dial: "+1", min: 10, max: 10 },
  { iso: "SV", label: "Salvador", dial: "+503", min: 8, max: 8 },
  { iso: "WS", label: "Samoa", dial: "+685", min: 7, max: 10 },
  { iso: "AS", label: "Samoa américaines", dial: "+1", min: 10, max: 10 },
  { iso: "ST", label: "Sao Tomé-et-Principe", dial: "+239", min: 7, max: 7 },
  { iso: "RS", label: "Serbie", dial: "+381", min: 8, max: 10 },
  { iso: "SC", label: "Seychelles", dial: "+248", min: 7, max: 7 },
  { iso: "SL", label: "Sierra Leone", dial: "+232", min: 8, max: 8 },
  { iso: "SG", label: "Singapour", dial: "+65", min: 8, max: 8 },
  { iso: "SK", label: "Slovaquie", dial: "+421", min: 9, max: 9 },
  { iso: "SI", label: "Slovénie", dial: "+386", min: 8, max: 8 },
  { iso: "SO", label: "Somalie", dial: "+252", min: 7, max: 9 },
  { iso: "SD", label: "Soudan", dial: "+249", min: 9, max: 9 },
  { iso: "SS", label: "Soudan du Sud", dial: "+211", min: 9, max: 9 },
  { iso: "LK", label: "Sri Lanka", dial: "+94", min: 9, max: 9 },
  { iso: "SE", label: "Suède", dial: "+46", min: 9, max: 9 },
  { iso: "CH", label: "Suisse", dial: "+41", min: 9, max: 9 },
  { iso: "SR", label: "Suriname", dial: "+597", min: 7, max: 7 },
  { iso: "SJ", label: "Svalbard et Jan Mayen", dial: "+47", min: 8, max: 8 },
  { iso: "SY", label: "Syrie", dial: "+963", min: 9, max: 9 },
  { iso: "TJ", label: "Tadjikistan", dial: "+992", min: 9, max: 9 },
  { iso: "TW", label: "Taïwan", dial: "+886", min: 9, max: 9 },
  { iso: "CZ", label: "Tchéquie", dial: "+420", min: 9, max: 9 },
  { iso: "IO", label: "Territoire britannique de l’océan Indien", dial: "+246", min: 7, max: 7 },
  { iso: "PS", label: "Territoires palestiniens", dial: "+970", min: 9, max: 9 },
  { iso: "TH", label: "Thaïlande", dial: "+66", min: 9, max: 9 },
  { iso: "TL", label: "Timor oriental", dial: "+670", min: 8, max: 8 },
  { iso: "TG", label: "Togo", dial: "+228", min: 8, max: 8 },
  { iso: "TK", label: "Tokelau", dial: "+690", min: 4, max: 7 },
  { iso: "TO", label: "Tonga", dial: "+676", min: 7, max: 7 },
  { iso: "TT", label: "Trinité-et-Tobago", dial: "+1", min: 10, max: 10 },
  { iso: "TA", label: "Tristan da Cunha", dial: "+290", min: 4, max: 4 },
  { iso: "TN", label: "Tunisie", dial: "+216", min: 8, max: 8 },
  { iso: "TM", label: "Turkménistan", dial: "+993", min: 8, max: 8 },
  { iso: "TR", label: "Turquie", dial: "+90", min: 10, max: 10 },
  { iso: "TV", label: "Tuvalu", dial: "+688", min: 6, max: 7 },
  { iso: "UA", label: "Ukraine", dial: "+380", min: 9, max: 9 },
  { iso: "UY", label: "Uruguay", dial: "+598", min: 8, max: 8 },
  { iso: "VU", label: "Vanuatu", dial: "+678", min: 7, max: 7 },
  { iso: "VE", label: "Venezuela", dial: "+58", min: 10, max: 10 },
  { iso: "VN", label: "Viêt Nam", dial: "+84", min: 9, max: 9 },
  { iso: "WF", label: "Wallis-et-Futuna", dial: "+681", min: 6, max: 6 },
  { iso: "YE", label: "Yémen", dial: "+967", min: 9, max: 9 },
  { iso: "ZM", label: "Zambie", dial: "+260", min: 9, max: 9 },
  { iso: "ZW", label: "Zimbabwe", dial: "+263", min: 9, max: 9 },
] as const;

export type CountryDial = (typeof COUNTRY_DIALS)[number];

export const DEFAULT_DIAL = "+243";

export const DEFAULT_ISO = "CD";

/** Pays « principal » quand plusieurs pays partagent un indicatif (+1, +7…). */
const MAIN_FOR_DIAL: Record<string, string> = {
  "+1": "US",
  "+7": "RU",
  "+39": "IT",
  "+44": "GB",
  "+47": "NO",
  "+61": "AU",
  "+212": "MA",
  "+262": "RE",
  "+290": "SH",
  "+358": "FI",
  "+590": "GP",
  "+599": "CW",
};

/**
 * Numéros saisis sans « + » : on ne reconnaît l'indicatif que pour les pays
 * prioritaires (sinon « 81… » serait pris pour le Japon).
 */
const NO_PLUS_ISOS = new Set([
  "CD", "CG", "AO", "RW", "BI", "UG", "TZ", "KE", "CM", "GA", "CF", "TD",
  "NG", "GH", "SN", "CI", "ZA", "PT", "FR", "BE", "DE", "GB", "US",
]);

export function countryByIso(iso: string | null | undefined): CountryDial | null {
  if (!iso) return null;
  const code = iso.toUpperCase();
  return COUNTRY_DIALS.find((c) => c.iso === code) ?? null;
}

/** Pays d'un indicatif ; `hintIso` départage les indicatifs partagés (Canada / USA…). */
export function countryByDial(dial: string, hintIso?: string | null): CountryDial {
  const hint = countryByIso(hintIso);
  if (hint && hint.dial === dial) return hint;
  return (
    countryByIso(MAIN_FOR_DIAL[dial]) ??
    COUNTRY_DIALS.find((c) => c.dial === dial) ??
    COUNTRY_DIALS[0]
  );
}

/** Drapeau emoji depuis le code ISO (CD → 🇨🇩). */
export function flagEmoji(iso: string) {
  return [...iso.toUpperCase()]
    .map((ch) => String.fromCodePoint(0x1f1e6 - 65 + ch.charCodeAt(0)))
    .join("");
}

export function countryMatches(country: CountryDial, query: string) {
  const q = query.trim().toLowerCase().replace(/^00/, "+");
  if (!q) return true;
  const hay = `${country.label} ${country.iso} ${country.dial}`.toLowerCase();
  const digits = q.replace(/\D/g, "");
  return (
    hay.includes(q) ||
    (digits.length > 0 && country.dial.includes(digits))
  );
}

function digitsAndPlus(raw: string) {
  return raw.replace(/[^\d+]/g, "").replace(/(?!^)\+/g, "");
}

/**
 * Pays où le 0 initial fait partie du numéro (Côte d'Ivoire « 07… »,
 * Congo-Brazzaville « 06… ») : l'enlever rend le numéro trop court.
 */
const KEEPS_LEADING_ZERO = new Set(["+225", "+242"]);

export function keepsLeadingZero(dial: string) {
  return KEEPS_LEADING_ZERO.has(dial);
}

/** Chiffres nationaux, sans le 0 de préfixe (sauf pays où il compte). */
export function nationalDigits(raw: string, max?: number, dial?: string) {
  const digits = raw.replace(/\D/g, "");
  const n =
    dial && keepsLeadingZero(dial) ? digits : digits.replace(/^0+/, "");
  if (max != null) return n.slice(0, max);
  return n;
}

export function splitPhone(raw: string): { dial: string; national: string } {
  const cleaned = digitsAndPlus(raw.trim());
  if (!cleaned) return { dial: DEFAULT_DIAL, national: "" };

  const e164 = cleaned.startsWith("00")
    ? `+${cleaned.slice(2)}`
    : cleaned.startsWith("+")
      ? cleaned
      : cleaned;

  const ranked = [...COUNTRY_DIALS].sort(
    (a, b) => b.dial.length - a.dial.length,
  );
  for (const c of ranked) {
    if (e164.startsWith(c.dial)) {
      return {
        dial: c.dial,
        national: nationalDigits(e164.slice(c.dial.length), c.max, c.dial),
      };
    }
    const noPlus = c.dial.slice(1);
    if (!e164.startsWith("+") && NO_PLUS_ISOS.has(c.iso) && e164.startsWith(noPlus)) {
      return {
        dial: c.dial,
        national: nationalDigits(e164.slice(noPlus.length), c.max, c.dial),
      };
    }
  }

  const fallback = countryByDial(DEFAULT_DIAL);
  return {
    dial: DEFAULT_DIAL,
    national: nationalDigits(e164.replace(/^\+/, ""), fallback.max),
  };
}

export function composePhone(dial: string, national: string) {
  const country = countryByDial(dial);
  const n = nationalDigits(national, country.max, country.dial);
  if (!n) return "";
  return `${country.dial}${n}`;
}

export function isValidContactPhone(raw: string) {
  const parts = splitPhone(raw);
  const country = countryByDial(parts.dial);
  const n = nationalDigits(parts.national, country.max, country.dial);
  return n.length >= country.min && n.length <= country.max;
}

export function looksLikeEmail(raw: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw.trim());
}

/** Saisie identifiant : lettres / @ = e-mail, sinon téléphone. */
export function looksLikeEmailInput(raw: string) {
  return /[A-Za-z@]/.test(raw.trim());
}

/** Identifiant saisi comme téléphone: uniquement chiffres (ou + en tête). */
export function looksLikeNumericPhoneInput(raw: string) {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  // Accepte les formats téléphone courants sans basculer en mode e-mail.
  if (/[A-Za-z@]/.test(trimmed)) return false;
  return /^\+?[\d\s().-]+$/.test(trimmed) && /\d/.test(trimmed);
}

/**
 * Numéro provisoire d'un compte créé par e-mail (voir `temp-phone.ts`) :
 * indicatif + « 00 » + hasard. Les indicatifs n'étant jamais préfixes l'un de
 * l'autre, le premier trouvé suffit.
 */
export const TEMP_PHONE_PREFIX = "00";

export function isTemporaryPhone(raw: string | null | undefined) {
  const e164 = digitsAndPlus((raw ?? "").trim()).replace(/^00/, "+");
  // Sans indicatif on ne conclut rien : « 810012345 » est un numéro de RDC,
  // pas « Japon (+81) + 00 ».
  if (!e164.startsWith("+")) return false;
  return COUNTRY_DIALS.some((c) =>
    e164.startsWith(`${c.dial}${TEMP_PHONE_PREFIX}`),
  );
}

/**
 * Numéro où l'on peut vraiment joindre la personne. À utiliser partout où un
 * numéro sort de l'API ou sert à envoyer : un numéro provisoire vaut « aucun ».
 */
export function reachablePhone(raw: string | null | undefined): string | null {
  const phone = raw?.trim();
  return phone && !isTemporaryPhone(phone) ? phone : null;
}

/**
 * Numéro enregistré : toujours « + indicatif + numéro ». Sans indicatif saisi,
 * `hintIso` (pays du compte) le fournit ; à défaut, la RDC.
 */
export function normalizeAccountPhone(
  raw: string,
  hintIso?: string | null,
): string | null {
  const trimmed = raw.trim();
  if (!trimmed || looksLikeEmailInput(trimmed)) return null;
  // Jamais de connexion, d'inscription ni de code avec un numéro provisoire.
  if (isTemporaryPhone(trimmed)) return null;
  const hint = countryByIso(hintIso);
  const digits = trimmed.replace(/\D/g, "");
  const local = !/^\s*(\+|00)/.test(trimmed);
  if (hint && local && !digits.startsWith(hint.dial.slice(1))) {
    const national = nationalDigits(digits, undefined, hint.dial);
    return national.length >= hint.min && national.length <= hint.max
      ? `${hint.dial}${national}`
      : null;
  }
  const parts = splitPhone(trimmed);
  const e164 = composePhone(parts.dial, parts.national);
  if (isTemporaryPhone(e164)) return null;
  return isValidContactPhone(e164) ? e164 : null;
}
