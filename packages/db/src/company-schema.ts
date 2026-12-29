import type { SqliteDriver } from "./driver-types.ts";

/**
 * Baseline SQLite DDL for a newly created LibreConta company database.
 * Uses `CREATE TABLE IF NOT EXISTS` so it is a safe no-op for databases
 * migrated from legacy DBF files while allowing brand-new companies to work
 * immediately across all accounting, inventory, payroll, and fiscal screens.
 */
export const COMPANY_BASE_DDL = `
CREATE TABLE IF NOT EXISTS conturi (
  _recno INTEGER PRIMARY KEY AUTOINCREMENT,
  cont TEXT NOT NULL DEFAULT '',
  denumire TEXT NOT NULL DEFAULT '',
  tip TEXT NOT NULL DEFAULT 'B',
  deb_init TEXT NOT NULL DEFAULT '0.00',
  cred_init TEXT NOT NULL DEFAULT '0.00',
  deb_prec TEXT NOT NULL DEFAULT '0.00',
  cred_prec TEXT NOT NULL DEFAULT '0.00',
  cont_inch TEXT NOT NULL DEFAULT '',
  deb_init_v TEXT NOT NULL DEFAULT '0.00',
  cred_init_ TEXT NOT NULL DEFAULT '0.00',
  deb_prec_v TEXT NOT NULL DEFAULT '0.00',
  cred_prec_ TEXT NOT NULL DEFAULT '0.00',
  cod_valuta TEXT NOT NULL DEFAULT 'RON',
  blocat INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_conturi_cont ON conturi(cont);

CREATE TABLE IF NOT EXISTS furnizori (
  _recno INTEGER PRIMARY KEY AUTOINCREMENT,
  cod TEXT NOT NULL DEFAULT '',
  denumire TEXT NOT NULL DEFAULT '',
  cod_fiscal TEXT NOT NULL DEFAULT '',
  reg_com TEXT NOT NULL DEFAULT '',
  analitic TEXT NOT NULL DEFAULT '',
  zs INTEGER NOT NULL DEFAULT 30,
  judet TEXT NOT NULL DEFAULT '',
  adresa TEXT NOT NULL DEFAULT '',
  banca TEXT NOT NULL DEFAULT '',
  cont_banca TEXT NOT NULL DEFAULT '',
  filiala TEXT NOT NULL DEFAULT '',
  grupa TEXT NOT NULL DEFAULT '',
  tip_tert TEXT NOT NULL DEFAULT '',
  tara TEXT NOT NULL DEFAULT 'RO',
  tel TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  is_tva INTEGER NOT NULL DEFAULT 1,
  agent TEXT NOT NULL DEFAULT '',
  den_agent TEXT NOT NULL DEFAULT '',
  blocat INTEGER NOT NULL DEFAULT 0,
  localitate TEXT NOT NULL DEFAULT '',
  cod_post TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_furnizori_cod ON furnizori(cod);

CREATE TABLE IF NOT EXISTS clienti (
  _recno INTEGER PRIMARY KEY AUTOINCREMENT,
  cod TEXT NOT NULL DEFAULT '',
  denumire TEXT NOT NULL DEFAULT '',
  cod_fiscal TEXT NOT NULL DEFAULT '',
  reg_com TEXT NOT NULL DEFAULT '',
  analitic TEXT NOT NULL DEFAULT '',
  zs INTEGER NOT NULL DEFAULT 30,
  discount TEXT NOT NULL DEFAULT '0.00',
  adresa TEXT NOT NULL DEFAULT '',
  judet TEXT NOT NULL DEFAULT '',
  banca TEXT NOT NULL DEFAULT '',
  cont_banca TEXT NOT NULL DEFAULT '',
  filiala TEXT NOT NULL DEFAULT '',
  grupa TEXT NOT NULL DEFAULT '',
  tip_tert TEXT NOT NULL DEFAULT '',
  tara TEXT NOT NULL DEFAULT 'RO',
  tel TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  is_tva INTEGER NOT NULL DEFAULT 1,
  blocat INTEGER NOT NULL DEFAULT 0,
  localitate TEXT NOT NULL DEFAULT '',
  cod_post TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_clienti_cod ON clienti(cod);

CREATE TABLE IF NOT EXISTS articole (
  _recno INTEGER PRIMARY KEY AUTOINCREMENT,
  cod TEXT NOT NULL DEFAULT '',
  denumire TEXT NOT NULL DEFAULT '',
  um TEXT NOT NULL DEFAULT 'BUC',
  tva TEXT NOT NULL DEFAULT '21',
  den_tip TEXT NOT NULL DEFAULT 'Marfuri',
  tip TEXT NOT NULL DEFAULT 'M',
  stoc TEXT NOT NULL DEFAULT '0.000',
  pret_vanz TEXT NOT NULL DEFAULT '0.0000',
  pret_v_tva TEXT NOT NULL DEFAULT '0.0000',
  blocat INTEGER NOT NULL DEFAULT 0,
  cod_bare TEXT NOT NULL DEFAULT '',
  grupa TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_articole_cod ON articole(cod);

CREATE TABLE IF NOT EXISTS gestiuni (
  _recno INTEGER PRIMARY KEY AUTOINCREMENT,
  cod TEXT NOT NULL DEFAULT '',
  denumire TEXT NOT NULL DEFAULT '',
  gestionar TEXT NOT NULL DEFAULT '',
  tip_eval INTEGER NOT NULL DEFAULT 1,
  glob_371 TEXT NOT NULL DEFAULT '371',
  glob_378 TEXT NOT NULL DEFAULT '378',
  glob_707 TEXT NOT NULL DEFAULT '707',
  glob_4428 TEXT NOT NULL DEFAULT '4428',
  glob_607 TEXT NOT NULL DEFAULT '607',
  proctva TEXT NOT NULL DEFAULT '21',
  categorie TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_gestiuni_cod ON gestiuni(cod);

CREATE TABLE IF NOT EXISTS salariati (
  _recno INTEGER PRIMARY KEY AUTOINCREMENT,
  cod TEXT NOT NULL DEFAULT '',
  nume TEXT NOT NULL DEFAULT '',
  prenume TEXT NOT NULL DEFAULT '',
  functie TEXT NOT NULL DEFAULT '',
  tip TEXT NOT NULL DEFAULT 'N',
  funct_baza INTEGER NOT NULL DEFAULT 1,
  ore_zi INTEGER NOT NULL DEFAULT 8,
  ore_luna INTEGER NOT NULL DEFAULT 168,
  grupa TEXT NOT NULL DEFAULT '',
  salar_brut REAL NOT NULL DEFAULT 0,
  sal_orar TEXT NOT NULL DEFAULT '0.00',
  cn TEXT NOT NULL DEFAULT '',
  localitate TEXT NOT NULL DEFAULT '',
  judet TEXT NOT NULL DEFAULT '',
  tel TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  iban TEXT NOT NULL DEFAULT '',
  datai TEXT NOT NULL DEFAULT '',
  datal TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_salariati_cod ON salariati(cod);

CREATE TABLE IF NOT EXISTS intrari (
  _recno INTEGER PRIMARY KEY AUTOINCREMENT,
  id_intrare INTEGER NOT NULL DEFAULT 0,
  nr_nir TEXT NOT NULL DEFAULT '',
  nr_intrare TEXT NOT NULL DEFAULT '',
  cod TEXT NOT NULL DEFAULT '',
  denumire TEXT NOT NULL DEFAULT '',
  tvai INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL DEFAULT '',
  scadent TEXT NOT NULL DEFAULT '',
  neachitat TEXT NOT NULL DEFAULT '0.00',
  baza_tva TEXT NOT NULL DEFAULT '0.00',
  transp_lei TEXT NOT NULL DEFAULT '0.00',
  tva TEXT NOT NULL DEFAULT '0.00',
  total TEXT NOT NULL DEFAULT '0.00',
  validat TEXT NOT NULL DEFAULT '',
  cont_fur TEXT NOT NULL DEFAULT '401',
  tip TEXT NOT NULL DEFAULT 'F',
  data_doc TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_intrari_id ON intrari(id_intrare);
CREATE INDEX IF NOT EXISTS idx_intrari_data ON intrari(data);

CREATE TABLE IF NOT EXISTS intr_det (
  _recno INTEGER PRIMARY KEY AUTOINCREMENT,
  id_u INTEGER NOT NULL DEFAULT 0,
  id_intrare INTEGER NOT NULL DEFAULT 0,
  cod TEXT NOT NULL DEFAULT '',
  denumire TEXT NOT NULL DEFAULT '',
  gestiune TEXT NOT NULL DEFAULT '',
  den_gest TEXT NOT NULL DEFAULT '',
  den_tip TEXT NOT NULL DEFAULT '',
  um TEXT NOT NULL DEFAULT 'BUC',
  tva_art TEXT NOT NULL DEFAULT '21',
  cantitate TEXT NOT NULL DEFAULT '0.000',
  pret_unita TEXT NOT NULL DEFAULT '0.0000',
  valoare TEXT NOT NULL DEFAULT '0.00',
  transp_lei TEXT NOT NULL DEFAULT '0.00',
  tva_ded TEXT NOT NULL DEFAULT '0.00',
  total TEXT NOT NULL DEFAULT '0.00',
  cont TEXT NOT NULL DEFAULT '371',
  tip_ded TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_intr_det_parent ON intr_det(id_intrare);

CREATE TABLE IF NOT EXISTS iesiri (
  _recno INTEGER PRIMARY KEY AUTOINCREMENT,
  nr_iesire TEXT NOT NULL DEFAULT '',
  id_iesire INTEGER NOT NULL DEFAULT 0,
  cod TEXT NOT NULL DEFAULT '',
  denumire TEXT NOT NULL DEFAULT '',
  tvai INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL DEFAULT '',
  scadent TEXT NOT NULL DEFAULT '',
  baza_tva TEXT NOT NULL DEFAULT '0.00',
  tva TEXT NOT NULL DEFAULT '0.00',
  validat TEXT NOT NULL DEFAULT '',
  total TEXT NOT NULL DEFAULT '0.00',
  neachitat TEXT NOT NULL DEFAULT '0.00',
  adaos TEXT NOT NULL DEFAULT '0.00',
  cont_cli TEXT NOT NULL DEFAULT '4111',
  tip TEXT NOT NULL DEFAULT 'F',
  data_doc TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_iesiri_id ON iesiri(id_iesire);
CREATE INDEX IF NOT EXISTS idx_iesiri_data ON iesiri(data);

CREATE TABLE IF NOT EXISTS ies_det (
  _recno INTEGER PRIMARY KEY AUTOINCREMENT,
  id_u INTEGER NOT NULL DEFAULT 0,
  id_iesire INTEGER NOT NULL DEFAULT 0,
  gestiune TEXT NOT NULL DEFAULT '',
  den_gest TEXT NOT NULL DEFAULT '',
  cod TEXT NOT NULL DEFAULT '',
  denumire TEXT NOT NULL DEFAULT '',
  den_tip TEXT NOT NULL DEFAULT '',
  um TEXT NOT NULL DEFAULT 'BUC',
  tva_art TEXT NOT NULL DEFAULT '21',
  cantitate TEXT NOT NULL DEFAULT '0.000',
  pret_unita TEXT NOT NULL DEFAULT '0.0000',
  pu_tva TEXT NOT NULL DEFAULT '0.0000',
  valoare TEXT NOT NULL DEFAULT '0.00',
  tva_ded TEXT NOT NULL DEFAULT '0.00',
  total TEXT NOT NULL DEFAULT '0.00',
  cont TEXT NOT NULL DEFAULT '707'
);
CREATE INDEX IF NOT EXISTS idx_ies_det_parent ON ies_det(id_iesire);

CREATE TABLE IF NOT EXISTS registru (
  _recno INTEGER PRIMARY KEY AUTOINCREMENT,
  id_nota INTEGER NOT NULL DEFAULT 0,
  validat TEXT NOT NULL DEFAULT 'V',
  ip TEXT NOT NULL DEFAULT '',
  cont_d TEXT NOT NULL DEFAULT '',
  cont_c TEXT NOT NULL DEFAULT '',
  suma TEXT NOT NULL DEFAULT '0.00',
  cod_valuta TEXT NOT NULL DEFAULT 'RON',
  curs TEXT NOT NULL DEFAULT '1.0000',
  suma_val TEXT NOT NULL DEFAULT '0.00',
  tva TEXT NOT NULL DEFAULT '0.00',
  explicatie TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL DEFAULT '',
  id_cont_d TEXT NOT NULL DEFAULT '',
  id_cont_c TEXT NOT NULL DEFAULT '',
  categorie TEXT NOT NULL DEFAULT '',
  ndp TEXT NOT NULL DEFAULT '',
  fel_d TEXT NOT NULL DEFAULT '',
  tip TEXT NOT NULL DEFAULT '',
  cod TEXT NOT NULL DEFAULT '',
  tip_o TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_registru_data ON registru(data);
CREATE INDEX IF NOT EXISTS idx_registru_nota ON registru(id_nota);
CREATE INDEX IF NOT EXISTS idx_registru_cont_d ON registru(cont_d);
CREATE INDEX IF NOT EXISTS idx_registru_cont_c ON registru(cont_c);

CREATE TABLE IF NOT EXISTS inchideri (
  _recno INTEGER PRIMARY KEY AUTOINCREMENT,
  luna_i INTEGER NOT NULL DEFAULT 0,
  an_i INTEGER NOT NULL DEFAULT 0,
  inch_gest INTEGER NOT NULL DEFAULT 0,
  inch_371 INTEGER NOT NULL DEFAULT 0,
  inch_tva INTEGER NOT NULL DEFAULT 0,
  inch_mf INTEGER NOT NULL DEFAULT 0,
  inch_imp INTEGER NOT NULL DEFAULT 0,
  inch_cv INTEGER NOT NULL DEFAULT 0,
  inch_avans INTEGER NOT NULL DEFAULT 0,
  id_gest INTEGER NOT NULL DEFAULT 0,
  id_371 INTEGER NOT NULL DEFAULT 0,
  id_tva INTEGER NOT NULL DEFAULT 0,
  id_mf INTEGER NOT NULL DEFAULT 0,
  id_imp INTEGER NOT NULL DEFAULT 0,
  id_cv INTEGER NOT NULL DEFAULT 0,
  id_avans INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_inchideri_period ON inchideri(an_i, luna_i);

CREATE TABLE IF NOT EXISTS miscari (
  _recno INTEGER PRIMARY KEY AUTOINCREMENT,
  id_u INTEGER NOT NULL DEFAULT 0,
  id INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL DEFAULT '',
  cod_art TEXT NOT NULL DEFAULT '',
  gestiune TEXT NOT NULL DEFAULT '',
  cantitate TEXT NOT NULL DEFAULT '0.000',
  cant_nesti TEXT NOT NULL DEFAULT '0.000',
  pret TEXT NOT NULL DEFAULT '0.0000',
  tip_doc TEXT NOT NULL DEFAULT '',
  nr_doc TEXT NOT NULL DEFAULT '',
  suma_desc TEXT NOT NULL DEFAULT '0.00',
  lot TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_miscari_art_gest ON miscari(cod_art, gestiune, data);

CREATE TABLE IF NOT EXISTS bonuri (
  _recno INTEGER PRIMARY KEY AUTOINCREMENT,
  id INTEGER NOT NULL DEFAULT 0,
  nr TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL DEFAULT '',
  gestiune TEXT NOT NULL DEFAULT '',
  den_gest TEXT NOT NULL DEFAULT '',
  den_sal TEXT NOT NULL DEFAULT '',
  cod_sal TEXT NOT NULL DEFAULT '',
  explicatie TEXT NOT NULL DEFAULT '',
  valoare TEXT NOT NULL DEFAULT '0.00',
  validat TEXT NOT NULL DEFAULT '',
  is_oi INTEGER NOT NULL DEFAULT 0,
  comanda TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS bon_det (
  _recno INTEGER PRIMARY KEY AUTOINCREMENT,
  id INTEGER NOT NULL DEFAULT 0,
  id_u INTEGER NOT NULL DEFAULT 0,
  validat TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL DEFAULT '',
  gestiune TEXT NOT NULL DEFAULT '',
  den_gest TEXT NOT NULL DEFAULT '',
  cod TEXT NOT NULL DEFAULT '',
  denumire TEXT NOT NULL DEFAULT '',
  um TEXT NOT NULL DEFAULT 'BUC',
  den_tip TEXT NOT NULL DEFAULT '',
  cantitate TEXT NOT NULL DEFAULT '0.000',
  pret TEXT NOT NULL DEFAULT '0.0000',
  valoare TEXT NOT NULL DEFAULT '0.00',
  is_prod INTEGER NOT NULL DEFAULT 0,
  explicatie TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS transferuri (
  _recno INTEGER PRIMARY KEY AUTOINCREMENT,
  id INTEGER NOT NULL DEFAULT 0,
  nr TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL DEFAULT '',
  gestiune1 TEXT NOT NULL DEFAULT '',
  den_gest1 TEXT NOT NULL DEFAULT '',
  gestiune2 TEXT NOT NULL DEFAULT '',
  den_gest2 TEXT NOT NULL DEFAULT '',
  is_gv INTEGER NOT NULL DEFAULT 0,
  valoare TEXT NOT NULL DEFAULT '0.00',
  explicatie TEXT NOT NULL DEFAULT '',
  validat TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS art_ante (
  _recno INTEGER PRIMARY KEY AUTOINCREMENT,
  cod_art TEXT NOT NULL DEFAULT '',
  operatie TEXT NOT NULL DEFAULT '',
  denumire TEXT NOT NULL DEFAULT '',
  den_tip TEXT NOT NULL DEFAULT '',
  um TEXT NOT NULL DEFAULT 'BUC',
  cantitate TEXT NOT NULL DEFAULT '1.000',
  gestiune TEXT NOT NULL DEFAULT '',
  den_gest TEXT NOT NULL DEFAULT '',
  suma_r TEXT NOT NULL DEFAULT '0.00'
);

CREATE TABLE IF NOT EXISTS art_a_det (
  _recno INTEGER PRIMARY KEY AUTOINCREMENT,
  cod_art TEXT NOT NULL DEFAULT '',
  cod_r TEXT NOT NULL DEFAULT '',
  cod TEXT NOT NULL DEFAULT '',
  denumire TEXT NOT NULL DEFAULT '',
  den_tip TEXT NOT NULL DEFAULT '',
  um TEXT NOT NULL DEFAULT 'BUC',
  cantitate TEXT NOT NULL DEFAULT '0.000',
  gestiune TEXT NOT NULL DEFAULT '',
  den_gest TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS calcule (
  _recno INTEGER PRIMARY KEY AUTOINCREMENT,
  id INTEGER NOT NULL DEFAULT 0,
  nr INTEGER NOT NULL DEFAULT 0,
  nume TEXT NOT NULL DEFAULT '',
  prenume TEXT NOT NULL DEFAULT '',
  cod TEXT NOT NULL DEFAULT '',
  norma INTEGER NOT NULL DEFAULT 8,
  salariu TEXT NOT NULL DEFAULT '0.00',
  sal_real TEXT NOT NULL DEFAULT '0.00',
  c_odihna TEXT NOT NULL DEFAULT '0.00',
  fs INTEGER NOT NULL DEFAULT 0,
  ass INTEGER NOT NULL DEFAULT 0,
  lucrat INTEGER NOT NULL DEFAULT 0,
  ore_co INTEGER NOT NULL DEFAULT 0,
  ore_cm INTEGER NOT NULL DEFAULT 0,
  brut TEXT NOT NULL DEFAULT '0.00',
  s_total TEXT NOT NULL DEFAULT '0.00',
  tichete TEXT NOT NULL DEFAULT '0.00',
  brut_impoz TEXT NOT NULL DEFAULT '0.00',
  pensie TEXT NOT NULL DEFAULT '0.00',
  somaj TEXT NOT NULL DEFAULT '0.00',
  sanatate TEXT NOT NULL DEFAULT '0.00',
  ven_net TEXT NOT NULL DEFAULT '0.00',
  ded_pers TEXT NOT NULL DEFAULT '0.00',
  baza_calc TEXT NOT NULL DEFAULT '0.00',
  impozit TEXT NOT NULL DEFAULT '0.00',
  net TEXT NOT NULL DEFAULT '0.00',
  avans TEXT NOT NULL DEFAULT '0.00',
  retineri TEXT NOT NULL DEFAULT '0.00',
  rest_plata TEXT NOT NULL DEFAULT '0.00'
);
CREATE INDEX IF NOT EXISTS idx_calcule_id ON calcule(id);

CREATE TABLE IF NOT EXISTS efact_ist (
  _recno INTEGER PRIMARY KEY AUTOINCREMENT,
  id_u INTEGER NOT NULL DEFAULT 0,
  id_factura INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL DEFAULT '',
  operatiune TEXT NOT NULL DEFAULT '',
  id_solicit TEXT NOT NULL DEFAULT '',
  recipisa TEXT NOT NULL DEFAULT '',
  cale TEXT NOT NULL DEFAULT '',
  mesaj TEXT NOT NULL DEFAULT '',
  status INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS revisal_ist (
  _recno INTEGER PRIMARY KEY AUTOINCREMENT,
  responseid TEXT NOT NULL DEFAULT '',
  messageid TEXT NOT NULL DEFAULT '',
  operation TEXT NOT NULL DEFAULT '',
  success INTEGER NOT NULL DEFAULT 0,
  descriere TEXT NOT NULL DEFAULT '',
  continut TEXT NOT NULL DEFAULT '',
  data_mesaj TEXT NOT NULL DEFAULT '',
  citit INTEGER NOT NULL DEFAULT 0,
  ref TEXT NOT NULL DEFAULT '',
  tip TEXT NOT NULL DEFAULT '',
  cod_sal TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS societ (
  _recno INTEGER PRIMARY KEY AUTOINCREMENT,
  cap_soc TEXT NOT NULL DEFAULT '200.00',
  cod_caen TEXT NOT NULL DEFAULT '',
  localitate TEXT NOT NULL DEFAULT '',
  judet TEXT NOT NULL DEFAULT '',
  a_jud TEXT NOT NULL DEFAULT 'B',
  strada TEXT NOT NULL DEFAULT '',
  nr TEXT NOT NULL DEFAULT '',
  bl TEXT NOT NULL DEFAULT '',
  sc TEXT NOT NULL DEFAULT '',
  et TEXT NOT NULL DEFAULT '',
  ap TEXT NOT NULL DEFAULT '',
  sect TEXT NOT NULL DEFAULT '',
  cod_post TEXT NOT NULL DEFAULT '',
  telefon TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  df TEXT NOT NULL DEFAULT '',
  plata_tva INTEGER NOT NULL DEFAULT 1,
  is_tvai INTEGER NOT NULL DEFAULT 0,
  micro INTEGER NOT NULL DEFAULT 0,
  is_ong INTEGER NOT NULL DEFAULT 0,
  tip_desc INTEGER NOT NULL DEFAULT 1,
  casa_m TEXT NOT NULL DEFAULT '',
  b1 TEXT NOT NULL DEFAULT '',
  f1 TEXT NOT NULL DEFAULT '',
  c1 TEXT NOT NULL DEFAULT '',
  b2 TEXT NOT NULL DEFAULT '',
  f2 TEXT NOT NULL DEFAULT '',
  c2 TEXT NOT NULL DEFAULT '',
  t_inch INTEGER NOT NULL DEFAULT 1,
  tip_scad INTEGER NOT NULL DEFAULT 1,
  neintegrat INTEGER NOT NULL DEFAULT 0,
  isdatarap INTEGER NOT NULL DEFAULT 0,
  is_gv_cum INTEGER NOT NULL DEFAULT 0,
  indice TEXT NOT NULL DEFAULT '',
  indice_fur INTEGER NOT NULL DEFAULT 0,
  indice_cli INTEGER NOT NULL DEFAULT 0,
  indice_gest INTEGER NOT NULL DEFAULT 0,
  indice_art INTEGER NOT NULL DEFAULT 0,
  ncas_data INTEGER NOT NULL DEFAULT 0,
  ncas_tran INTEGER NOT NULL DEFAULT 0,
  is_on_g INTEGER NOT NULL DEFAULT 0,
  is_on_s INTEGER NOT NULL DEFAULT 0,
  is_pfur INTEGER NOT NULL DEFAULT 0,
  is_filiale INTEGER NOT NULL DEFAULT 0,
  is_loturi INTEGER NOT NULL DEFAULT 0,
  is_pr_av INTEGER NOT NULL DEFAULT 0,
  is_pr_com INTEGER NOT NULL DEFAULT 0,
  nc_int INTEGER NOT NULL DEFAULT 0,
  nc_ies INTEGER NOT NULL DEFAULT 0,
  codf_s TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS c_conf (
  _recno INTEGER PRIMARY KEY AUTOINCREMENT,
  fur TEXT NOT NULL DEFAULT '401',
  fur_cred TEXT NOT NULL DEFAULT '462',
  furimob TEXT NOT NULL DEFAULT '404',
  cli TEXT NOT NULL DEFAULT '4111',
  cli_deb TEXT NOT NULL DEFAULT '461',
  casa TEXT NOT NULL DEFAULT '5311',
  banca TEXT NOT NULL DEFAULT '5121',
  banca2 TEXT NOT NULL DEFAULT '',
  banca3 TEXT NOT NULL DEFAULT '',
  dec TEXT NOT NULL DEFAULT '542',
  dec2 TEXT NOT NULL DEFAULT '',
  dec3 TEXT NOT NULL DEFAULT '',
  casav TEXT NOT NULL DEFAULT '5314',
  bancav TEXT NOT NULL DEFAULT '5124',
  bancav2 TEXT NOT NULL DEFAULT '',
  bancav3 TEXT NOT NULL DEFAULT '',
  decv TEXT NOT NULL DEFAULT '',
  decv2 TEXT NOT NULL DEFAULT '',
  decv3 TEXT NOT NULL DEFAULT '',
  tvapl TEXT NOT NULL DEFAULT '4423',
  tvare TEXT NOT NULL DEFAULT '4424',
  tvane TEXT NOT NULL DEFAULT '4428',
  tvanem TEXT NOT NULL DEFAULT '4428',
  tvanep TEXT NOT NULL DEFAULT '4428',
  tvanei TEXT NOT NULL DEFAULT '4428',
  tvade TEXT NOT NULL DEFAULT '4426',
  tvaco TEXT NOT NULL DEFAULT '4427',
  marfuri TEXT NOT NULL DEFAULT '371',
  c121 TEXT NOT NULL DEFAULT '121',
  c121_sec TEXT NOT NULL DEFAULT '',
  c6 TEXT NOT NULL DEFAULT '6',
  c7 TEXT NOT NULL DEFAULT '7',
  c403 TEXT NOT NULL DEFAULT '403',
  c413 TEXT NOT NULL DEFAULT '413',
  cheltdc TEXT NOT NULL DEFAULT '665',
  vendc TEXT NOT NULL DEFAULT '765',
  impp TEXT NOT NULL DEFAULT '4411',
  impv TEXT NOT NULL DEFAULT '4418',
  cheltimpp TEXT NOT NULL DEFAULT '691',
  cheltimpv TEXT NOT NULL DEFAULT '698',
  cheltprot TEXT NOT NULL DEFAULT '623',
  cheltspon TEXT NOT NULL DEFAULT '6582',
  cheltned50 TEXT NOT NULL DEFAULT '635'
);
`;

