import type { Metadata } from 'next';
import './globals.css';
import { BRAND, BRAND_TITLE } from '@/lib/brand';
import { getConfig } from '@/lib/config';
import { robotsMetadata } from '@/lib/seo';
import { getCurrentUser } from '@/lib/auth/session';
import { getServerPreferences } from '@/lib/preferences';
import { getDestinations, getLifestyles } from '@/modules/catalog';
import { getPublishedCmsContents } from '@/modules/cms';
import { getPlatformFeeConfig } from '@/modules/platform-settings';
import { PreferencesProvider } from '@/components/PreferencesProvider';
import { AuthProvider } from '@/components/AuthProvider';
import { AppShellSwitch } from '@/components/shells/AppShellSwitch';

const config = getConfig();

export const metadata: Metadata = {
  metadataBase: new URL(config.appBaseUrl),
  title: {
    default: BRAND_TITLE,
    template: `%s · ${BRAND.name}`,
  },
  applicationName: BRAND.name,
  description:
    'Weekly and monthly stays for people living and working away from home. Transparent pricing, real neighbourhoods and workspaces — starting in Vietnam.',
  keywords: ['monthly stays', 'long stay apartments', 'workation', 'remote work housing', 'Vietnam'],
  openGraph: {
    type: 'website',
    siteName: BRAND.name,
    title: BRAND_TITLE,
    description:
      'Weekly and monthly stays for people living and working away from home. Starting in Vietnam.',
    locale: 'vi_VN',
    alternateLocale: ['en_US'],
  },
  twitter: {
    card: 'summary_large_image',
    title: BRAND_TITLE,
    description: 'Weekly and monthly stays for people living and working away from home.',
  },
  // Pre-launch the site is served from a hosting URL: keep crawlers out.
  robots: robotsMetadata(config),
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [prefs, user, destinations, lifestyles, platformConfig, announcements] = await Promise.all([
    getServerPreferences(),
    getCurrentUser(),
    getDestinations(),
    getLifestyles(),
    getPlatformFeeConfig(),
    getPublishedCmsContents({ contentTypes: ['announcement'], limit: 1 }),
  ]);

  return (
    <html lang={prefs.locale}>
      <body className="min-h-screen flex flex-col antialiased">
        <PreferencesProvider
          initialLocale={prefs.locale}
          initialCurrency={prefs.currency}
          platformConfig={platformConfig}
        >
          <AuthProvider initialUser={user}>
            <AppShellSwitch
              user={user}
              destinations={destinations}
              lifestyles={lifestyles}
              announcement={announcements[0] ?? null}
            >
              {children}
            </AppShellSwitch>
          </AuthProvider>
        </PreferencesProvider>
      </body>
    </html>
  );
}
