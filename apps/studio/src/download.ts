/** Saves a file to the user's computer. */
export function download(filename: string, file: Blob): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  // Give the browser time to start the download before the URL goes away. Videos can be large.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