/** Standard Romanian OMFP 1802/2014 core accounts seeded into newly created companies. */
export const DEFAULT_RO_ACCOUNTS: ReadonlyArray<readonly [string, string, "A" | "P" | "B"]> = [
  ["1012", "Capital subscris vărsat", "P"],
  ["1061", "Rezerve legale", "P"],
  ["1171", "Rezultatul reportat reprezentând profitul nerepartizat sau pierderea neacoperită", "B"],
  ["121", "Profit sau pierdere", "B"],
  ["129", "Repartizarea profitului", "A"],
  ["205", "Concesiuni, brevete, licențe, mărci comerciale", "A"],
  ["208", "Alte imobilizări necorporale", "A"],
  ["212", "Construcții", "A"],
  ["2131", "Echipamente tehnologice (mașini, utilaje și instalații de lucru)", "A"],
  ["2133", "Mijloace de transport", "A"],
  ["214", "Mobilier, aparatură birotică, echipamente de protecție", "A"],
  ["2808", "Amortizarea altor imobilizări necorporale", "P"],
  ["2812", "Amortizarea construcțiilor", "P"],
  ["2813", "Amortizarea instalațiilor și mijloacelor de transport", "P"],
  ["2814", "Amortizarea altor imobilizări corporale", "P"],
  ["301", "Materii prime", "A"],
  ["3021", "Materiale auxiliare", "A"],
  ["3028", "Alte materiale consumabile", "A"],
  ["303", "Materiale de natura obiectelor de inventar", "A"],
  ["345", "Produse finite", "A"],
  ["371", "Mărfuri", "A"],
  ["378", "Diferențe de preț la mărfuri", "B"],
  ["401", "Furnizori", "P"],
  ["404", "Furnizori de imobilizări", "P"],
  ["408", "Furnizori - facturi nesosite", "P"],
  ["4091", "Furnizori - debitori pentru cumpărări de bunuri de natura stocurilor", "A"],
  ["4111", "Clienți", "A"],
  ["418", "Clienți - facturi de întocmit", "A"],
  ["419", "Clienți - creditori", "P"],
  ["421", "Personal - salarii datorate", "P"],
  ["425", "Avansuri acordate personalului", "A"],
  ["4315", "Contribuția de asigurări sociale (CAS)", "P"],
  ["4316", "Contribuția de asigurări sociale de sănătate (CASS)", "P"],
  ["436", "Contribuția asiguratorie pentru muncă (CAM)", "P"],
  ["4411", "Impozitul pe profit", "P"],
  ["4418", "Impozitul pe venit", "P"],
  ["4423", "TVA de plată", "P"],
  ["4424", "TVA de recuperat", "A"],
  ["4426", "TVA deductibilă", "A"],
  ["4427", "TVA colectată", "P"],
  ["4428", "TVA neexigibilă", "B"],
  ["444", "Impozitul pe venituri de natura salariilor", "P"],
  ["4551", "Acționari/asociați - conturi curente", "P"],
  ["457", "Dividende de plată", "P"],
  ["461", "Debitori diverși", "A"],
  ["462", "Creditori diverși", "P"],
  ["471", "Cheltuieli înregistrate în avans", "A"],
  ["472", "Venituri înregistrate în avans", "P"],
  ["5121", "Conturi la bănci în lei", "A"],
  ["5124", "Conturi la bănci în valută", "A"],
  ["5311", "Casa în lei", "A"],
  ["5314", "Casa în valută", "A"],
  ["542", "Avansuri de trezorerie", "A"],
  ["581", "Viramente interne", "B"],
  ["601", "Cheltuieli cu materiile prime", "A"],
  ["6021", "Cheltuieli cu materialele auxiliare", "A"],
  ["6028", "Cheltuieli privind alte materiale consumabile", "A"],
  ["603", "Cheltuieli privind materialele de natura obiectelor de inventar", "A"],
  ["605", "Cheltuieli privind energia și apa", "A"],
  ["607", "Cheltuieli privind mărfurile", "A"],
  ["611", "Cheltuieli cu întreținerea și reparațiile", "A"],
  ["612", "Cheltuieli cu redevențele, locațiile de gestiune și chiriile", "A"],
  ["622", "Cheltuieli privind comisioanele și onorariile", "A"],
  ["626", "Cheltuieli poștale și taxe de telecomunicații", "A"],
  ["627", "Cheltuieli cu serviciile bancare și asimilate", "A"],
  ["628", "Alte cheltuieli cu serviciile executate de terți", "A"],
  ["641", "Cheltuieli cu salariile personalului", "A"],
  ["6422", "Cheltuieli cu tichetele acordate salariaților", "A"],
  ["646", "Cheltuieli privind contribuția asiguratorie pentru muncă", "A"],
  ["6588", "Alte cheltuieli de exploatare", "A"],
  ["665", "Cheltuieli din diferențe de curs valutar", "A"],
  ["6811", "Cheltuieli de exploatare privind amortizarea imobilizărilor", "A"],
  ["691", "Cheltuieli cu impozitul pe profit", "A"],
  ["698", "Cheltuieli cu impozitul pe venit și cu alte impozite", "A"],
  ["7015", "Venituri din vânzarea produselor finite", "P"],
  ["704", "Venituri din servicii prestate", "P"],
  ["707", "Venituri din vânzarea mărfurilor", "P"],
  ["708", "Venituri din activități diverse", "P"],
  ["711", "Venituri aferente costurilor stocurilor de produse", "B"],
  ["7588", "Alte venituri din exploatare", "P"],
  ["765", "Venituri din diferențe de curs valutar", "P"],
  ["766", "Venituri din dobânzi", "P"],
];

