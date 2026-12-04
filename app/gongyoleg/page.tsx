import { redirect } from 'next/navigation';
import { isAuthed } from '../../lib/auth';
import { CUSTOMERS } from '../../lib/masterdata';
import Workbench from '../workbench';

export const dynamic = 'force-dynamic';

export default async function Home() {
  if (!(await isAuthed())) redirect('/login?next=/gongyoleg');
  const fake = process.env.DEMO_FAKE_AI === '1' && process.env.NODE_ENV !== 'production';
  return <Workbench customerName={CUSTOMERS[0].name} fake={fake} model={process.env.ANTHROPIC_MODEL ?? 'claude-sonnet-5-5'} />;
}
