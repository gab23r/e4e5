export type MoveZone = 'active' | 'paused';
/** Where a moved move lands: its zone and its rank among the other moves of the zone. */
export interface DropTarget {
  zone: MoveZone;
  index: number;
}
