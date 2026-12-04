// Shared upload checks for the propose and run steps.

// The hosting platform rejects request bodies above ~4.5 MB before this code runs, so the limit is on the whole upload.
export const MAX_TOTAL = 4 * 1024 * 1024;
export const MAX_FILES = 8;

export async function readUploads(form: FormData): Promise<{ files: { name: string; data: Buffer }[] } | { error: string; status: number }> {
  const list = form.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
  if (!list.length) return { error: 'Nincs feltöltött fájl.', status: 400 };
  if (list.length > MAX_FILES) return { error: `Legfeljebb ${MAX_FILES} fájl tölthető fel egyszerre.`, status: 413 };
  if (list.reduce((s, f) => s + f.size, 0) > MAX_TOTAL) return { error: 'A feltöltött fájlok együtt legfeljebb 4 MB-ot tehetnek ki. Töltsd fel kevesebb fájllal vagy rövidebb időszakkal.', status: 413 };
  const files: { name: string; data: Buffer }[] = [];
  for (const f of list) {
    if (!/\.(csv|txt|xlsx)$/i.test(f.name)) return { error: `${f.name}: CSV vagy XLSX fájlt várunk.`, status: 415 };
    files.push({ name: f.name, data: Buffer.from(await f.arrayBuffer()) });
  }
  return { files };
}
