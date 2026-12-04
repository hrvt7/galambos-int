import { redirect } from 'next/navigation';

// The site opens on the Galambos Intelligence console. The earlier GöngyölegKontroll workbench lives at /gongyoleg.
export default function Home() {
  redirect('/gi');
}
