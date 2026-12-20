export interface GalleryImageMetadata {
  id: string;
  title: string;
  description: string;
  capturedAtMs: number;
  x: number;
  y: number;
  z: number;
}

export interface GalleryImage extends GalleryImageMetadata {
  imageUrl: string;
  thumbnailUrl: string;
}

export interface ServerGalleryResponse {
  available: boolean;
  mapLayerAvailable: boolean;
  items: GalleryImage[];
  nextOffset: number | null;
}
