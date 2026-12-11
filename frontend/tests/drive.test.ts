import { describe, expect, test } from 'vitest'
import { driveFileId, driveImageUrl } from '../src/lib/drive'

describe('Google Drive links from the old sheet', () => {
  test.each([
    ['https://drive.google.com/file/d/1NvS7eAlllfb3ZXQ2uMfGm9ghZpnVxuT8/view?usp=drivesdk', '1NvS7eAlllfb3ZXQ2uMfGm9ghZpnVxuT8'],
    ['https://drive.usercontent.google.com/download?id=1NvS7eAlllfb3ZXQ2uMfGm9ghZpnVxuT8&export=download', '1NvS7eAlllfb3ZXQ2uMfGm9ghZpnVxuT8'],
    ['https://lh3.googleusercontent.com/d/147bJn3FDCpIZklsNDg07B1C9lp97d-sL=s1000', '147bJn3FDCpIZklsNDg07B1C9lp97d-sL'],
    ['https://drive.google.com/open?id=147bJn3FDCpIZklsNDg07B1C9lp97d-sL', '147bJn3FDCpIZklsNDg07B1C9lp97d-sL'],
  ])('%s', (url, id) => {
    expect(driveFileId(url)).toBe(id)
    expect(driveImageUrl(url, 240)).toBe(`https://lh3.googleusercontent.com/d/${id}=w240`)
  })

  test.each(['https://evil.example/file/d/1NvS7eAlllfb3ZXQ2uMfGm9ghZpnVxuT8', 'javascript:alert(1)', 'not a link', ''])(
    'ignores %s',
    (url) => {
      expect(driveImageUrl(url, 240)).toBeNull()
    },
  )
})