export const FREETAB_BASE_DDL = `
CREATE TABLE IF NOT EXISTS pcsc (
  _recno INTEGER PRIMARY KEY AUTOINCREMENT,
  cont TEXT NOT NULL DEFAULT '',
  denumire TEXT NOT NULL DEFAULT '',
  tip TEXT NOT NULL DEFAULT 'B'
);
CREATE TABLE IF NOT EXISTS judete (
  _recno INTEGER PRIMARY KEY AUTOINCREMENT,
  cod TEXT NOT NULL DEFAULT '',
  denjud TEXT NOT NULL DEFAULT '',
  oasp TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS valute (
  _recno INTEGER PRIMARY KEY AUTOINCREMENT,
  cod TEXT NOT NULL DEFAULT '',
  denumire TEXT NOT NULL DEFAULT '',
  curs_an TEXT NOT NULL DEFAULT '1.0000'
);
CREATE TABLE IF NOT EXISTS um (
  _recno INTEGER PRIMARY KEY AUTOINCREMENT,
  cod TEXT NOT NULL DEFAULT '',
  cod_ro TEXT NOT NULL DEFAULT '',
  denumire TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS statutory_vat_rates (
  code TEXT PRIMARY KEY,
  rate_percent TEXT NOT NULL,
  label TEXT NOT NULL,
  valid_from TEXT NOT NULL,
  valid_to TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS statutory_payroll_rates (
  valid_from TEXT PRIMARY KEY,
  valid_to TEXT NOT NULL DEFAULT '',
  min_wage INTEGER NOT NULL,
  min_wage_tax_free INTEGER NOT NULL,
  cas_rate TEXT NOT NULL,
  cass_rate TEXT NOT NULL,
  income_tax_rate TEXT NOT NULL,
  cam_rate TEXT NOT NULL
);
`;

