import type { Point } from "./types";

/** Where the drawing finger/mouse is right now and the stroke being drawn, for the output window. */
export interface PointerState {
  cursor: Point | null;
  cursorColor?: string;
  draft: Point[] | null;
  draftColor?: string;
}

/** Written by the editor's drawing stage every frame, read by the output sync. `rev` counts changes. */
export const livePointer: PointerState & { rev: number } = { cursor: null, draft: null, rev: 0 };

export function setLivePointer(next: PointerState) {
  const p = livePointer;
  if (
    p.cursor === next.cursor &&
    p.draft === next.draft &&
    (p.draft?.length ?? 0) === (next.draft?.length ?? 0) &&
    p.cursorColor === next.cursorColor &&
    p.draftColor === next.draftColor
  ) {
    return;
  }
  Object.assign(p, next);
  p.rev++;
}
