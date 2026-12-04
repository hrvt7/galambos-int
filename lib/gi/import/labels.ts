// Hungarian names of the import fields, for the mapping review screen.
export const FIELD_LABELS: Record<string, string> = {
  id: 'Azonosító', customer_id: 'Ügyfél', subcontractor_id: 'Alvállalkozó', vehicle_id: 'Jármű', origin_id: 'Felrakóhely',
  destination_id: 'Lerakóhely', planned_pickup: 'Tervezett felrakás', distance_km: 'Távolság (km)', customer_price: 'Vevői ár',
  customer_currency: 'Vevői ár pénzneme', subcontractor_cost: 'Alvállalkozói díj', subcontractor_currency: 'Alvállalkozói díj pénzneme',
  status: 'Állapot', order_id: 'Fuvar (megbízás)', location_id: 'Helyszín', kind: 'Típus', ts: 'Időpont', invoice_id: 'Belső számlaazonosító',
  direction: 'Irány (kimenő/bejövő)', counterparty_type: 'Partner típusa', counterparty_id: 'Partner', invoice_no: 'Számlaszám',
  issue_date: 'Kiállítás dátuma', service_date: 'Teljesítés dátuma', currency: 'Pénznem', line_no: 'Sorszám', description: 'Megnevezés',
  quantity: 'Mennyiség', unit_price: 'Egységár', amount: 'Nettó összeg', document_type: 'Bizonylattípus (számla/sztornó)',
  corrects_invoice_no: 'Helyesbített számla', doc_no: 'Dokumentumszám', delivery_date: 'Kiszállítás dátuma', received_at: 'Beérkezés ideje',
  signed: 'Aláírva', remarks: 'Megjegyzés', day: 'Nap', category: 'Költségtípus', liters: 'Liter', item: 'Cikk / göngyöleg',
  qty: 'Darab', pallets: 'Raklap', ref_movement_id: 'Hivatkozott mozgás', expected_return: 'Várható visszaérkezés',
};
export const fieldLabel = (name: string) => FIELD_LABELS[name] ?? name;