const DEFAULT_COUNTIES: ReadonlyArray<readonly [string, string]> = [
  ["AB", "Alba"], ["AR", "Arad"], ["AG", "Argeș"], ["BC", "Bacău"], ["BH", "Bihor"],
  ["BN", "Bistrița-Năsăud"], ["BT", "Botoșani"], ["BV", "Brașov"], ["BR", "Brăila"], ["B", "București"],
  ["BZ", "Buzău"], ["CS", "Caraș-Severin"], ["CL", "Călărași"], ["CJ", "Cluj"], ["CT", "Constanța"],
  ["CV", "Covasna"], ["DB", "Dâmbovița"], ["DJ", "Dolj"], ["GL", "Galați"], ["GR", "Giurgiu"],
  ["GJ", "Gorj"], ["HR", "Harghita"], ["HD", "Hunedoara"], ["IL", "Ialomița"], ["IS", "Iași"],
  ["IF", "Ilfov"], ["MM", "Maramureș"], ["MH", "Mehedinți"], ["MS", "Mureș"], ["NT", "Neamț"],
  ["OT", "Olt"], ["PH", "Prahova"], ["SM", "Satu Mare"], ["SJ", "Sălaj"], ["SB", "Sibiu"],
  ["SV", "Suceava"], ["TR", "Teleorman"], ["TM", "Timiș"], ["TL", "Tulcea"], ["VS", "Vaslui"],
  ["VL", "Vâlcea"], ["VN", "Vrancea"],
];

