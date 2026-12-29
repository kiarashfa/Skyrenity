const two = (v: number) => String(v).padStart(2, '0');

/** Offers something as a download. Nothing leaves the computer. */
export function saveFile(file: Blob, name: string, ending: string): void {
  const d = new Date();
  const day = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  const time = `${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name}-${day}-${time}.${ending}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 20_000);
}
