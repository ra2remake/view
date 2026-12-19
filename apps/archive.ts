export type Kind = 'save' | 'replay'
export interface EntryInfo {
  id: string
  kind: Kind
  label: string
  map: string
  titles?: Partial<Record<'zh-CN' | 'zh-TW' | 'en', string>> | undefined
  generated?: 'auto' | 'quick' | 'manual'
  countryIds?: string[]
  first: number
  end: number
  tickRate: number
  countries: string
  bytes: number
  date: number
}
export interface ArchiveStore {
  listFiles(): Promise<EntryInfo[]>
  readFile(id: string): Promise<string>
  storeFile(info: EntryInfo, text: string): Promise<unknown>
  removeFile(id: string): Promise<unknown>
}
export function memoryArchive(): ArchiveStore {
  const files = new Map<string, { info: EntryInfo; text: string }>()
  return {
    async listFiles() {
      return Array.from(files.values(), (f) => structuredClone(f.info)).sort((a, b) => b.date - a.date)
    },
    async readFile(id) {
      const item = files.get(id)
      if (!item) throw Error('MISSING_LOCAL_FILE')
      return item.text
    },
    async storeFile(info, text) {
      files.set(info.id, { info: structuredClone(info), text })
    },
    async removeFile(id) {
      files.delete(id)
    },
  }
}