const DEFAULT_CURRENCIES: ReadonlyArray<readonly [string, string, string]> = [
  ["RON", "Leu românesc", "1.0000"],
  ["EUR", "Euro", "4.9770"],
  ["USD", "Dolar SUA", "4.6500"],
  ["GBP", "Liră sterlină", "5.9500"],
  ["CHF", "Franc elvețian", "5.2500"],
];

const DEFAULT_UNITS: ReadonlyArray<readonly [string, string, string]> = [
  ["H87", "BUC", "Bucată"],
  ["KGM", "KG", "Kilogram"],
  ["LTR", "L", "Litru"],
  ["MTR", "M", "Metru"],
  ["MTK", "MP", "Metru pătrat"],
  ["MTQ", "MC", "Metru cub"],
  ["HUR", "ORE", "Oră"],
  ["SET", "SET", "Set"],
  ["E48", "SERV", "Serviciu"],
];

/** Ensure all baseline company tables exist, and seed OMFP 1802/2014 accounts if `conturi` is empty. */
export function ensureBaseCompanySchema(db: SqliteDriver): void {
  db.exec(COMPANY_BASE_DDL);

  const count = db.query<{ c: number }>(`SELECT COUNT(*) as c FROM conturi`).get()?.c ?? 0;
  if (count === 0) {
    const ins = db.prepare(
      `INSERT INTO conturi (cont, denumire, tip, deb_init, cred_init, deb_prec, cred_prec, cont_inch, cod_valuta, blocat)
       VALUES (?, ?, ?, '0.00', '0.00', '0.00', '0.00', '', 'RON', 0)`
    );
    for (const [cont, denumire, tip] of DEFAULT_RO_ACCOUNTS) {
      ins.run(cont, denumire, tip);
    }
  }
}

