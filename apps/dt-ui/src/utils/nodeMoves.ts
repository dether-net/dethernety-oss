import type { PositionChange } from '@xyflow/vue'

/**
 * Which position changes the canvas reports are the user's moves. The canvas marks a move with `dragging`: true while a
 * drag goes, false for an arrow key and for a drag's last change. A resize's moves carry no `dragging`.
 */

/** A move by a drag or an arrow key. */
export const isUserMove = (change: PositionChange): boolean => change.dragging !== undefined

/** A move by an arrow key, or a drag's last change (which the drop that follows it takes over). */
export const isKeyMove = (change: PositionChange): boolean => change.dragging === false && !!change.position
