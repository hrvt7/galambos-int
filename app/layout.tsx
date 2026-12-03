import './globals.css';
import type { ReactNode } from 'react';

export const metadata = { title: 'GöngyölegKontroll', description: 'Göngyölegegyenleg-egyeztetés – demó, kitalált adatokkal' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="hu">
      <body>{children}</body>
    </html>
  );
}
