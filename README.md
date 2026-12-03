# GöngyölegKontroll

Göngyölegegyenleg-egyeztető demó egy logisztikai szolgáltatónak. A rendszer három forrást köt össze: a raktárirányítási export (WMS), a mosósori összesítő és az ügyfél havi kimutatása. Kimutatja az eltéréseket euróban, és megmondja az okukat.

**A demó adatai teljes egészében kitaláltak.** Az ügyfél, a bizonylatszámok és az egységárak generáltak; a göngyölegértékek becslések.

## Futtatás

```bash
npm install
npm run demo   # generálás → egyeztetés → precision/recall
npm test       # 32 teszt
```

## Mit csinál most (1. mérföldkő: determinisztikus mag)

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

## 2. mérföldkő: adatbázis és AI-kinyerés

- `supabase/migrations/` – séma, `ledger_at()` és `pending_wash_rejects()` SQL-függvény, `v_ledger_daily`, `v_run_metrics`, RLS. Egy teszt beágyazott Postgresben (PGlite) igazolja, hogy az SQL-főkönyv darabra egyezik a TypeScript-főkönyvvel.
- `supabase/seed.sql` – a generált adat, idempotensen (`npm run seed:sql` újragenerálja).
- `scripts/render/xlsx.ts` – az ügyfél saját formátumú XLSX-kimutatása.
- `lib/ai/extract.ts` – Claude tool use, Zod-séma, egy javítókör, utána determinisztikus ellenőrzés (aritmetika, bizonylatsorok összege vs összesítő).
- `lib/ai/alias.ts` – típuskód-javaslat; csak `proposed` státuszt adhat, és csak létező típusra.

### Bekötés

1. Supabase-projekt (EU-régió) → SQL Editorban a két migráció, majd a `supabase/seed.sql`.
2. `cp .env.example .env.local`, ide az `ANTHROPIC_API_KEY`.
3. `npm run extract:live` – valódi Claude-hívással: XLSX → kinyerés → egyeztetés → precision/recall.

## Következik

1. Nyomozó agent csak olvasó eszközökkel, lépésnaplóval
2. Next.js felület: áttekintés, feltöltés, eredmény, mérés
3. PDF és szkennelt formátum, vitalevél, MCP, NAV
