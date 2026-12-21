declare module "heic-decode" {
  /** Decodes the main image of a HEIC/HEIF file to RGBA pixels, already turned the right way up. */
  export default function decode(input: { buffer: Uint8Array }): Promise<{ width: number; height: number; data: Uint8ClampedArray }>;
}
