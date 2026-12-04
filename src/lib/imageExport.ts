import { downloadBlob } from '@/lib/fileExport';

type ImageOptions = { minWidth?: number; maxScale?: number; backgroundColor?: string | null };
let activeCaptures = 0;
let priorExportState: string | null;

async function waitForLayout() {
  await Promise.race([document.fonts.ready, new Promise(resolve => window.setTimeout(resolve, 1_200))]);
  await Promise.race([
    new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    new Promise(resolve => window.setTimeout(resolve, 90)),
  ]);
}

function pngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(
    blob => blob?.size ? resolve(blob) : reject(new Error('未生成图片')),
    'image/png',
  ));
}

export async function captureImage(target: HTMLElement, options: ImageOptions = {}): Promise<Blob> {
  const { minWidth = 0, maxScale = 2, backgroundColor = '#ffffff' } = options;
  const root = document.documentElement;
  if (!activeCaptures++) {
    priorExportState = root.getAttribute('data-exporting');
    root.setAttribute('data-exporting', '1');
  }
  const priorWidth = target.style.width;
  const priorMaxWidth = target.style.maxWidth;
  let canvas: HTMLCanvasElement | undefined;
  try {
    if (minWidth > target.offsetWidth) {
      target.style.width = `${minWidth}px`;
      target.style.maxWidth = 'none';
    }
    await waitForLayout();
    const width = Math.ceil(Math.max(target.scrollWidth, target.getBoundingClientRect().width));
    const height = Math.ceil(Math.max(target.scrollHeight, target.getBoundingClientRect().height));
    if (!(width > 0 && height > 0)) throw new Error('该页面暂无可导出内容');
    const scale = Math.min(maxScale, Math.sqrt(15_000_000 / (width * height)), 16000 / Math.max(width, height));
    const html2canvas = (await import('html2canvas')).default;
    canvas = await html2canvas(target, {
      backgroundColor, scale, width, height, useCORS: true, logging: false,
      ignoreElements: element => element.hasAttribute('data-h2c-ignore'),
      onclone: (_doc, node) => {
        for (const scroll of node.querySelectorAll<HTMLElement>('[data-export-scroll], .overflow-x-auto')) {
          scroll.style.overflow = 'visible';
          scroll.scrollLeft = 0;
        }
      },
    });
    return await pngBlob(canvas);
  } finally {
    if (canvas) canvas.width = canvas.height = 0;
    target.style.width = priorWidth;
    target.style.maxWidth = priorMaxWidth;
    if (!--activeCaptures) {
      if (priorExportState === null) root.removeAttribute('data-exporting');
      else root.setAttribute('data-exporting', priorExportState);
    }
  }
}

export async function downloadImage(target: HTMLElement, filename: string, options?: ImageOptions): Promise<void> {
  downloadBlob(await captureImage(target, options), filename);
}

export function createImageStage(width: number): HTMLDivElement {
  const stage = document.createElement('div');
  stage.style.cssText = `position:fixed;left:-20000px;top:0;width:${width}px;pointer-events:none;z-index:-1;`;
  stage.setAttribute('aria-hidden', 'true');
  stage.inert = true;
  document.body.append(stage);
  return stage;
}

export async function captureMarkup(html: string, width = 1200, selector?: string): Promise<Blob> {
  const stage = createImageStage(width);
  try {
    stage.innerHTML = html;
    const target = selector ? stage.querySelector(selector) : stage.firstElementChild;
    if (!(target instanceof HTMLElement)) throw new Error('该页面暂无可导出内容');
    return await captureImage(target);
  } finally {
    stage.remove();
  }
}
