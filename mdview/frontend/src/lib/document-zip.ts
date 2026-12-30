import { strToU8, zipSync } from 'fflate'

function safeEntry(path: string): string {
  const parts = path.replace(/\\/g, '/').split('/').filter(p => p !== '.')
  for (const part of parts) {
    if (!part || /[\x00-\x1f<>:"|?*]|[. ]$/.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(part)) {
      throw new Error('ZIP 仅支持安全的相对路径：' + path)
    }
  }
  if (!parts.length) throw new Error('ZIP 路径为空')
  return parts.join('/')
}

export function zipImagePath(src: string, root: string): string {
  const path = src.trim().split(/[?#]/, 1)[0]
  const decode = (part: string) => {
    if (/%2f|%5c/i.test(part)) throw new Error('ZIP 不支持编码的路径分隔符：' + part)
    return decodeURIComponent(part)
  }
  const relative = safeEntry(decode(path))
  const base = decode(root.trim()).replaceAll('\\', '/')
  if (!base || base === '.' || base === './') return relative
  return safeEntry(base.replace(/\/$/, '') + '/' + relative)
}

export function packDocument(name: string, source: string, images: Map<string, Uint8Array>): Uint8Array {
  const files: Record<string, Uint8Array> = Object.create(null)
  const seen = new Set<string>()
  const directories = new Set<string>()
  const add = (path: string, bytes: Uint8Array) => {
    const entry = safeEntry(path)
    const key = entry.normalize('NFC').toLowerCase()
    if (seen.has(key) || directories.has(key)) throw new Error('ZIP 文件名冲突：' + path)
    for (let i = key.indexOf('/'); i >= 0; i = key.indexOf('/', i + 1)) {
      const parent = key.slice(0, i)
      if (seen.has(parent)) throw new Error('ZIP 文件名冲突：' + path)
      directories.add(parent)
    }
    seen.add(key)
    files[entry] = bytes
  }
  add(name, strToU8(source))
  for (const [path, data] of images) add(path, data)
  // Linked images are normally already compressed. Store their bytes unchanged.
  return zipSync(files, { level: 0 })
}
