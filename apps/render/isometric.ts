// Geometry shared by painting, hit testing and non-windowed clients.
// Map cells use integer centres. All screen coordinates here are logical
// pixels, independent of the host surface's device pixel ratio.
export interface XY {
  x: number
  y: number
}
export interface Viewport {
  center: XY
  width: number
  height: number
  zoom: number
}
export interface Region {
  left: number
  top: number
  right: number
  bottom: number
}
export function project(x: number, y: number, z: number): XY {
  return { x: (x - y) * 30, y: (x + y - z) * 15 }
}
export function screen(view: Viewport, p: XY): XY {
  return {
    x: (p.x - view.center.x) * view.zoom + view.width / 2,
    y: (p.y - view.center.y) * view.zoom + view.height / 2,
  }
}
export function world(view: Viewport, p: XY): XY {
  return {
    x: (p.x - view.width / 2) / view.zoom + view.center.x,
    y: (p.y - view.height / 2) / view.zoom + view.center.y,
  }
}
export function viewBounds(view: Viewport, padding = 0): Region {
  const w = view.width / (2 * view.zoom) + padding,
    h = view.height / (2 * view.zoom) + padding
  return {
    left: view.center.x - w,
    top: view.center.y - h,
    right: view.center.x + w,
    bottom: view.center.y + h,
  }
}
// Image rectangles can extend into the view even if their anchor is
// outside it. Allow touching edges for fractional camera transforms.
export function overlaps(bounds: Region, x: number, y: number, width: number, height: number) {
  return x <= bounds.right && y <= bounds.bottom && x + width >= bounds.left && y + height >= bounds.top
}

export function contains(bounds: Region, x: number, y: number) {
  return x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom
}
export function pickCell(at: XY, highest: number, heightAt: (p: XY) => number) {
  const x = at.x / 60 + at.y / 30,
    y = at.y / 30 - at.x / 60
  for (let z = highest; z >= 0; z--) {
    const cell = { x: Math.round(x + z / 2), y: Math.round(y + z / 2) }
    if (heightAt(cell) === z) return cell
  }
  return { x: Math.round(x), y: Math.round(y) }
}
