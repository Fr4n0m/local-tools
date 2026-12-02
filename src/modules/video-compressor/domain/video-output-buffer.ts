/** Buffers recorder chunks and drops retained data as soon as the cap is exceeded. */
export class VideoOutputBuffer {
  private readonly chunks: Blob[] = [];
  private byteLength = 0;
  private exceededLimit = false;

  constructor(private readonly maxBytes: number) {
    if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
      throw new RangeError("maxBytes must be a positive safe integer");
    }
  }

  get size(): number {
    return this.byteLength;
  }

  get chunkCount(): number {
    return this.chunks.length;
  }

  append(chunk: Blob): boolean {
    if (this.exceededLimit) return false;
    if (this.byteLength + chunk.size > this.maxBytes) {
      this.exceededLimit = true;
      this.clear();
      return false;
    }

    this.chunks.push(chunk);
    this.byteLength += chunk.size;
    return true;
  }

  toBlob(type: string): Blob | null {
    if (this.exceededLimit || this.chunks.length === 0) return null;

    const output = new Blob(this.chunks, { type });
    this.clear();
    return output;
  }

  clear(): void {
    this.chunks.length = 0;
    this.byteLength = 0;
  }
}
