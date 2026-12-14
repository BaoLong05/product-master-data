import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import { ImageViewerProvider, useImageViewer } from '../src/components/ImageViewer'
import { PhotoSlot } from '../src/components/PhotoSlot'
import { ZoomImage } from '../src/components/ZoomImage'

const photo = {
  id: 5,
  kind: 'order' as const,
  width: 100,
  height: 80,
  createdAt: '2026-12-12T00:00:00Z',
  thumbUrl: '/api/photos/5/thumb',
  viewUrl: '/api/photos/5/view',
  originalUrl: '/api/photos/5/original',
}

function Opener() {
  const view = useImageViewer()
  return (
    <button
      type="button"
      onClick={() =>
        view([
          { src: '/a', original: '/a-full', title: 'Ảnh lệnh' },
          { src: '/b', title: 'Ảnh mẫu' },
        ])
      }
    >
      Mở
    </button>
  )
}

describe('picture viewer', () => {
  test('the magnifier can be switched off with ✕ and back on with a zoom level', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }))
    localStorage.removeItem('zoom.level.v1')
    const user = userEvent.setup()
    render(<ZoomImage src="/a" alt="Ảnh" />)

    expect(screen.getByRole('button', { name: '×2' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: 'Tắt soi ảnh' }))
    expect(screen.getByRole('button', { name: 'Tắt soi ảnh' })).toHaveAttribute('aria-pressed', 'true')
    expect(localStorage.getItem('zoom.level.v1')).toBe('0')
    await user.click(screen.getByRole('button', { name: '×5' }))
    expect(localStorage.getItem('zoom.level.v1')).toBe('5')
    vi.unstubAllGlobals()
  })

  test('a saved photo opens in a pop-up, not a new tab', async () => {
    const user = userEvent.setup()
    render(
      <ImageViewerProvider>
        <PhotoSlot label="Ảnh lệnh" hint="" photo={photo as never} pending={null} />
      </ImageViewerProvider>,
    )

    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    await user.click(screen.getByRole('img', { name: 'Ảnh lệnh' }))
    const dialog = screen.getByRole('dialog', { hidden: true })
    expect(dialog).toHaveAttribute('aria-label', 'Ảnh lệnh')
    expect(screen.getByRole('link', { name: /Ảnh gốc/, hidden: true })).toHaveAttribute('href', '/api/photos/5/original')
  })

  test('arrows move between the photos and the close button closes it', async () => {
    const user = userEvent.setup()
    render(
      <ImageViewerProvider>
        <Opener />
      </ImageViewerProvider>,
    )

    await user.click(screen.getByRole('button', { name: 'Mở' }))
    expect(screen.getByRole('dialog', { hidden: true })).toHaveAttribute('aria-label', 'Ảnh lệnh')
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(screen.getByRole('dialog', { hidden: true })).toHaveAttribute('aria-label', 'Ảnh mẫu')
    await user.click(screen.getByRole('button', { name: 'Ảnh trước', hidden: true }))
    expect(screen.getByRole('dialog', { hidden: true })).toHaveAttribute('aria-label', 'Ảnh lệnh')

    await user.click(screen.getByRole('button', { name: 'Đóng', hidden: true }))
    expect(screen.queryByRole('dialog', { hidden: true })).not.toBeInTheDocument()
  })
})
