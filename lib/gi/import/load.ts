// Turns validated import records into rows of the gi tables (adds org_id, ids where the source has none).
import { splitInvoices, type ImportResult } from './pipeline';

type Row = Record<string, unknown>;

export function toTables(results: ImportResult[], orgId: string): Record<string, Row[]> {
  const out: Record<string, Row[]> = {};
  for (const r of results) {
    if (r.entity === 'invoice_lines') {
      const { invoices, invoice_lines } = splitInvoices(r.records, orgId);
      out.invoices = [...(out.invoices ?? []), ...invoices];
      out.invoice_lines = [...(out.invoice_lines ?? []), ...invoice_lines];
      continue;
    }
    const prefix = { transport_orders: 'ORD', shipment_events: 'EVI', documents: 'DOCI', cost_items: 'CII' }[r.entity] ?? 'ROW';
    out[r.entity] = [
      ...(out[r.entity] ?? []),
      ...r.records.map((rec, i) => {
        const row: Row = { ...rec, org_id: orgId };
        if (!row.id) row.id = `${prefix}-${String(i + 1).padStart(6, '0')}`;
        if (r.entity === 'transport_orders' && !row.status) row.status = 'delivered';
        if (r.entity === 'warehouse_movements' && row.pallets == null) row.pallets = 0;
        return row;
      }),
    ];
  }
  return out;
}
