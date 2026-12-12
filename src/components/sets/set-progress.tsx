// "12 of 20 owned" with a bar. Turns green with a tick when complete.

import { CheckCircle2 } from 'lucide-react';
import { cn } from '@/lib/utils';

export function SetProgress({ owned, total, className }: { owned: number; total: number; className?: string }) {
  const complete = total > 0 && owned >= total;
  const percent = total > 0 ? Math.min(100, Math.round((owned / total) * 100)) : 0;
  return (
    <div className={cn('space-y-1', className)}>
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span className={cn(complete && 'flex items-center gap-1 font-medium text-green-600 dark:text-green-400')}>
          {complete && <CheckCircle2 className="h-3.5 w-3.5" />}
          {complete ? 'Complete' : `${owned} of ${total} owned`}
        </span>
        <span>{percent}%</span>
      </div>
      <div
        className="h-2 w-full overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={owned}
        aria-label={`${owned} of ${total} pins owned`}
      >
        <div
          className={cn('h-full rounded-full transition-all', complete ? 'bg-green-500' : 'bg-magic-gold')}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}
