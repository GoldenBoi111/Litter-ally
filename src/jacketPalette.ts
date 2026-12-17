export type JacketStyle = {
  name: string
  frame: string
  tint: string
  chipBg: string
}

const JACKETS: readonly JacketStyle[] = [
  { name: 'coral', frame: '#F68D84', tint: '#FFFDFC', chipBg: 'rgba(246, 141, 132, 0.16)' },
  { name: 'sky', frame: '#6AC4E8', tint: '#FFFFFF', chipBg: 'rgba(106, 196, 232, 0.16)' },
  { name: 'sage', frame: '#7EC197', tint: '#FFFFFF', chipBg: 'rgba(126, 193, 151, 0.18)' },
  { name: 'butter', frame: '#F5E78C', tint: '#FFFDF2', chipBg: 'rgba(245, 231, 140, 0.35)' },
  { name: 'periwinkle', frame: '#7693E8', tint: '#FFFFFF', chipBg: 'rgba(118, 147, 232, 0.16)' },
  { name: 'white', frame: '#E3E7F0', tint: '#FFFFFF', chipBg: '#F1F4F9' },
] as const

export function jacketForId(id: string): JacketStyle {
  let hash = 2166136261
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return JACKETS[(hash >>> 0) % JACKETS.length]
}
