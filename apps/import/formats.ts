import { check } from '@ra2remake/engine/packages/contracts/data.js'

// Westwood Format 5 is a sequence of independently compressed blocks.
// The output size, lookbehind and each literal run are bounded before copying.
function block(source: Uint8Array, dest: Uint8Array, codec: 'lcw' | 'lzo') {
  let p = 0,
    q = 0
  function byte() {
    check(p < source.length, 'TRUNCATED_BLOCK')
    return source[p++]!
  }
  const word = () => byte() | (byte() << 8)
  function literal(n: number) {
    check(p + n <= source.length && q + n <= dest.length, 'BAD_LITERAL')
    dest.set(source.subarray(p, p + n), q)
    p += n
    q += n
  }
  function match(distance: number, n: number) {
    check(distance > 0 && q >= distance && q + n <= dest.length, 'BAD_BACK_REFERENCE')
    for (let end = q + n; q < end; q++) dest[q] = dest[q - distance]!
  }
  function length(value: number, mask: number) {
    if (value) return value
    let count = mask
    for (;;) {
      const b = byte()
      if (b) return count + b
      count += 255
    }
  }
  if (codec === 'lcw') {
    const relative = source[0] === 0
    if (relative) p++
    while (p < source.length) {
      const op = byte()
      if (op === 128) break
      if (op < 128) match(((op & 15) << 8) + byte(), 3 + (op >> 4))
      else if (op < 192) literal(op - 128)
      else if (op === 254) {
        const n = word()
        check(q + n <= dest.length, 'BAD_FILL')
        dest.fill(byte(), q, q + n)
        q += n
      } else {
        const count = op === 255 ? word() : (op & 63) + 3
        const offset = word()
        match(relative ? offset : q - offset, count)
      }
    }
  } else {
    // LZO1X short instructions have three meanings depending on the
    // preceding literal run. Track that context separately from the offset.
    let prev = 0
    if (source[0]! > 17) {
      prev = byte() - 17
      literal(prev)
    }
    for (;;) {
      const op = byte()
      if (op < 16 && !prev) {
        prev = length(op, 15) + 3
        literal(prev)
        continue
      }
      let extra = op & 3
      if (op >= 64) match(1 + ((op >> 2) & 7) + (byte() << 3), (op >> 5) + 1)
      else if (op >= 16) {
        const far = op < 32,
          mask = far ? 7 : 31
        const count = length(op & mask, mask) + 2
        const pair = word()
        extra = pair & 3
        const offset = (pair >> 2) + (far ? (op & 8) << 11 : 0)
        if (far && !offset) break
        match(offset + (far ? 16384 : 1), count)
      } else {
        const offset = 1 + (op >> 2) + (byte() << 2)
        match(offset + (prev >= 4 ? 2048 : 0), prev >= 4 ? 3 : 2)
      }
      literal(extra)
      prev = extra
    }
  }
  check(q === dest.length, 'BLOCK_SIZE_MISMATCH')
}
export function unpack(source: Uint8Array, limit: number, codec: 'lzo' | 'lcw') {
  check(Number.isInteger(limit) && limit > 0 && limit <= 8 * 1024 * 1024, 'INVALID_PACK_SIZE')
  const out = new Uint8Array(limit)
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength)
  let p = 0,
    q = 0
  while (p < source.length) {
    check(p + 4 <= source.length, 'TRUNCATED_HEADER')
    const size = view.getUint16(p, true),
      n = view.getUint16(p + 2, true)
    p += 4
    if (!n && !size) break
    check(size && n && p + size <= source.length && q + n <= limit, 'BAD_BLOCK_LENGTH')
    block(source.subarray(p, p + size), out.subarray(q, q + n), codec)
    p += size
    q += n
  }
  return out.subarray(0, q)
}

export function unpackSection(
  rows: Record<string, string> | undefined,
  limit: number,
  codec: 'lzo' | 'lcw',
) {
  check(rows, 'MISSING_' + codec.toUpperCase() + '_SECTION')
  // Map editors sometimes leave non-payload INI keys in a packed section.
  const encoded = Object.keys(rows)
    .filter((k) => /^\d+$/.test(k))
    .map((k) => rows[k])
    .join('')
    .replace(/\s+/g, '')
    .replace(/=+$/, '')
  check(
    encoded.length > 0 &&
      encoded.length <= 12 * 1024 * 1024 &&
      encoded.length % 4 !== 1 &&
      /^[a-zA-Z0-9+/]+$/.test(encoded),
    'BAD_BASE64',
  )
  const decoded = atob(encoded)
  const bytes = new Uint8Array(decoded.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = decoded.charCodeAt(i)
  return unpack(bytes, limit, codec)
}
