export const themes = {
  blue: '清透蓝',
  pink: '樱雾粉',
  iris: '鸢尾紫',
  mist: '蓝紫花雾',
  peach: '蜜桃奶油',
}
export type Theme = keyof typeof themes
const key = 'milimili.theme'
export function readTheme(): Theme {
  try {
    const value = localStorage.getItem(key)
    if (value && Object.hasOwn(themes, value)) return value as Theme
  } catch {
    /* Storage may be blocked. */
  }
  return 'blue'
}
export function saveTheme(theme: Theme) {
  try {
    localStorage.setItem(key, theme)
  } catch {
    /* Keep the in-memory choice. */
  }
}
