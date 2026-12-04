import { redirect } from 'next/navigation';
import { isAuthed } from '../../lib/auth';
import Console from './console';
import '@fontsource-variable/instrument-sans';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import './gi.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Galambos Intelligence – demó' };

export default async function GiPage() {
  if (!(await isAuthed())) redirect('/login?next=/gi');
  return <Console />;
}
