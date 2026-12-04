import { redirect } from 'next/navigation';
import { isAuthed } from '../../lib/auth';
import Console from './console';
import './gi.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Galambos Intelligence – demó' };

export default async function GiPage() {
  if (!(await isAuthed())) redirect('/login?next=/gi');
  return <Console />;
}
