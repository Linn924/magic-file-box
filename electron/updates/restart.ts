import { randomUUID } from 'node:crypto';
interface Participant {
  id: number;
  send: (channel: string, token: string) => void;
}
/** Freeze and acknowledge every preview before allowing the installer to quit. */
export class RestartCoordinator {
  private current: { token: string; peers: Participant[]; waiting: Set<number>; done: () => void } | undefined;
  constructor(
    private readonly peers: () => Participant[],
    private readonly busy: () => boolean,
    private readonly confirm: () => Promise<boolean>,
    private readonly timeout = 8000,
  ) {}
  acknowledge(id: number, token: unknown) {
    const pending = this.current;
    if (!pending || token !== pending.token || !pending.waiting.delete(id)) return;
    if (!pending.waiting.size) pending.done();
  }
  private samePeers() {
    const a = this.current?.peers
        .map((p) => p.id)
        .sort()
        .join(','),
      b = this.peers()
        .map((p) => p.id)
        .sort()
        .join(',');
    return a === b;
  }
  async prepare() {
    if (this.current) throw Error('正在确认更新，请稍候。');
    if (this.busy()) throw Error('正在打开、移动文件或准备打印，请等待当前任务结束后再更新。');
    const peers = this.peers().map((p) => ({ ...p })),
      token = randomUUID();
    if (!peers.length) throw Error('没有可确认更新的窗口，请稍后重试。');
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('有窗口未响应，已取消重启；请稍后重试。')), this.timeout);
        this.current = {
          token,
          peers,
          waiting: new Set(peers.map((p) => p.id)),
          done: () => {
            clearTimeout(timer);
            resolve();
          },
        };
        for (const p of peers) {
          try {
            p.send('updates:prepare', token);
          } catch {
            clearTimeout(timer);
            reject(Error('窗口已关闭，已取消重启。'));
            break;
          }
        }
      });
      if (this.busy()) throw Error('正在打开、移动文件或准备打印，请等待当前任务结束后再更新。');
      if (!this.samePeers()) throw Error('窗口状态已改变，已取消重启；请重新确认。');
      if (!(await this.confirm())) {
        this.resume();
        return false;
      }
      if (this.busy() || !this.samePeers()) throw Error('内容或窗口状态已改变，已取消重启；请重新确认。');
      return true;
    } catch (error) {
      this.resume();
      throw error;
    }
  }
  resume() {
    const p = this.current;
    this.current = undefined;
    if (p)
      for (const peer of p.peers)
        try {
          peer.send('updates:resume', p.token);
        } catch {}
  }
}
