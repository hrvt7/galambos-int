# Galambos Intelligence

Logisztikai adatintelligencia-demó egy fuvarozó cégnek. A rendszer beolvassa a fuvarszervező, a telematika, a számlázó, a költség- és a raktárexportokat, 12 determinisztikus szabállyal megkeresi a pénzügyi eltéréseket (ki nem számlázott fuvar és várakozás, alvállalkozói túlszámlázás, duplikált számla, hiányzó POD stb.), és egy vezetői asszisztens magyarul válaszol az adatokról és a szerződésekről.

**A demó adatai teljes egészében kitaláltak** (Nordvia Logisztika Kft.). Valódi cégadaton a rendszer még nem futott.

A repó két alkalmazást tartalmaz: a főoldalon a Galambos Intelligence konzol (`/gi`), a `/gongyoleg` címen a korábbi GöngyölegKontroll (lásd lent).

## Futtatás

```bash
npm install
cp .env.example .env.local   # DEMO_PASSWORD, ANTHROPIC_API_KEY
npm run dev                  # http://localhost:3000
npm test                     # Vitest
npx tsx scripts/gi/hard-test.ts   # nehéz teszt: trükkös hibák és csapdák
```

A CI (`.github/workflows/ci.yml`) minden pushnál lefuttatja a típusellenőrzést, a teszteket, a nehéz tesztet és a buildet.

## Hogyan működik

| Réteg | Hol | Mit csinál |
| --- | --- | --- |
| Import | `lib/gi/import/` | CSV/XLSX beolvasás (minden táblázatot tartalmazó munkalap), fejlécsor-keresés, szótáras oszlophozzárendelés, ismeretlen oszlopnál AI-javaslat. Feltöltéskor a javaslatot a felhasználó hagyja jóvá, csak utána töltődik be (`/api/gi/propose`, majd `/api/gi/run`). Normalizálás, validálás, duplikátumszűrés |
| Szabálymotor | `lib/gi/rules.ts` | R1–R12, egész centes számítás, minden eltéréshez bizonyíték. Amit nem tud ellenőrizni (hiányzó tarifa vagy árfolyam), azt külön jelenti. A teljes összegű sztornóval semlegesített számla kimarad, a részleges jóváírás nettózódik |
| Asszisztens | `lib/gi/assistant/` | Claude tool use, csak olvasó eszközökkel. Minden számot kód ad; a válasz csak akkor megy ki, ha minden szám és hivatkozás eszközkimenetből származik |
| Dokumentumok | `lib/gi/docs/` | Kitalált szerződések a törzsadatból, kulcsszavas keresés, válasz pontra és oldalszámra hivatkozva |
| Nyomkövetés | `lib/gi/observability/` | Opcionális Langfuse (kulcsok nélkül kikapcsolva) |
| Felület | `app/gi/` | Konzol: élő futási napló, folyamatábra, eltéréslista, asszisztens-panel |

**Az AI szerepe.** A pénzügyi mag szabályalapú, szándékosan: pénzösszeget soha nem a modell számol. A modell két helyen dolgozik: ismeretlen exportformátum oszlopainak felismerésében, és az asszisztensben, ahol a kérdést értelmezi és eszközöket választ.

## Ismert korlátok

- Nincs tartós tárolás: az elemzés egy kérésben, memóriában fut. A `supabase/migrations/` alatti `gi` séma kész, de nincs bekötve.
- Nincs felhasználó- és szervezetkezelés, csak egy közös demójelszó.
- Feltöltött adatnál a törzsadat (partnerek, tarifák) és az árfolyam a szintetikus generátorból jön, ezért valódi exporton az eredmény nem megbízható.
- Az asszisztens és a dokumentumkeresés csak a demó adatkészleten működik.
- PDF, szkennelt dokumentum és közvetlen rendszerkapcsolat (TMS, NAV) nincs.

## GöngyölegKontroll (korábbi modul)

Göngyölegegyenleg-egyeztető demó egy logisztikai szolgáltatónak. A rendszer három forrást köt össze: a raktárirányítási export (WMS), a mosósori összesítő és az ügyfél havi kimutatása. Kimutatja az eltéréseket euróban, és megmondja az okukat.

**A demó adatai teljes egészében kitaláltak.** Az ügyfél, a bizonylatszámok és az egységárak generáltak; a göngyölegértékek becslések.

### Futtatás

```bash
npm install
npm run demo   # generálás → egyeztetés → precision/recall
npm test
```

### Mit csinál (1. mérföldkő: determinisztikus mag)

- `scripts/generate.ts` – 3 hónapnyi, seedelt mozgás egy kitalált autóipari ügyfélre: beérkezés, mosás és mosási selejt, JIT kiszállítás, heti selejtjegyzőkönyv. Az utolsó hónapra az ügyfél saját kimutatását is legenerálja, beinjektált hibákkal, és a ground truth-t külön fájlba menti.
- `lib/reconcile/engine.ts` – az egyeztető motor. Négylépcsős bizonylatpárosítás (pontos egyezés → mennyiségeltérés → típuscsere → duplikáció), vágási idő, selejt, mosási selejt, toleranciával. Ami nem magyarázható, az `unexplained` lesz: ez kerül majd az AI-agenthez.
- `lib/eval.ts` – precision/recall a beinjektált hibákhoz képest.

| Osztály | Jelentés |
| --- | --- |
| `cutoff_timing` | Az időszak utolsó 2 napjában kelt bizonylat hiányzik az ügyfélnél |
| `missing_delivery_note` | Bizonylat vagy bizonylatsor hiányzik az ügyfélnél |
| `duplicate_line` | Az ügyfél kétszer könyvelte ugyanazt a sort |
| `type_code_mismatch` | Azonos családon belül más típusra könyvelve |
| `qty_mismatch` | Ugyanaz a sor, más darabszám |
| `scrap_unbooked` | A selejtjegyzőkönyvet az ügyfél nem vezette le |
| `wash_reject_pending` | Mosáskor kiselejtezve, jegyzőkönyv még nem ment ki |
| `unknown_document` | Az ügyfélnél van, nálunk nincs |
| `unexplained` | Egyik szabály sem magyarázza → agent |

### 2. mérföldkő: adatbázis és AI-kinyerés

- `supabase/migrations/` – séma, `ledger_at()` és `pending_wash_rejects()` SQL-függvény, `v_ledger_daily`, `v_run_metrics`, RLS. Egy teszt beágyazott Postgresben (PGlite) igazolja, hogy az SQL-főkönyv darabra egyezik a TypeScript-főkönyvvel.
- `supabase/seed.sql` – a generált adat, idempotensen (`npm run seed:sql` újragenerálja).
- `scripts/render/xlsx.ts` – az ügyfél saját formátumú XLSX-kimutatása.
- `lib/ai/extract.ts` – Claude tool use, Zod-séma, egy javítókör, utána determinisztikus ellenőrzés (aritmetika, bizonylatsorok összege vs összesítő).
- `lib/ai/alias.ts` – típuskód-javaslat; csak `proposed` státuszt adhat, és csak létező típusra.

### Bekötés

1. Supabase-projekt (EU-régió) → SQL Editorban a két migráció, majd a `supabase/seed.sql`.
2. `cp .env.example .env.local`, ide az `ANTHROPIC_API_KEY`.
3. `npm run extract:live` – valódi Claude-hívással: XLSX → kinyerés → egyeztetés → precision/recall.
