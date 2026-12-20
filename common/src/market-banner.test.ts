import { describe, expect, it } from 'vitest'

import { getMarketBanner, uploadedImagePath } from './market-banner'

const origin = 'https://club.example'
const path = '/media/user-images/u1/a1b2c3.png'

describe('uploadedImagePath', () => {
  it('takes an upload here, as a path or as a link to this instance', () => {
    expect(uploadedImagePath(path, origin)).toBe(path)
    expect(uploadedImagePath(origin + path, origin)).toBe(path)
  })

  it('refuses anywhere else, credentials, and what isn’t an upload', () => {
    expect(uploadedImagePath('https://elsewhere.example' + path, origin)).toBeUndefined()
    expect(uploadedImagePath('//elsewhere.example' + path, origin)).toBeUndefined()
    expect(uploadedImagePath('https://me:secret@club.example' + path, origin)).toBeUndefined()
    expect(uploadedImagePath('/media/market-banners/m/a1b2c3.png', origin)).toBeUndefined()
    expect(uploadedImagePath('/media/user-images/u1/a1b2c3.svg', origin)).toBeUndefined()
    expect(uploadedImagePath('/logo.png', origin)).toBeUndefined()
    expect(uploadedImagePath(undefined, origin)).toBeUndefined()
  })

  it('agrees with the banner on what an upload is', () => {
    for (const url of [path, origin + path])
      expect(getMarketBanner('m', url, origin)).toEqual({
        url: `${origin}/media/market-banners/m/a1b2c3.png`,
        upload: { key: 'user-images/u1/a1b2c3.png', filename: 'a1b2c3.png' },
      })
    expect(getMarketBanner('m', 'https://elsewhere.example/a.png', origin)).toEqual({
      url: 'https://elsewhere.example/a.png',
    })
    expect(getMarketBanner('m', '/logo.png', origin)).toBeUndefined()
  })
})
