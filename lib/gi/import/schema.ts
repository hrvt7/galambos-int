// What each importable entity looks like, and the header names real HU/AT/DE exports use for each field.
export type FieldType = 'id' | 'text' | 'date' | 'timestamp' | 'money' | 'number' | 'integer' | 'currency' | 'bool' | 'enum';

export interface FieldDef {
  name: string;
  type: FieldType;
  required?: boolean;
  synonyms: string[]; // normalized at match time (accents, case, punctuation ignored)
  enumMap?: Record<string, string>;
}
export interface EntityDef {
  entity: string;
  label: string;
  fields: FieldDef[];
  /** Natural key for de-duplication inside a file and against existing data. */
  key: (r: Record<string, unknown>) => string;
}

const EVENT_KINDS: Record<string, string> = {
  arrival_pickup: 'arrival_pickup', 'erkezes felrakora': 'arrival_pickup', 'erkezes felrako': 'arrival_pickup', 'ankunft ladestelle': 'arrival_pickup',
  loading_start: 'loading_start', 'rakodas kezdete': 'loading_start', 'felrakas kezdete': 'loading_start', 'beladung beginn': 'loading_start',
  loading_end: 'loading_end', 'rakodas vege': 'loading_end', 'felrakas vege': 'loading_end', 'beladung ende': 'loading_end',
  departure_pickup: 'departure_pickup', 'indulas felrakorol': 'departure_pickup', 'abfahrt ladestelle': 'departure_pickup',
  arrival_delivery: 'arrival_delivery', 'erkezes lerakora': 'arrival_delivery', 'erkezes lerako': 'arrival_delivery', 'ankunft entladestelle': 'arrival_delivery',
  unloading_start: 'unloading_start', 'lerakas kezdete': 'unloading_start', 'entladung beginn': 'unloading_start',
  unloading_end: 'unloading_end', 'lerakas vege': 'unloading_end', 'entladung ende': 'unloading_end',
  delivered: 'delivered', kiszallitva: 'delivered', atadva: 'delivered', zugestellt: 'delivered',
  'arrived at pickup': 'arrival_pickup', 'loading started': 'loading_start', 'loading finished': 'loading_end', 'departed pickup': 'departure_pickup',
  'arrived at delivery': 'arrival_delivery', 'unloading started': 'unloading_start', 'unloading finished': 'unloading_end', 'pod signed': 'delivered',
};
const LINE_KINDS: Record<string, string> = {
  freight: 'freight', fuvardij: 'freight', fuvar: 'freight', fracht: 'freight', frachtkosten: 'freight',
  waiting: 'waiting', varakozas: 'waiting', allasido: 'waiting', wartezeit: 'waiting', standgeld: 'waiting',
  fuel_surcharge: 'fuel_surcharge', 'uzemanyag potdij': 'fuel_surcharge', dieselzuschlag: 'fuel_surcharge', 'fuel surcharge': 'fuel_surcharge',
  other_surcharge: 'other_surcharge', 'egyeb potdij': 'other_surcharge', potdij: 'other_surcharge', zuschlag: 'other_surcharge',
  fuel: 'fuel', uzemanyag: 'fuel', toll: 'toll', utdij: 'toll', maut: 'toll', maintenance: 'maintenance', szerviz: 'maintenance', javitas: 'maintenance',
};
const DOC_TYPES: Record<string, string> = {
  invoice: 'invoice', szamla: 'invoice', normal: 'invoice', rechnung: 'invoice', eredeti: 'invoice',
  credit_note: 'credit_note', 'credit note': 'credit_note', sztorno: 'credit_note', storno: 'credit_note', jovairo: 'credit_note',
  jovairas: 'credit_note', 'jovairo szamla': 'credit_note', helyesbito: 'credit_note', 'helyesbito szamla': 'credit_note',
  gutschrift: 'credit_note', stornorechnung: 'credit_note',
};
const DIRECTIONS: Record<string, string> = {
  outbound: 'outbound', kimeno: 'outbound', vevoi: 'outbound', ausgang: 'outbound', ausgangsrechnung: 'outbound',
  inbound: 'inbound', bejovo: 'inbound', szallitoi: 'inbound', eingang: 'inbound', eingangsrechnung: 'inbound',
};
const PARTY: Record<string, string> = {
  customer: 'customer', vevo: 'customer', ugyfel: 'customer', kunde: 'customer',
  subcontractor: 'subcontractor', alvallalkozo: 'subcontractor', fuvarozo: 'subcontractor', frachtfuhrer: 'subcontractor', subunternehmer: 'subcontractor',
  supplier: 'supplier', szallito: 'supplier', beszallito: 'supplier', lieferant: 'supplier',
};
const DOC_KINDS: Record<string, string> = { cmr: 'CMR', pod: 'POD', 'atveteli igazolas': 'POD', lieferschein: 'POD', ablieferbeleg: 'POD', fuvarlevel: 'CMR', frachtbrief: 'CMR' };

