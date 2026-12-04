import { useEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { Download, Images, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { downloadBlob, safeFileName } from '@/lib/fileExport';
import { captureImage, captureMarkup, createImageStage } from '@/lib/imageExport';

const formats = [
  { id: 'report', title: '个人学情报告' },
  { id: 'trend', title: '入门测趋势' },
  { id: 'analysis', title: '学员分析' },
] as const;

type ImageKind = (typeof formats)[number]['id'];

interface Props {
  className: string;
  studentNames: string[];
  renderImage: (name: string, kind: ImageKind) => ReactNode | string | null;
}

async function renderPng(content: ReactNode | string): Promise<Blob> {
  if (typeof content === 'string') return captureMarkup(content);
  const stage = createImageStage(1180);
  const root = createRoot(stage);
  try {
    flushSync(() => root.render(<div className="realm-image-sheet">{content}</div>));
    return await captureImage(stage.firstElementChild as HTMLElement);
  } finally {
    root.unmount();
    stage.remove();
  }
}

export function ClassImageExport({ className, studentNames, renderImage }: Props) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<ImageKind[]>(formats.map(format => format.id));
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState('');
  const [busy, setBusy] = useState(false);
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), []);

  const total = studentNames.length * selected.length;
  async function start() {
    if (job.current || !total) return;
    const controller = new AbortController();
    job.current = controller;
    setBusy(true);
    setProgress(0);
    setResult('');
    const files: Record<string, Uint8Array> = Object.create(null);
    const used = new Set<string>();
    let skipped = 0;
    let failed = 0;
    try {
      const { zipSync } = await import('fflate');
      for (const name of studentNames) {
        for (const format of formats) {
          if (controller.signal.aborted) return;
          if (!selected.includes(format.id)) continue;
          try {
            const content = renderImage(name, format.id);
            if (content == null) {
              skipped++;
            } else {
              const blob = await renderPng(content);
              if (controller.signal.aborted) return;
              const base = safeFileName(name + '.png').slice(0, -4);
              let path = `${format.title}/${base}.png`;
              for (let i = 2; used.has(path.toLocaleLowerCase()); i++) path = `${format.title}/${base}（${i}）.png`;
              used.add(path.toLocaleLowerCase());
              files[path] = new Uint8Array(await blob.arrayBuffer());
            }
          } catch (error) {
            console.error('班级图片导出失败', format.id, error);
            failed++;
          }
          setProgress(count => count + 1);
        }
      }
      if (controller.signal.aborted) return;
      const exported = Object.keys(files).length;
      if (exported > 0) {
        const bytes = zipSync(files, { level: 0 });
        downloadBlob(new Blob([bytes.slice().buffer], { type: 'application/zip' }), `${className}_学情图片.zip`);
      }
      setResult([
        exported ? `已导出 ${exported} 张图片` : '本次未生成图片',
        skipped ? `${skipped} 项暂无记录` : '',
        failed ? `${failed} 项生成失败，可重试` : '',
      ].filter(Boolean).join('，'));
    } catch {
      if (!controller.signal.aborted) setResult('打包失败，请重试');
    } finally {
      job.current = null;
      setBusy(false);
      if (controller.signal.aborted) setResult('已停止导出');
    }
  }

  return (
    <>
      <Button type="button" onClick={() => { setResult(''); setOpen(true); }} disabled={!studentNames.length} className="ml-auto gap-2">
        <Images size={16} />整班导出图片
      </Button>
      <Dialog open={open} onOpenChange={value => { if (!busy) setOpen(value); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>整班导出图片</DialogTitle>
            <DialogDescription>{className} · {studentNames.length} 名在读学员</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            {formats.map(format => (
              <label key={format.id} className="flex cursor-pointer items-center gap-3 rounded-xl border border-[color:var(--hairline)] px-3 py-2.5 text-sm">
                <Checkbox checked={selected.includes(format.id)} disabled={busy} onCheckedChange={checked =>
                  setSelected(current => checked ? [...current, format.id] : current.filter(k => k !== format.id))
                } />
                {format.title}
              </label>
            ))}
          </div>
          <p className="text-sm text-muted-foreground" role="status">
            {busy ? `生成中 ${progress} / ${total}` : result || '按图片类型分文件夹，以学员姓名命名。'}
          </p>
          <div className="flex justify-end gap-2">
            {busy
              ? <Button type="button" variant="outline" onClick={() => job.current?.abort()}>停止导出</Button>
              : <Button type="button" variant="outline" onClick={() => setOpen(false)}>关闭</Button>}
            <Button type="button" disabled={busy || !total} onClick={() => void start()}>
              {busy ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}下载 ZIP
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
