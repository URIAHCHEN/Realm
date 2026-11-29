import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ArrowRightLeft } from 'lucide-react';

export interface TransferClassOption {
  id: string;
  name: string;
  students: string[];
}

interface TransferStudentDialogProps {
  open: boolean;
  onClose: () => void;
  fromClassId: string;
  fromClassName: string;
  students: string[];
  classes: TransferClassOption[];
  suggestion?: { name: string; toClassId: string; sourceIds: string[] };
  getNickname: (name: string) => string;
  onConfirm: (studentName: string, fromClassId: string, toClassId: string | null) => void;
}

const NONE = '__none__';

export function TransferStudentDialog(props: TransferStudentDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={value => { if (!value) props.onClose(); }}>
      <DialogContent className="sm:max-w-lg">
        <TransferForm key={props.suggestion?.name ?? props.fromClassId} {...props} />
      </DialogContent>
    </Dialog>
  );
}

function TransferForm({ onClose, fromClassId, fromClassName, students, classes, suggestion, getNickname, onConfirm }: TransferStudentDialogProps) {
  const [student, setStudent] = useState(suggestion?.name ?? '');
  const [target, setTarget] = useState(suggestion?.toClassId ?? NONE);
  const sourceChoices = classes.filter(cls => suggestion?.sourceIds.includes(cls.id) && cls.students.includes(student));
  const [source, setSource] = useState(suggestion?.sourceIds.length === 1 ? suggestion.sourceIds[0] : '');
  const sourceId = suggestion ? source : fromClassId;
  const otherClasses = classes.filter(cls => cls.id !== sourceId);
  const targetClass = otherClasses.find(cls => cls.id === target);
  const validSource = suggestion ? sourceChoices.some(option => option.id === sourceId) : students.includes(student);
  const canConfirm = !!student && validSource && (target === NONE || !!targetClass);

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <ArrowRightLeft className="w-5 h-5" style={{ color: 'var(--brand)' }} />学生转班
        </DialogTitle>
        <DialogDescription>确认后更新正式名单。两班已登记的小测、考勤和作业都留在各自班级。</DialogDescription>
      </DialogHeader>
      <div className="space-y-4">
        {suggestion ? (
          <>
            <p className="text-sm">{getNickname(student)}已有多次调入记录，请核对是否办理正式转班。</p>
            <div className="space-y-1.5">
              <p className="text-sm font-medium">转出班级</p>
              <Select value={source} onValueChange={setSource}>
                <SelectTrigger aria-label="转出班级" className="rounded-xl"><SelectValue placeholder="选择已核对的原班" /></SelectTrigger>
                <SelectContent>
                  {sourceChoices.map(cls => <SelectItem key={cls.id} value={cls.id}>{cls.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <p className="text-sm">转入班级为「{targetClass?.name ?? '班级已变更'}」。</p>
          </>
        ) : (
          <>
            <div className="space-y-1.5">
              <p className="text-sm font-medium">转班学员（{fromClassName}）</p>
              <Select value={student} onValueChange={setStudent}>
                <SelectTrigger aria-label="转班学员" className="rounded-xl">
                  <SelectValue placeholder={students.length ? '选择学员' : '本班暂无学员'} />
                </SelectTrigger>
                <SelectContent>
                  {students.map(name => <SelectItem key={name} value={name}>{getNickname(name)}（{name}）</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <p className="text-sm font-medium">转入班级</p>
              <Select value={target} onValueChange={setTarget}>
                <SelectTrigger aria-label="转入班级" className="rounded-xl"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>仅从本班转出</SelectItem>
                  {otherClasses.map(cls => <SelectItem key={cls.id} value={cls.id}>{cls.name}（{cls.students.length}人）</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </>
        )}
        <p className="rounded-xl bg-[rgb(var(--brand-rgb)/0.05)] p-3 text-sm text-[color:var(--ink-3)]">
          {student && targetClass?.students.includes(student)
            ? '目标班已有同名在读学员，请核对是否是同一人。目标班名单与记录将继续保留。'
            : '正式归属按两班各自的课次计算，从最新有录入的课次之后生效。'}
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>取消</Button>
          <Button className="ios-button gap-2" disabled={!canConfirm}
            onClick={() => { if (canConfirm) onConfirm(student, sourceId, target === NONE ? null : target); }}>
            <ArrowRightLeft className="w-4 h-4" />确认转班
          </Button>
        </div>
      </div>
    </>
  );
}
