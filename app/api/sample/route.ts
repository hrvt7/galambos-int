// The fictional customer's November statement as XLSX, so the demo can be run with a real upload.
import { isAuthed } from '../../../lib/auth';
import { CUSTOMERS } from '../../../lib/masterdata';
import { generate } from '../../../scripts/generate';
import { renderStatementXlsx } from '../../../scripts/render/xlsx';

export async function GET() {
  if (!(await isAuthed())) return new Response('Unauthorized', { status: 401 });
  const ds = generate();
  const buf = await renderStatementXlsx(ds.statement, CUSTOMERS[0].name);
  return new Response(new Uint8Array(buf), {
    headers: {
      'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'content-disposition': 'attachment; filename="raba-parts_gongyoleg_2026-11.xlsx"',
    },
  });
}
