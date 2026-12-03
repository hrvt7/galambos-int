# Adatszótár – Galambos Intelligence szintetikus demóadat

**Ez kitalált adat.** Egy nem létező cég („Nordvia Logisztika Kft.”) 2026-06-01 – 2026-11-30 közötti működése, determinisztikus generátorral (`lib/gi/generator.ts`). A „mai nap” a demóban 2026-12-01. Valós Galambos-adatot nem tartalmaz.

## Táblák

| Tábla | Sorok | Leírás |
| --- | ---: | --- |
| `organizations` | 1 | Szervezet (bérlő). Minden üzleti sor org_id-val elkülönítve. |
| `data_sources` | 1 | Adatforrás-nyilvántartás (melyik rendszerből, melyik adapterrel). |
| `fx_rates` | 195 | Napi HUF/EUR árfolyam (szintetikus véletlen bolyongás 385–410 között). |
| `customers` | 100 | Ügyfelek (100). Kitalált nevek; a forgalom Pareto-eloszlású. |
| `subcontractors` | 40 | Alvállalkozó fuvarozók (40). |
| `suppliers` | 3 | Beszállítók (üzemanyagkártya, útdíj, szerviz). |
| `locations` | 105 | 5 saját raktár + ügyfelenként egy telephely; valós városok koordinátái a távolsághoz. |
| `vehicles` | 50 | Saját flotta (50 jármű). |
| `tariffs` | 140 | Szerződéses feltételek partnerenként: ingyenes várakozás, óradíj, pótdíjak, toleranciák, határidők. A szabálymotor innen olvas, nem a kódból. |
| `transport_orders` | 1000 | Szállítási megbízások (1 000). Vagy saját járművel, vagy alvállalkozóval. |
| `shipment_events` | 8000 | Megbízásonként 8 időbélyeg (érkezés, rakodás, indulás, lerakás). Ebből számolható a várakozás. |
| `cost_items` | 1876 | Saját flotta költségei megbízásonként (üzemanyag, útdíj, sofőr) és szerviz. Szeptemberben szándékos üzemanyagár-ugrás. |
| `invoices` | 1500 | Számlafejek (1 500): kimenő vevői, bejövő alvállalkozói és beszállítói. |
| `invoice_lines` | 1852 | Számlasorok, megbízáshoz kötve. |
| `documents` | 1980 | CMR (1 000) és POD (980) megbízásonként. |
| `warehouse_movements` | 3000 | Raktári mozgások (3 000), benne visszatérő göngyöleg ki- és visszaszállítása. |

## organizations

Szervezet (bérlő). Minden üzleti sor org_id-val elkülönítve.

