import type { TextLayout } from './settings'

/**
 * Suggests switching text direction when the box drawn clearly doesn't match the
 * current setting: a tall, narrow box (like a manga speech bubble) while reading
 * horizontally, or a wide, short one while reading vertically. Sizes are in pixels.
 */
export function suggestLayout(width: number, height: number, layout: TextLayout): 'vertical' | 'horizontal' | null {
  if (Math.max(width, height) < 60) return null
  if (layout !== 'vertical' && height >= width * 1.8) return 'vertical'
  if (layout === 'vertical' && width >= height * 2.5) return 'horizontal'
  return null
}
