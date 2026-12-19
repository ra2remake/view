import type { Landscape } from './bridge.js'
// Apply placement decisions to scenery. No assets enter the simulation.
export function placedScene(
  scene: Landscape,
  placement: { types: string[]; cleared: number[]; stride: number },
): Landscape {
  const cells = new Set(placement.cleared),
    types = new Set(placement.types)
  return {
    ...scene,
    decorations: scene.decorations.filter(
      (p) => !(/^(tree|lamp|post)/.test(p.name) && cells.has(p.x + p.y * placement.stride)),
    ),
    border: scene.border.filter((p) => types.has(p.type)),
  }
}
