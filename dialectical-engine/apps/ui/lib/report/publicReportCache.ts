/**
 * The public report PDFs already made, kept in this process's memory so the same document is drawn once, not once per visitor: a public
 * report in the same printed words has the same bytes for everyone, and any change to those words is another document. Bounded three ways:
 * how many documents, how many bytes in all, and how long one is kept. The oldest goes first; a document larger than the whole budget is
 * never kept. Nothing reaches the disk, and a restart empties it.
 *
 * The cache is only looked in after the request's own public read answered with this report, so a debate taken down or hidden for
 * review stops being served at once, whatever the cache holds.
 */
export type PublicReportCacheLimits = Readonly<{ entries: number; bytes: number; ageMs: number }>;

/** 64 documents, 32 MiB in all, 30 minutes each: a few popular reports are drawn once each half hour at most. */
export const PUBLIC_REPORT_CACHE_LIMITS: PublicReportCacheLimits = Object.freeze({ entries: 64, bytes: 32 * 1024 * 1024, ageMs: 30 * 60_000 });

type Entry = Readonly<{ pdf: Buffer; storedAt: number }>;

export class PublicReportPdfCache {
  private readonly entries = new Map<string, Entry>();
  private bytes = 0;
  /** A document being drawn now: a second visitor asking for it waits for the same drawing instead of starting another. */
  private readonly drawing = new Map<string, Promise<Buffer>>();

  constructor(private readonly limits: PublicReportCacheLimits = PUBLIC_REPORT_CACHE_LIMITS, private readonly now: () => number = Date.now) {}

  /** The document, if kept and not too old; a hit makes it the newest, so the documents read most stay. */
  get(key: string): Buffer | null {
    const entry = this.entries.get(key);
    if (entry === undefined) return null;
    if (this.now() - entry.storedAt > this.limits.ageMs) {
      this.drop(key, entry);
      return null;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.pdf;
  }

  set(key: string, pdf: Buffer): void {
    const known = this.entries.get(key);
    if (known !== undefined) this.drop(key, known);
    if (pdf.byteLength > this.limits.bytes) return;
    this.entries.set(key, { pdf, storedAt: this.now() });
    this.bytes += pdf.byteLength;
    for (const [oldest, entry] of this.entries) {
      if (this.entries.size <= this.limits.entries && this.bytes <= this.limits.bytes) break;
      this.drop(oldest, entry);
    }
  }

  /** The drawing of this document already under way, or null. */
  inFlight(key: string): Promise<Buffer> | null {
    return this.drawing.get(key) ?? null;
  }

  /** Draws the document once for everyone asking now; a drawing that succeeds is kept. */
  draw(key: string, make: () => Promise<Buffer>): Promise<Buffer> {
    const running = make().then((pdf) => {
      this.set(key, pdf);
      return pdf;
    }).finally(() => {
      this.drawing.delete(key);
    });
    this.drawing.set(key, running);
    return running;
  }

  /** How much is kept now (for tests). */
  size(): Readonly<{ entries: number; bytes: number }> {
    return { entries: this.entries.size, bytes: this.bytes };
  }

  private drop(key: string, entry: Entry): void {
    this.entries.delete(key);
    this.bytes -= entry.pdf.byteLength;
  }
}
