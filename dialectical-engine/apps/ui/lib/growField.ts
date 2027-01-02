/**
 * The home page's question field rests at one line and grows with what is typed, and with a placeholder that takes two lines.
 * In a file of its own: the box (components/LibraryComposer.tsx) and the stand-in that holds its place while the box's large
 * script is on its way (components/LibraryComposerLazy.tsx) must come out at the same height.
 */
export function growField(field: HTMLTextAreaElement | null): void {
  if (field === null) return;
  field.style.height = "auto";
  const border = field.offsetHeight - field.clientHeight;
  field.style.height = `${field.scrollHeight + border}px`;
}
