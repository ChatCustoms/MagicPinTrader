// POST /api/research/tasks/[id]/requeue (admins only): puts a task that
// failed too many times (PARKED) back in the queue, due now

import { NextResponse } from 'next/server';
import { logError } from '@/lib/log';
import { requireResearchAdmin } from '@/lib/research-admin';
import { requeueParkedTask } from '@/lib/research/tasks';

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { refused } = await requireResearchAdmin();
    if (refused) return refused;
    const { id } = await params;
    if (!(await requeueParkedTask(id))) {
      return NextResponse.json({ error: 'No parked task with that id' }, { status: 404 });
    }
    return NextResponse.json({ id, status: 'QUEUED' });
  } catch (error) {
    logError('Requeueing a research task failed', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
