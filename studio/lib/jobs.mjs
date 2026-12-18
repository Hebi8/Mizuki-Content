export class BackgroundJobManager {
  constructor() {
    this.jobs = new Map();
    this.order = [];
    this.counter = 0;
    this.activeChain = Promise.resolve();
    this.controllers = new Map();
    this.closing = false;
  }

  listJobs(limit = 20) {
    return this.order
      .slice(-limit)
      .reverse()
      .map((id) => this.jobs.get(id))
      .filter(Boolean);
  }

  getJob(id) {
    return this.jobs.get(id) || null;
  }

  enqueue({ type, title, task }) {
    if (this.closing) {
      const err = new Error('Studio 服务正在关闭，不再接受新后台任务。');
      err.statusCode = 503;
      throw err;
    }

    this.counter += 1;
    const id = `job_${Date.now()}_${this.counter}`;
    const controller = new AbortController();
    this.controllers.set(id, controller);

    const job = {
      id,
      type,
      title,
      status: 'queued',
      createdAt: new Date().toISOString(),
      startedAt: null,
      finishedAt: null,
      logs: [],
      result: null,
      error: null,
    };

    this.jobs.set(id, job);
    this.order.push(id);
    if (this.order.length > 50) {
      const oldest = this.order.shift();
      this.jobs.delete(oldest);
      this.controllers.delete(oldest);
    }

    const appendLog = (message) => {
      const line = String(message || '').trim();
      if (!line) return;
      job.logs.push(`[${new Date().toISOString().slice(11, 19)}] ${line}`);
      if (job.logs.length > 400) {
        job.logs.splice(0, job.logs.length - 400);
      }
    };

    this.activeChain = this.activeChain
      .catch(() => {})
      .then(async () => {
        if (controller.signal.aborted) {
          job.status = 'failed';
          job.error =
            controller.signal.reason?.message || '任务在启动前因服务关闭而取消';
          job.finishedAt = new Date().toISOString();
          appendLog(`取消: ${job.error}`);
          this.controllers.delete(id);
          return;
        }

        job.status = 'running';
        job.startedAt = new Date().toISOString();
        appendLog(`开始任务: ${title}`);
        try {
          // Await actual task completion (including subprocess exit & rollback cleanup)
          const res = await task({ onLog: appendLog, signal: controller.signal });
          job.result = res ?? null;
          job.status = 'succeeded';
          job.finishedAt = new Date().toISOString();
          appendLog('任务完成');
        } catch (error) {
          job.error = error?.message || String(error);
          job.status = 'failed';
          job.finishedAt = new Date().toISOString();
          appendLog(`失败: ${job.error}`);
        } finally {
          this.controllers.delete(id);
        }
      });

    return job;
  }

  async shutdown() {
    this.closing = true;
    const abortReason = new Error('Studio 服务关闭，已中止运行中的后台任务');
    for (const controller of this.controllers.values()) {
      if (!controller.signal.aborted) {
        controller.abort(abortReason);
      }
    }
    await this.activeChain.catch(() => {});
  }
}
