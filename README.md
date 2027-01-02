# LibreConta

**LibreConta** este o aplicație modernă, open-source și **local-first** de contabilitate, gestiune, salarizare și raportare fiscală pentru firmele din România, construită cu TypeScript, React, SQLite și Tauri 2.

Datele rămân 100% la tine (în baze de date SQLite locale, câte un fișier per societate), fără abonamente obligatorii în cloud. Poți folosi LibreConta ca **aplicație desktop nativă** (un singur executabil pe Windows, macOS și Linux), ca **aplicație web auto-găzduită** prin Docker, sau direct în browser în modul static.

**Demo Live (fără instalare):** [https://kcsoft.github.io/libreconta/](https://kcsoft.github.io/libreconta/)  
*English documentation: [README.en.md](README.en.md)*

![image](https://github.com/user-attachments/assets/a9e238f5-b447-426e-a5c4-193861546453)

---

## Descărcare și rulare (Desktop)

Ultimele versiuni precompilate sunt disponibile pe **[GitHub Releases](https://github.com/kcsoft/libreconta/releases/latest)**.

Aplicația desktop este un **singur executabil autonom** cu motor SQLite integrat — nu necesită instalarea Bun, Node.js sau a unui server separat.

### Windows (`LibreConta-*-windows-x64.zip`)
1. Descarcă arhiva `.zip` și extrage **`LibreConta.exe`** în folderul dorit.
2. Rulează direct **`LibreConta.exe`** (nu mai există un executabil separat de server).

### macOS (`LibreConta-*-macos-arm64.dmg` pentru Apple Silicon / `macos-x64.dmg` pentru Intel)
1. Deschide fișierul `.dmg` și copiază **`LibreConta.app`** în `/Applications`.
2. Aplicația nu este semnată cu un certificat Apple Developer (este *ad-hoc signed*), deci macOS o poate bloca la prima deschidere. Elimină atributul de carantină rulând în Terminal:
   ```bash
   xattr -dr com.apple.quarantine /Applications/LibreConta.app
   ```
3. Deschide **LibreConta** normal din Applications.

### Linux (`LibreConta-*-linux-amd64.deb`)
```bash
sudo apt install ./LibreConta-*-linux-amd64.deb
```

### Prima autentificare și unde sunt salvate datele
- **Utilizator implicit:** `ADMIN`, cu **parola goală** (o poți schimba imediat din *Administrare → Utilizatori*).
- **Fișierele SQLite** (`config.db`, `freetab.db`, `companies/<cod>/company.db`) și backup-urile sunt păstrate local în directorul de date al sistemului de operare (ex. `~/Library/Application Support/ro.libreconta.desktop/` pe macOS, `%APPDATA%\ro.libreconta.desktop\` pe Windows, `~/.local/share/ro.libreconta.desktop/` pe Linux).

---

## Funcționalități principale

- **Contabilitate generală:** Plan de conturi românesc, intrări/ieșiri (cu TVA la încasare 4428 și taxare inversă), casă și bancă (inclusiv diferențe de curs valutar 665/765, extrase MT940, cecuri/BO), registru jurnal, imobilizări (catalog HG 2139), cheltuieli/venituri în avans (471/472), închidere de lună (TVA + 121) și blocare perioade.
- **Situații și listări:** Balanță de verificare în 10 coloane, Fișă de cont, Cartea Mare, Registrul Inventar, Bilanț anual (F10–F40), situație furnizori/clienți (aging), jurnale TVA, rapoarte A4 gata de tipărire (PDF), CSV și Excel.
- **Gestiune, stocuri și producție:** Metode FIFO și CMP, gestiune cantitativ-valorică și global-valorică (coeficient `K`/378), NIR-uri, bonuri de consum, transferuri între gestiuni, inventariere, rețete (BOM) și producție.
- **Salarizare:** Calcul automat brut-net conform legislației din România (CAS 25%, CASS 10%, Impozit 10%, CAM 2,25%, facilitatea de 300 RON, deduceri personale, concedii medicale/odihnă, tichete de masă), state de plată, export XML D112 și Revisal/REGES.
- **Integrări și declarații ANAF:** RO e-Factura (generare CIUS-RO UBL 2.1, import XML Factură & CreditNote, client SPV), RO e-Transport (UIT), SAF-T (D406), D300, D394, D390, D205, verificare CUI ANAF, verificare VIES UE și preluare cursuri BNR.
- **Migrare SAGA C.3.0:** Citire directă a fișierelor `.dbf`/`.fpt` (codificare Windows-1250 cu diacritice românești) din SAGA.
- **Multi-firmă și drepturi:** Administrare mai multe societăți, utilizatori cu roluri și permisiuni granulare, jurnal de audit și backup rapid SQLite.

---

## Rulare cu Docker (Web / Server local)

Pentru utilizare în rețeaua locală sau găzduire pe un server propriu (multi-utilizator), proiectul include `Dockerfile` (Alpine Linux) și `docker-compose.yml`:
- serviciul **`api`**: serverul `@libreconta/app-server` pe Bun, cu persistență în volumul Docker `libreconta_data` (`/data`);
- serviciul **`web`**: interfața React servită prin Nginx cu reverse-proxy pe `/api/*`.

### Pornire rapidă
```bash
git clone https://github.com/kcsoft/libreconta.git
cd libreconta

# Construiește și pornește containerele în fundal
docker compose up -d --build

# Verifică starea și logurile
docker compose ps
docker compose logs -f api
```

Accesează **[http://localhost:8080](http://localhost:8080)** și conectează-te cu `ADMIN` (parolă goală, dacă nu ai configurat `LIBRECONTA_ADMIN_PASSWORD`).

### Variabile de mediu utile
| Variabilă | Valoare implicită | Rol |
|---|---|---|
| `LIBRECONTA_WEB_PORT` | `8080` | Portul expus pe gazdă pentru interfața web |
| `LIBRECONTA_ADMIN_PASSWORD` | `""` | Parola inițială pentru contul `ADMIN` (la prima inițializare) |
| `LIBRECONTA_ALLOWED_ORIGINS` | `http://localhost:8080,http://127.0.0.1:8080` | Lista de origini CORS permise (când expui aplicația pe un domeniu propriu) |

Exemplu cu domeniu propriu și parolă inițială:
```bash
LIBRECONTA_WEB_PORT=80 \
LIBRECONTA_ADMIN_PASSWORD="parola-puternica" \
LIBRECONTA_ALLOWED_ORIGINS="https://conta.exemplu.ro" \
docker compose up -d --build
```

### Backup și oprire
```bash
# Backup arhivat al volumului SQLite
docker run --rm -v libreconta_libreconta_data:/data -v "$PWD":/backup alpine \
  tar czf /backup/libreconta-backup.tar.gz -C /data .

# Oprire (datele rămân păstrate în volum)
docker compose down

# Oprire și ștergere completă a datelor (ireversibil)
docker compose down -v
```

---

## Configurare mediu de dezvoltare (Dev Setup)

### Cerințe
- **[Bun](https://bun.sh/) `>= 1.4`** (runtime, workspace manager, bundler și test runner)
- **Rust + Cargo** *(doar dacă rulezi sau compilezi aplicația desktop Tauri 2)*
- Pe Linux (pentru build desktop Tauri): `libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf`

### Instalare și pornire
```bash
git clone https://github.com/kcsoft/libreconta.git
cd libreconta
bun install
```

#### 1. Mod Web (Server API + Frontend React cu hot-reload)
Deschide două terminale:
```bash
# Terminal 1 — server local JSON-RPC (http://127.0.0.1:4310)
LIBRECONTA_DATA_DIR=./data LIBRECONTA_PORT=4310 bun run dev:server

# Terminal 2 — interfața React/Vite (http://127.0.0.1:5173)
bun run dev:web
```

#### 2. Mod Desktop (Tauri 2 — fără server separat)
```bash
# Pornire în mod dezvoltare
bun run dev:desktop

# Compilare pachet nativ de producție (.dmg / .deb / .exe)
bun run build:desktop
```

#### 3. Build static pentru browser (100% client-side, pentru GitHub Pages / demo)
```bash
bun run build:static     # generează apps/web/dist-static/
bun run preview:static   # previzualizare pe http://127.0.0.1:4174
```

### Teste și verificare tipuri
```bash
# Rulează toate suitele de teste (unitare, integrare RPC, migrare DBF, calcule fiscale/salarii)
bun test

# Rulează o singură suită
bun test tests/phase3-fiscal.test.ts

# Verificare TypeScript pentru aplicația web
cd apps/web && bun run typecheck
```

### Structura proiectului
- `apps/web/` — Interfața React + Vite și motorul SQLite-WASM (pentru desktop și modul static)
- `apps/desktop/` — Wrapper-ul Tauri 2 (Rust: persistență atomică `.db`, proxy HTTP fără CORS, citire `.dbf`, SMTP)
- `packages/app-server/` — Strat de aplicație (`LibreContaApplication`), RBAC, audit log și server HTTP/JSON-RPC
- `packages/db/` — Port `SqliteDriver` / `WorkspaceLike`, migrări SQLite și autentificare PBKDF2
- `packages/domain-*` — Modulele de domeniu: `master`, `accounting`, `inventory`, `payroll`, `fiscal`
- `packages/reporting/` — Generare rapoarte HTML/A4, CSV și Excel
- `packages/dbf-import/` — Parser binar VFP9 `.dbf`/`.fpt` și utilitar CLI de migrare din SAGA
- `packages/contracts/` & `packages/shared/` — Contracte RPC partajate, aritmetică `Decimal` bazată pe `BigInt` și validatoare CUI/CNP/IBAN

---

## Migrare date din SAGA C.3.0

Poți importa datele fie direct din aplicația desktop (*Administrare → Mentenanță & Migrare*), fie din linia de comandă într-un director `./data`:

```bash
bun run import-saga \
  --source /cale/catre/saga/sc \
  --target ./data \
  --company 0001 \
  --company-dir clona
```

---

## Licență

Distribuit sub [Licența MIT](LICENSE).
