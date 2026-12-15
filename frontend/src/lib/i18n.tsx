import { createContext, Fragment, useContext, useState, type ReactNode } from 'react'
import strings from 'virtual:ui-strings'

/**
 * Interface languages. The text lives in the API's .NET resource files (Resources/Ui.resx = Vietnamese,
 * Ui.en.resx, Ui.ko.resx); the server answers in the same language (cookie "pmd.lang").
 */
export type Lang = 'vi' | 'en' | 'ko'

export const languages: { code: Lang; label: string; short: string; locale: string }[] = [
  { code: 'vi', label: 'Tiếng Việt', short: 'VI', locale: 'vi-VN' },
  { code: 'en', label: 'English', short: 'EN', locale: 'en-GB' },
  { code: 'ko', label: '한국어', short: '한', locale: 'ko-KR' },
]

const storageKey = 'ui.lang.v1'
const cookieName = 'pmd.lang'

function isLang(value: unknown): value is Lang {
  return value === 'vi' || value === 'en' || value === 'ko'
}

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem(storageKey)
    if (isLang(saved)) return saved
  } catch {
    // storage unavailable: fall back to Vietnamese
  }
  return 'vi'
}

let current: Lang = initialLang()

export function currentLang(): Lang {
  return current
}

/** The BCP 47 locale for dates in the current language. */
export function currentLocale(): string {
  return languages.find((l) => l.code === current)?.locale ?? 'vi-VN'
}

/**
 * Text for a key in the current language, with {name} placeholders filled in.
 * Falls back to Vietnamese, then to the key itself (a missing key is visible, never blank).
 */
export function t(key: string, vars?: Record<string, string | number>): string {
  const text = strings[current]?.[key] ?? strings.vi[key] ?? key
  if (!vars) return text
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole))
}

function apply(lang: Lang) {
  current = lang
  try {
    localStorage.setItem(storageKey, lang)
  } catch {
    // ignore: the choice then lasts for this visit only
  }
  document.documentElement.lang = lang
  document.cookie = `${cookieName}=${lang}; path=/; max-age=31536000; SameSite=Lax`
}

type LanguageContext = { lang: Lang; setLang: (lang: Lang) => void }
const Context = createContext<LanguageContext>({ lang: current, setLang: () => {} })

/** Switching language redraws everything below (a remount), so every t() call shows the new text. */
export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => {
    apply(current)
    return current
  })

  function setLang(next: Lang) {
    if (next === lang) return
    apply(next)
    setLangState(next)
  }

  return (
    <Context.Provider value={{ lang, setLang }}>
      <Fragment key={lang}>{children}</Fragment>
    </Context.Provider>
  )
}

export function useLanguage(): LanguageContext {
  return useContext(Context)
}

/** VI / EN / 한 buttons. */
export function LanguageSwitcher({ className }: { className?: string }) {
  const { lang, setLang } = useLanguage()
  return (
    <div className={`segmented lang-switch ${className ?? ''}`} role="group" aria-label={t('lang.choose')}>
      {languages.map((l) => (
        <button key={l.code} type="button" lang={l.code} aria-pressed={lang === l.code} title={l.label} aria-label={l.label} onClick={() => setLang(l.code)}>
          {l.short}
        </button>
      ))}
    </div>
  )
}
