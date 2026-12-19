import type { Pixels, SpriteBackend } from './textures.js'
export function surface(width: number, height: number): Pixels {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width * height > 67108864
  )
    throw RangeError('Invalid surface dimensions')
  return { width, height, data: new Uint8ClampedArray(width * height * 4) }
}

// A minimal, unpremultiplied RGBA target for thumbnails, tools and tests.
// All clipping, alpha and channel arithmetic works on typed arrays alone.
export const software: SpriteBackend<Pixels, Pixels> = {
  upload: (image) => image,
  blit(target, image, x, y) {
    const src = image.data,
      dst = target.data
    const right = Math.min(target.width, x + image.width),
      bottom = Math.min(target.height, y + image.height)
    const left = Math.max(0, x)
    for (let v = Math.max(0, y); v < bottom; v++) {
      let a = ((v - y) * image.width + left - x) * 4,
        b = (v * target.width + left) * 4
      for (let u = left; u < right; u++, a += 4, b += 4) {
        const opacity = src[a + 3]!
        if (!opacity) continue
        const behind = dst[b + 3]! * (1 - opacity / 255)
        const alpha = opacity + behind
        for (let channel = 0; channel < 3; channel++)
          dst[b + channel] = (src[a + channel]! * opacity + dst[b + channel]! * behind) / alpha
        dst[b + 3] = alpha
      }
    }
  },
}
