import type { ReactNode } from 'react';
import '@m.magd/widget-manager-react/styles.css';
import './globals.css';

export const metadata = { title: 'widget-manager — Next.js', icons: { icon: 'data:,' } };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ar" dir="rtl">
      <body>{children}</body>
    </html>
  );
}
