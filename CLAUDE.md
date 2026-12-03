# GöngyölegKontroll – szabályok a Claude Code-nak

## Nem alku tárgya
- Pénzösszeget és darabszám-egyenleget **soha nem az LLM számol**. Minden szám a `lib/reconcile/` modulból vagy SQL-nézetből jön; pénz csak a `lib/reconcile/value.ts`-ben, `decimal.js`-szel.
- Minden új egyeztetési szabályhoz előbb teszt (`lib/reconcile/__tests__`), utána kód.
- Minden AI-kimenetet Zod-séma validál. Ha egy AI-válasz nem létező bizonylatra vagy mozgásra hivatkozik, el kell dobni.
- Az AI csak olvasó eszközöket kap. Adatot nem ír, levelet nem küld; ember hagy jóvá.
- A demó adatai kitaláltak. Ne írj kódba, kommentbe vagy UI-szövegbe valós ügyfélnevet vagy Galambos-adatot.

## Parancsok
- `npm run demo` – generálás → egyeztetés → mérés, kimenet a `data/` mappába
- `npm test` – Vitest
- `npm run typecheck`

## Munkamód
- Egy feladat egy branch, egy logikai lépés egy commit, magyar vagy angol commit-üzenet, de egységesen.
- A generátor determinisztikus (`seed`). Ha egy teszt egy seeden elbukik, azt a seedet tedd be a tesztlistába.
