export function safeFileName(filename: string): string {
  const clean = filename.normalize('NFC').replace(/[<>:"/\\|?*\p{Cc}\p{Cf}]/gu, '_').trim().replace(/^[. ]+|[. ]+$/g, '');
  if (!clean) return 'Realm';
  const extension = clean.match(/\.[a-z0-9]{1,6}$/i)?.[0] ?? '';
  const stem = extension ? clean.slice(0, -extension.length) : clean;
  const prefix = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(stem) ? '_' : '';
  return prefix + Array.from(stem).slice(0, 75).join('') + extension;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeFileName(filename);
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 20_000);
  }
}

export function csvRow(values: readonly unknown[]): string {
  return values.map(value => {
    if (value == null) return '';
    const plain = String(value);
    const text = typeof value === 'string' && /^\s*[=+\-@]/.test(plain) ? `'${plain}` : plain;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }).join(',');
}

export function downloadText(text: string, filename: string, type: string): void {
  downloadBlob(new Blob([text], { type }), filename);
}
