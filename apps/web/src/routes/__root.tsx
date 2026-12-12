import { useState } from 'react'
import {
  HeadContent,
  Link,
  Outlet,
  Scripts,
  createRootRoute,
} from '@tanstack/react-router'
import appCss from '~/styles/app.css?url'
import { messages, type Locale } from '~/lib/i18n'
import { LocaleContext } from '~/lib/locale-context'

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'ChatIn — Anonymous 1-on-1 Text Chat' },
      {
        name: 'description',
        content:
          'Meet a stranger for a quiet, anonymous 1-on-1 text conversation. No sign-up, zero stored chat logs.',
      },
    ],
    links: [{ rel: 'stylesheet', href: appCss }],
  }),
  component: RootLayout,
})

function RootLayout() {
  const [locale, setLocale] = useState<Locale>('zh')
  const t = messages[locale]

  return (
    <html lang={locale} className="dark">
      <head>
        <HeadContent />
      </head>
      <body className="min-h-screen bg-zinc-950 text-zinc-100">
        <div className="flex min-h-screen flex-col">
          <header className="border-b border-zinc-900 bg-zinc-950/80 backdrop-blur">
            <div className="mx-auto flex h-14 max-w-4xl items-center justify-between px-4">
              <Link
                to="/"
                className="flex items-center gap-2 text-sm font-semibold tracking-tight text-zinc-100"
              >
                <span className="h-2.5 w-2.5 rounded-full bg-indigo-500" />
                {t.brand}
              </Link>
              <nav className="flex flex-wrap items-center gap-4 text-xs text-zinc-400">
                <Link to="/" className="hover:text-zinc-100">
                  {t.navChat}
                </Link>
                <Link to="/missed-connections" className="text-indigo-300 hover:text-indigo-200">
                  {t.navMissed}
                </Link>
                <Link to="/map" className="hover:text-zinc-100">
                  {t.navMap}
                </Link>
                <Link to="/secret" className="hover:text-zinc-100">
                  {t.navSecret}
                </Link>
                <Link to="/wall" className="hover:text-zinc-100">
                  {t.navWall}
                </Link>
                <Link to="/rules" className="hover:text-zinc-100">
                  {t.navRules}
                </Link>
                <Link to="/privacy" className="hover:text-zinc-100">
                  {t.navPrivacy}
                </Link>
                <button
                  type="button"
                  onClick={() => setLocale((prev) => (prev === 'en' ? 'zh' : 'en'))}
                  className="rounded-md border border-zinc-800 px-2 py-1 text-zinc-300 hover:bg-zinc-900"
                >
                  {t.switchLang}
                </button>
              </nav>
            </div>
          </header>

          <main className="flex flex-1 flex-col justify-center px-4 py-10">
            <LocaleContext.Provider value={locale}>
              <Outlet />
            </LocaleContext.Provider>
          </main>

          <footer className="border-t border-zinc-900 py-5 text-center text-xs text-zinc-500">
            <div className="flex flex-wrap items-center justify-center gap-4">
              <span>ChatIn · Open-source scalable anonymous 1-on-1 text chat</span>
              <Link to="/status" className="text-zinc-400 hover:text-zinc-200">
                Status
              </Link>
              <Link to="/rules" className="text-zinc-400 hover:text-zinc-200">
                {t.navRules}
              </Link>
              <Link to="/privacy" className="text-zinc-400 hover:text-zinc-200">
                {t.navPrivacy}
              </Link>
            </div>
          </footer>
        </div>
        <Scripts />
      </body>
    </html>
  )
}