| Mező | Jelentés | Példa |
| --- | --- | --- |
| `id` | azonosító | demo |
| `name` | név | Nordvia Logisztika Kft. (szintetikus dem |
| `base_currency` | vezetői riportok pénzneme | EUR |

## data_sources

Adatforrás-nyilvántartás (melyik rendszerből, melyik adapterrel).

| Mező | Jelentés | Példa |
| --- | --- | --- |
| `id` | azonosító | src-generator |
| `org_id` | szervezet | demo |
| `system` | forrásrendszer | generator |
| `adapter` | adapter neve | seed |
| `description` | leírás | Szintetikus demóadat, seed: galambos-int |

## fx_rates

Napi HUF/EUR árfolyam (szintetikus véletlen bolyongás 385–410 között).

| Mező | Jelentés | Példa |
| --- | --- | --- |
| `day` | nap | 2026-05-25 |
| `huf_per_eur` | 1 EUR forintban | 398.5127 |

## customers

Ügyfelek (100). Kitalált nevek; a forgalom Pareto-eloszlású.

| Mező | Jelentés | Példa |
| --- | --- | --- |
| `id` | C001–C100 | C001 |
| `org_id` | szervezet | demo |
| `name` | kitalált cégnév | Noroxa Műanyag Kft. |
| `country` | ország | HU |
| `currency` | számlázási pénznem (HU → HUF, más → EUR) | HUF |
| `industry` | iparág | műanyagipar |
| `vat_no` | kitalált adószám | 12502952-2-21 |

## subcontractors

Alvállalkozó fuvarozók (40).

| Mező | Jelentés | Példa |
| --- | --- | --- |
| `id` | S01–S40 | S01 |
| `org_id` | szervezet | demo |
| `name` | kitalált név | Ruvora Spedition s.r.o. |
| `country` | ország | PL |
| `currency` | számlázási pénznem | EUR |
| `vat_no` | kitalált adószám | PL42494118 |

## suppliers

Beszállítók (üzemanyagkártya, útdíj, szerviz).

| Mező | Jelentés | Példa |
| --- | --- | --- |
| `id` | azonosító | SUP-FUEL |
| `org_id` | szervezet | demo |
| `name` | név | Üzemanyagkártya-kibocsátó (szintetikus) |
| `category` | kategória | fuel |

## locations

5 saját raktár + ügyfelenként egy telephely; valós városok koordinátái a távolsághoz.

| Mező | Jelentés | Példa |
| --- | --- | --- |
| `id` | WH-… vagy LOC-C… | WH-GYR |
| `org_id` | szervezet | demo |
| `name` | név | Raktár Győr |
| `kind` | warehouse | customer_site | warehouse |
| `city` | város | Győr |
| `country` | ország | HU |
| `lat` | szélesség | 47.68 |
| `lon` | hosszúság | 17.63 |
| `customer_id` | ügyfél (telephelynél) | C001 |

## vehicles

Saját flotta (50 jármű).

| Mező | Jelentés | Példa |
| --- | --- | --- |
| `id` | V01–V50 | V01 |
| `org_id` | szervezet | demo |
| `plate` | kitalált rendszám | AA DE-101 |
| `type` | típus | nyerges vontató |
| `fuel_l_per_100km` | fogyasztás | 31.6 |
| `home_location_id` | bázis-raktár | WH-GYR |

## tariffs

Szerződéses feltételek partnerenként: ingyenes várakozás, óradíj, pótdíjak, toleranciák, határidők. A szabálymotor innen olvas, nem a kódból.

| Mező | Jelentés | Példa |
| --- | --- | --- |
| `id` | azonosító | TAR-C001 |
| `org_id` | szervezet | demo |
| `party_type` | customer | subcontractor | customer |
| `party_id` | partner | C001 |
| `currency` | pénznem | HUF |
| `free_wait_min` | ingyenes várakozás (perc) | 120 |
| `wait_rate_per_hour` | várakozási óradíj | 18000.00 |
| `billing_increment_min` | számlázási egység (perc, megkezdett) | 30 |
| `fuel_surcharge_pct` | vevői üzemanyag-pótdíj % | 0.00 |
| `allowed_surcharges` | alvállalkozónál engedett pótdíjtípusok | {} |
| `surcharge_cap_pct` | pótdíjplafon % | 0.00 |
| `amount_tolerance_pct` | összegtolerancia % | 1.00 |
| `amount_tolerance_abs` | összegtolerancia abszolút | 2000.00 |
| `pod_due_days` | POD-határidő (nap) | 7 |
| `invoice_due_days` | számlázási határidő (nap) | 10 |

## transport_orders

Szállítási megbízások (1 000). Vagy saját járművel, vagy alvállalkozóval.

| Mező | Jelentés | Példa |
| --- | --- | --- |
| `id` | ORD-2026-00001… | ORD-2026-00001 |
| `org_id` | szervezet | demo |
| `customer_id` | ügyfél | C015 |
| `subcontractor_id` | alvállalkozó (ha kiadott) | S29 |
| `vehicle_id` | saját jármű (ha nem kiadott) | V42 |
| `origin_id` | felrakó hely | WH-GYR |
| `destination_id` | lerakó hely | LOC-C006 |
| `planned_pickup` | tervezett felrakás | 2026-06-01 |
| `distance_km` | távolság | 134 |
| `customer_price` | megállapodott vevői fuvardíj | 113027.00 |
| `customer_currency` | pénznem | HUF |
| `subcontractor_cost` | megállapodott alvállalkozói díj | 858.26 |
| `subcontractor_currency` | pénznem | EUR |
| `status` | állapot | delivered |

## shipment_events

Megbízásonként 8 időbélyeg (érkezés, rakodás, indulás, lerakás). Ebből számolható a várakozás.

| Mező | Jelentés | Példa |
| --- | --- | --- |
| `id` | azonosító | EV-000001 |
| `org_id` | szervezet | demo |
| `order_id` | megbízás | ORD-2026-00001 |
| `location_id` | helyszín | WH-GYR |
| `kind` | eseménytípus | arrival_pickup |
| `ts` | időbélyeg (UTC) | 2026-06-01T10:58:00.000Z |

## cost_items

Saját flotta költségei megbízásonként (üzemanyag, útdíj, sofőr) és szerviz. Szeptemberben szándékos üzemanyagár-ugrás.

| Mező | Jelentés | Példa |
| --- | --- | --- |
| `id` | azonosító | CI-000001 |
| `org_id` | szervezet | demo |
| `order_id` | megbízás | ORD-2026-00001 |
| `vehicle_id` | jármű | V42 |
| `day` | nap | 2026-06-01 |
| `category` | fuel | toll | driver | maintenance | fuel |
| `amount` | összeg | 65.25 |
| `currency` | pénznem | EUR |
| `liters` | liter (üzemanyagnál) | 44.1 |

## invoices

Számlafejek (1 500): kimenő vevői, bejövő alvállalkozói és beszállítói.

| Mező | Jelentés | Példa |
| --- | --- | --- |
| `id` | belső azonosító | INV-00001 |
| `org_id` | szervezet | demo |
| `source` | forrás (csv, pdf …) | csv |
| `extraction_confidence` | kinyerési bizonyosság (CSV = 1) | 1.000 |
| `direction` | outbound | inbound | outbound |
| `counterparty_type` | customer | subcontractor | supplier | customer |
| `counterparty_id` | partner | C015 |
| `invoice_no` | számlaszám (duplikáció itt látszik) | NV-2026-00001 |
| `issue_date` | kiállítás | 2026-06-04 |
| `service_date` | teljesítés | 2026-06-01 |
| `currency` | pénznem | HUF |
| `net_total` | nettó végösszeg | 113027.00 |

## invoice_lines

Számlasorok, megbízáshoz kötve.

| Mező | Jelentés | Példa |
| --- | --- | --- |
| `id` | azonosító | IL-000001 |
| `invoice_id` | számla | INV-00001 |
| `line_no` | sorszám | 1 |
| `order_id` | megbízás | ORD-2026-00001 |
| `kind` | freight | waiting | fuel_surcharge | other_surcharge | fuel | toll | maintenance | freight |
| `description` | szöveg | Fuvardíj ORD-2026-00001 |
| `quantity` | mennyiség | 1 |
| `unit_price` | egységár | 113027.00 |
| `amount` | összeg | 113027.00 |

## documents

CMR (1 000) és POD (980) megbízásonként.

| Mező | Jelentés | Példa |
| --- | --- | --- |
| `id` | azonosító | DOC-00001 |
| `org_id` | szervezet | demo |
| `order_id` | megbízás | ORD-2026-00001 |
| `kind` | CMR | POD | CMR |
| `doc_no` | dokumentumszám | CMR-00001 |
| `delivery_date` | lerakás napja | 2026-06-01 |
| `received_at` | beérkezés az irodába | 2026-06-03 |
| `signed` | aláírt | true |
| `remarks` | megjegyzés (pl. várakozás) | Várakozás 191 perc |
| `confidence` | kinyerési bizonyosság | 1.000 |

## warehouse_movements

Raktári mozgások (3 000), benne visszatérő göngyöleg ki- és visszaszállítása.

| Mező | Jelentés | Példa |
| --- | --- | --- |
| `id` | azonosító | WM-00001 |
| `org_id` | szervezet | demo |
| `location_id` | raktár | WH-TAT |
| `customer_id` | ügyfél | C016 |
| `ts` | időbélyeg | 2026-10-13T07:00:00Z |
| `kind` | inbound | outbound | relocation | packaging_out | packaging_return | packaging_out |
| `item` | cikk | KLT 4315 |
| `qty` | mennyiség | 30 |
| `pallets` | raklap | 0 |
| `ref_movement_id` | visszaszállításnál a kiadás | WM-00001 |
| `expected_return` | várt visszaérkezés | 2026-10-27 |

## Beinjektált anomáliák (ground truth)

A `ground_truth` táblában, csak a mérőpanel használja. A szabálymotor nem látja.

| Típus | Darab |
| --- | ---: |
| `repeated_delay` | 1 |
| `cost_increase` | 1 |
| `subcontractor_overbilled` | 23 |
| `negative_margin` | 12 |
| `unauthorized_surcharge` | 10 |
| `unbilled_waiting_time` | 30 |
| `missing_pod` | 20 |
| `duplicate_invoice` | 15 |
| `customer_underbilled` | 10 |
| `date_mismatch` | 10 |
| `order_not_invoiced` | 8 |
| `missing_packaging_return` | 8 |

## Szándékos zaj (erre NEM szabad riasztani)

| Típus | Darab |
| --- | ---: |
| `waiting_billed_correctly` | 15 |
| `rounding_within_tolerance` | 20 |
| `allowed_surcharge` | 10 |
| `late_pod_within_due` | 10 |