const COST_CATS: Record<string, string> = { fuel: 'fuel', uzemanyag: 'fuel', tankolas: 'fuel', diesel: 'fuel', kraftstoff: 'fuel', toll: 'toll', utdij: 'toll', maut: 'toll', driver: 'driver', sofor: 'driver', soforkoltseg: 'driver', berkoltseg: 'driver', fahrer: 'driver', maintenance: 'maintenance', szerviz: 'maintenance', javitas: 'maintenance', werkstatt: 'maintenance' };
const WM_KINDS: Record<string, string> = {
  inbound: 'inbound', bevet: 'inbound', beerkezes: 'inbound', wareneingang: 'inbound', outbound: 'outbound', kiadas: 'outbound', kiszallitas: 'outbound', warenausgang: 'outbound',
  relocation: 'relocation', atrakas: 'relocation', umlagerung: 'relocation', packaging_out: 'packaging_out', 'gongyoleg ki': 'packaging_out', 'gongyoleg kiadas': 'packaging_out', 'leergut aus': 'packaging_out',
  packaging_return: 'packaging_return', 'gongyoleg vissza': 'packaging_return', 'gongyoleg visszavet': 'packaging_return', 'leergut ein': 'packaging_return',
};

export const ENTITIES: Record<string, EntityDef> = {
  transport_orders: {
    entity: 'transport_orders', label: 'Megbízások',
    key: (r) => String(r.id),
    fields: [
      { name: 'id', type: 'id', required: true, synonyms: ['megbizas szam', 'megbizasszam', 'megbizas azonosito', 'megb sz', 'megb szam', 'rendelesszam', 'fuvarszam', 'order no', 'order id', 'auftragsnummer', 'auftrag nr', 'id'] },
      { name: 'customer_id', type: 'id', required: true, synonyms: ['ugyfel kod', 'ugyfelkod', 'vevo kod', 'vevo', 'megrendelo', 'customer', 'customer id', 'kunde', 'kundennummer'] },
      { name: 'subcontractor_id', type: 'id', synonyms: ['alvallalkozo', 'alvallalkozo kod', 'alvall', 'fuvarozo', 'carrier', 'frachtfuhrer', 'subunternehmer'] },
      { name: 'vehicle_id', type: 'id', synonyms: ['jarmu', 'jarmu kod', 'sajat jarmu', 'vehicle', 'fahrzeug'] },
      { name: 'origin_id', type: 'id', required: true, synonyms: ['felrako', 'felrakohely', 'felrakas helye', 'origin', 'ladestelle', 'beladeort'] },
      { name: 'destination_id', type: 'id', required: true, synonyms: ['lerako', 'lerakohely', 'lerakas helye', 'destination', 'entladestelle', 'entladeort'] },
      { name: 'planned_pickup', type: 'date', required: true, synonyms: ['felrakas datuma', 'felrakas napja', 'tervezett felrakas', 'pickup date', 'ladedatum', 'datum'] },
      { name: 'distance_km', type: 'integer', synonyms: ['km', 'tav km', 'tavolsag', 'distance', 'entfernung'] },
      { name: 'customer_price', type: 'money', required: true, synonyms: ['vevoi ar', 'fuvardij', 'eladasi ar', 'ar', 'customer price', 'verkaufspreis', 'preis'] },
      { name: 'customer_currency', type: 'currency', required: true, synonyms: ['vevoi deviza', 'deviza', 'penznem', 'currency', 'wahrung'] },
      { name: 'subcontractor_cost', type: 'money', synonyms: ['alvallalkozoi dij', 'alv dij', 'alvall dij', 'beszerzesi ar', 'koltseg', 'carrier cost', 'einkaufspreis'] },
      { name: 'subcontractor_currency', type: 'currency', synonyms: ['alvallalkozoi deviza', 'alv deviza', 'alvall penznem', 'alvall deviza', 'beszerzesi deviza', 'carrier currency', 'ek wahrung'] },
      { name: 'status', type: 'enum', synonyms: ['statusz', 'allapot', 'status'], enumMap: { delivered: 'delivered', teljesitve: 'delivered', kiszallitva: 'delivered', lezart: 'delivered', erledigt: 'delivered', planned: 'planned', tervezett: 'planned', in_transit: 'in_transit', uton: 'in_transit' } },
    ],
  },
  shipment_events: {
    entity: 'shipment_events', label: 'GPS / telematika események',
    key: (r) => `${r.order_id}|${r.kind}|${r.ts}`,
    fields: [
      { name: 'id', type: 'id', synonyms: ['esemeny id', 'event id', 'id'] },
      { name: 'order_id', type: 'id', required: true, synonyms: ['megbizas', 'megbizas szam', 'fuvarszam', 'order', 'auftrag', 'auftragsnummer'] },
      { name: 'location_id', type: 'id', required: true, synonyms: ['helyszin', 'hely', 'telephely', 'location', 'stop', 'stop id', 'site', 'ort'] },
      { name: 'kind', type: 'enum', required: true, synonyms: ['esemeny', 'esemeny tipus', 'tipus', 'event', 'event type', 'status', 'ereignis'], enumMap: EVENT_KINDS },
      { name: 'ts', type: 'timestamp', required: true, synonyms: ['idopont', 'ido', 'datum ido', 'timestamp', 'zeitpunkt', 'zeit'] },
    ],
  },
  invoice_lines: {
    entity: 'invoice_lines', label: 'Számlák (tételesen)',
    key: (r) => `${r.invoice_id}|${r.line_no}`,
    fields: [
      { name: 'invoice_id', type: 'id', synonyms: ['bizonylat id', 'belso azonosito', 'belso id', 'invoice id', 'beleg id'] },
      { name: 'direction', type: 'enum', required: true, synonyms: ['irany', 'szamla tipus', 'direction', 'richtung', 'rechnungsart'], enumMap: DIRECTIONS },
      { name: 'counterparty_type', type: 'enum', required: true, synonyms: ['partner tipus', 'partnertipus', 'counterparty type', 'partnerart'], enumMap: PARTY },
      { name: 'counterparty_id', type: 'id', required: true, synonyms: ['partner', 'partner kod', 'partnerkod', 'counterparty', 'partnernummer'] },
      { name: 'invoice_no', type: 'id', required: true, synonyms: ['szamlaszam', 'szamla szam', 'invoice no', 'rechnungsnummer', 'rechnung nr'] },
      { name: 'issue_date', type: 'date', required: true, synonyms: ['kelt', 'kiallitas datuma', 'szamla kelte', 'issue date', 'rechnungsdatum'] },
      { name: 'service_date', type: 'date', required: true, synonyms: ['teljesites', 'teljesites datuma', 'service date', 'leistungsdatum'] },
      { name: 'currency', type: 'currency', required: true, synonyms: ['deviza', 'penznem', 'currency', 'wahrung'] },
      { name: 'line_no', type: 'integer', required: true, synonyms: ['sor', 'sorszam', 'tetel sorszam', 'line', 'pos', 'position'] },
      { name: 'order_id', type: 'id', synonyms: ['megbizas', 'megbizas szam', 'fuvarszam', 'fuvar', 'order', 'auftrag'] },
      { name: 'kind', type: 'enum', required: true, synonyms: ['tetel tipus', 'tetel', 'tetel fajta', 'tipus', 'kind', 'art'], enumMap: LINE_KINDS },
      { name: 'description', type: 'text', synonyms: ['megnevezes', 'leiras', 'description', 'bezeichnung', 'text'] },
      { name: 'quantity', type: 'number', synonyms: ['mennyiseg', 'menny', 'quantity', 'menge'] },
      { name: 'unit_price', type: 'money', synonyms: ['egysegar', 'unit price', 'einzelpreis'] },
      { name: 'amount', type: 'money', required: true, synonyms: ['netto', 'netto osszeg', 'osszeg', 'amount', 'betrag', 'netto betrag'] },
      { name: 'document_type', type: 'enum', synonyms: ['bizonylattipus', 'bizonylat tipus', 'bizonylat fajta', 'document type', 'belegart'], enumMap: DOC_TYPES },
      { name: 'corrects_invoice_no', type: 'id', synonyms: ['helyesbitett szamla', 'eredeti szamla', 'eredeti szamlaszam', 'hivatkozott szamla', 'sztornozott szamla', 'corrects invoice', 'original invoice', 'bezugsrechnung', 'storniert'] },
    ],
  },
  documents: {
    entity: 'documents', label: 'CMR / POD dokumentumok',
    key: (r) => `${r.order_id}|${r.kind}|${r.doc_no}`,
    fields: [
      { name: 'id', type: 'id', synonyms: ['dokumentum id', 'dok azonosito', 'doc id', 'id'] },
      { name: 'order_id', type: 'id', required: true, synonyms: ['megbizas', 'megbizas szam', 'fuvarszam', 'fuvar', 'order', 'order ref', 'auftrag'] },
      { name: 'kind', type: 'enum', required: true, synonyms: ['dokumentum tipus', 'tipus', 'fajta', 'kind', 'dokumentart'], enumMap: DOC_KINDS },
      { name: 'doc_no', type: 'id', required: true, synonyms: ['dokumentum szam', 'bizonylatszam', 'doc no', 'belegnummer', 'cmr szam'] },
      { name: 'delivery_date', type: 'date', synonyms: ['lerakas datuma', 'atadas datuma', 'teljesites', 'delivery date', 'lieferdatum'] },
      { name: 'received_at', type: 'date', required: true, synonyms: ['beerkezett', 'beerkezes', 'iktatva', 'received', 'eingang'] },
      { name: 'signed', type: 'bool', synonyms: ['alairt', 'alairva', 'signed', 'unterschrieben'] },
      { name: 'remarks', type: 'text', synonyms: ['megjegyzes', 'remarks', 'bemerkung'] },
    ],
  },
  cost_items: {
    entity: 'cost_items', label: 'Költségek (üzemanyag, útdíj, sofőr, szerviz)',
    key: (r) => String(r.id ?? `${r.vehicle_id}|${r.day}|${r.category}|${r.amount}|${r.order_id}`),
    fields: [
      { name: 'id', type: 'id', synonyms: ['tetel id', 'koltseg id', 'id'] },
      { name: 'order_id', type: 'id', synonyms: ['fuvarszam', 'megbizas', 'fuvar', 'order', 'auftrag'] },
      { name: 'vehicle_id', type: 'id', synonyms: ['jarmu', 'rendszam', 'vehicle', 'fahrzeug'] },
      { name: 'day', type: 'date', required: true, synonyms: ['datum', 'nap', 'tankolas datuma', 'date', 'datum der buchung'] },
      { name: 'category', type: 'enum', required: true, synonyms: ['kategoria', 'koltsegnem', 'tipus', 'category', 'kostenart'], enumMap: COST_CATS },
      { name: 'amount', type: 'money', required: true, synonyms: ['osszeg', 'netto', 'netto osszeg', 'amount', 'betrag'] },
      { name: 'currency', type: 'currency', required: true, synonyms: ['deviza', 'penznem', 'currency', 'wahrung'] },
      { name: 'liters', type: 'number', synonyms: ['liter', 'mennyiseg liter', 'liters', 'menge liter'] },
    ],
  },
  warehouse_movements: {
    entity: 'warehouse_movements', label: 'Raktár- és göngyölegmozgások',
    key: (r) => String(r.id),
    fields: [
      { name: 'id', type: 'id', required: true, synonyms: ['mozgas id', 'mozgasazonosito', 'bizonylat', 'id', 'movement id'] },
      { name: 'location_id', type: 'id', required: true, synonyms: ['raktar', 'telephely', 'warehouse', 'lager'] },
      { name: 'customer_id', type: 'id', synonyms: ['ugyfel', 'ugyfel kod', 'vevo', 'customer', 'kunde'] },
      { name: 'ts', type: 'timestamp', required: true, synonyms: ['idopont', 'ido', 'datum ido', 'timestamp', 'zeitpunkt'] },
      { name: 'kind', type: 'enum', required: true, synonyms: ['mozgas tipusa', 'mozgasnem', 'tipus', 'kind', 'bewegungsart'], enumMap: WM_KINDS },
      { name: 'item', type: 'text', required: true, synonyms: ['cikk', 'termek', 'megnevezes', 'item', 'artikel'] },
      { name: 'qty', type: 'integer', required: true, synonyms: ['mennyiseg', 'db', 'darab', 'qty', 'menge'] },
      { name: 'pallets', type: 'integer', synonyms: ['raklap', 'raklapszam', 'pallets', 'paletten'] },
      { name: 'ref_movement_id', type: 'id', synonyms: ['kapcsolodo mozgas', 'eredeti mozgas', 'hivatkozas', 'ref', 'bezug'] },
      { name: 'expected_return', type: 'date', synonyms: ['visszahozatal hatarideje', 'vissza hatarido', 'expected return', 'ruckgabe bis'] },
    ],
  },
};
