import '@fontsource-variable/overpass';
import '@fontsource-variable/overpass-mono';
import './globals.css';
import type { Metadata, Viewport } from 'next';
import Script from 'next/script';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: { default: 'FlowForge: arraste, conecte, automatize', template: '%s | FlowForge' },
  description: 'Editor visual de automações: conecte APIs, crie condições, agende execuções e acompanhe cada tentativa.',
  icons: { icon: '/icon.png', apple: '/icon-180.png' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#fbfcf2' },
    { media: '(prefers-color-scheme: dark)', color: '#022029' },
  ],
};

// Applies a saved theme before the first paint.
const THEME_SCRIPT = `try{var t=localStorage.getItem('flowforge.theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR" suppressHydrationWarning>
      <body>
        <Script id="theme" strategy="beforeInteractive">
          {THEME_SCRIPT}
        </Script>
        {children}
      </body>
    </html>
  );
}
