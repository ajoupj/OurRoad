import { t } from '@modu/copy';
import '@modu/ui/tokens.css';
import './dashboard.css';
import type { Metadata, Viewport } from 'next';

export const metadata: Metadata = {
  title: t('dashboard.title'),
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { colorScheme: 'light' };

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
