/*
 * A page's server reads some facts so that they are in the page it sends, and the browser would read them itself. Such a read is never
 * waited for without an end: while it runs, the person looks at the page they came from, or at nothing.
 */
/** A read that is null when it has not answered within `waitMs`. */
export async function lateIsNull<T>(read: Promise<T | null>, waitMs: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), waitMs); });
  try {
    return await Promise.race([read, late]);
  } finally {
    clearTimeout(timer);
  }
}
