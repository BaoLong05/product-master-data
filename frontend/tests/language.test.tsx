import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test } from 'vitest'
import strings from 'virtual:ui-strings'
import { LanguageProvider, LanguageSwitcher, t } from '../src/lib/i18n'

function Screen() {
  return (
    <>
      <LanguageSwitcher />
      <h1>{t('login.title')}</h1>
      <p>{t('pager.page', { page: 2, pages: 5 })}</p>
    </>
  )
}

describe('interface language', () => {
  afterEach(async () => {
    // back to Vietnamese for the other tests
    render(
      <LanguageProvider>
        <Screen />
      </LanguageProvider>,
    )
    await userEvent.click(screen.getAllByRole('button', { name: 'Tiếng Việt' }).at(-1)!)
  })

  test('switching to English and Korean changes the text, and is remembered', async () => {
    render(
      <LanguageProvider>
        <Screen />
      </LanguageProvider>,
    )
    expect(screen.getByRole('heading', { name: 'Đăng nhập' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tiếng Việt' })).toHaveAttribute('aria-pressed', 'true')

    await userEvent.click(screen.getByRole('button', { name: 'English' }))
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
    expect(screen.getByText('Page 2/5')).toBeInTheDocument()
    expect(localStorage.getItem('ui.lang.v1')).toBe('en')
    expect(document.cookie).toContain('pmd.lang=en')
    expect(document.documentElement.lang).toBe('en')

    await userEvent.click(screen.getByRole('button', { name: '한국어' }))
    expect(screen.getByRole('heading', { name: '로그인' })).toBeInTheDocument()
    expect(screen.getByText('2/5 페이지')).toBeInTheDocument()
  })

  test('the three resource files have the same keys and no empty text', () => {
    const vi = Object.keys(strings.vi).sort()
    expect(vi.length).toBeGreaterThan(300)
    expect(Object.keys(strings.en).sort()).toEqual(vi)
    expect(Object.keys(strings.ko).sort()).toEqual(vi)
    for (const lang of ['vi', 'en', 'ko'] as const) {
      for (const key of vi) expect(strings[lang][key], `${lang} ${key}`).not.toBe('')
    }
  })

  test('placeholders are the same in every language', () => {
    const names = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
    for (const key of Object.keys(strings.vi)) {
      expect(names(strings.en[key]!), `en ${key}`).toEqual(names(strings.vi[key]!))
      expect(names(strings.ko[key]!), `ko ${key}`).toEqual(names(strings.vi[key]!))
    }
  })

  test('an unknown key shows the key instead of nothing', () => {
    expect(t('no.such.key')).toBe('no.such.key')
  })
})