const DEFAULT_STATUTORY_VAT_RATES: ReadonlyArray<readonly [string, string, string, string, string]> = [
  // Law No. 141/2025 (effective 2025-08-01): 21% standard, 11% single reduced, 0% exempt
  ["STD_21", "21", "Cota standard 21% (Legea 141/2025)", "2025-08-01", ""],
  ["RED_11", "11", "Cota redusa 11% (Legea 141/2025)", "2025-08-01", ""],
  ["EXEMPT_0", "0", "Scutit / Neimpozabil 0%", "2017-01-01", ""],
  // Historical rates (2017-01-01 through 2025-07-31)
  ["STD_19", "19", "Cota standard 19% (istoric)", "2017-01-01", "2025-07-31"],
  ["RED_9", "9", "Cota redusa 9% (istoric)", "2017-01-01", "2025-07-31"],
  ["RED_5", "5", "Cota redusa 5% (istoric)", "2017-01-01", "2025-07-31"],
];

const DEFAULT_STATUTORY_PAYROLL_RATES: ReadonlyArray<
  readonly [string, string, number, number, string, string, string, string]
> = [
  ["2025-01-01", "", 4050, 300, "0.25", "0.10", "0.10", "0.0225"],
];

/** Ensure `freetab.db` has baseline reference tables and public statutory seeds if empty. */
export function ensureFreetabSchema(db: SqliteDriver): void {
  db.exec(FREETAB_BASE_DDL);

  if ((db.query<{ c: number }>(`SELECT COUNT(*) as c FROM pcsc`).get()?.c ?? 0) === 0) {
    const ins = db.prepare(`INSERT INTO pcsc (cont, denumire, tip) VALUES (?, ?, ?)`);
    for (const [cont, denumire, tip] of DEFAULT_RO_ACCOUNTS) ins.run(cont, denumire, tip);
  }
  if ((db.query<{ c: number }>(`SELECT COUNT(*) as c FROM judete`).get()?.c ?? 0) === 0) {
    const ins = db.prepare(`INSERT INTO judete (cod, denjud, oasp) VALUES (?, ?, '')`);
    for (const [cod, denjud] of DEFAULT_COUNTIES) ins.run(cod, denjud);
  }
  if ((db.query<{ c: number }>(`SELECT COUNT(*) as c FROM valute`).get()?.c ?? 0) === 0) {
    const ins = db.prepare(`INSERT INTO valute (cod, denumire, curs_an) VALUES (?, ?, ?)`);
    for (const [cod, den, curs] of DEFAULT_CURRENCIES) ins.run(cod, den, curs);
  }
  if ((db.query<{ c: number }>(`SELECT COUNT(*) as c FROM um`).get()?.c ?? 0) === 0) {
    const ins = db.prepare(`INSERT INTO um (cod, cod_ro, denumire) VALUES (?, ?, ?)`);
    for (const [cod, codRo, den] of DEFAULT_UNITS) ins.run(cod, codRo, den);
  }
  if ((db.query<{ c: number }>(`SELECT COUNT(*) as c FROM statutory_vat_rates`).get()?.c ?? 0) === 0) {
    const ins = db.prepare(
      `INSERT INTO statutory_vat_rates (code, rate_percent, label, valid_from, valid_to) VALUES (?, ?, ?, ?, ?)`
    );
    for (const row of DEFAULT_STATUTORY_VAT_RATES) ins.run(...row);
  }
  if ((db.query<{ c: number }>(`SELECT COUNT(*) as c FROM statutory_payroll_rates`).get()?.c ?? 0) === 0) {
    const ins = db.prepare(
      `INSERT INTO statutory_payroll_rates (valid_from, valid_to, min_wage, min_wage_tax_free, cas_rate, cass_rate, income_tax_rate, cam_rate)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const row of DEFAULT_STATUTORY_PAYROLL_RATES) ins.run(...row);
  }
}
