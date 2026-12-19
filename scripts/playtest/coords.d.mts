export interface Size {
  width: number;
  height: number;
}
export declare const VIEWPORT: Size;
export declare const DEFAULT_IMG_WIDTH: number;
export declare const MIN_IMG_WIDTH: number;
export declare function modelViewport(rawWidth: unknown, viewport?: Size): Size;
export declare function scaleClick(x: number, y: number, from: Size, to: Size): { x: number; y: number };
