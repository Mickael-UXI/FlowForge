import '@fontsource-variable/sora';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import './globals.css';
import type { Metadata, Viewport } from 'next';
import Script from 'next/script';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: { default: 'FlowForge: arraste, conecte, automatize', template: '%s | FlowForge' },
  description: 'Editor visual de automações: conecte APIs, crie condições, agende execuções e acompanhe cada tentativa.',
  icons: { icon: '/icon.png', apple: '/icon-180.png' },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#022029' };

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
