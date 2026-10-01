export type CanvasElementKind = 'text' | 'image' | 'shape' | 'divider' | 'icon' | 'skill';

export interface CanvasElement {
  id: string;
  kind: CanvasElementKind;
  x: number;
  y: number;
  width: number;
  height: number;
  z: number;
  content?: string;
  src?: string;
  color?: string;
  fontSize?: number;
  fontWeight?: number;
}

export interface CanvasConfig {
  version: 1;
  pageSize: { width: number; height: number };
  grid: number;
  elements: CanvasElement[];
}
