// 听到：等邮件确认登录（页面级，登录面板关掉、重绘、重载都接着等）+ 安卓借「寻到」登录。
// 等待逻辑是全系列共用的 shared/email-login，这里只接听到的会话和登录面板。
import { getNativeHost, isNativeShell } from './native-bridge.ts';
import { askbibleHandoffUrl, createEmailLoginWait, type PendingEmailLogin } from './shared/email-login/email-login.ts';
import type { SyncClient } from './sync.ts';

const wait = createEmailLoginWait('tingdao.pending-email-login.v1');

export const pendingEmailLogin = (): PendingEmailLogin | null => wait.pending();

const setText = (id: string, text: string): void => {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
};

/** 面板开着就把配对数字画上去；换邮箱重发时也走这里 */
function paintPick(): void {
  const box = document.getElementById('login-pick');
  if (!box) return;
  const p = wait.pending();
  box.hidden = !p;
  const num = box.querySelector('.login-pick-num');
  if (num) num.textContent = p ? String(p.pick) : '';
}

export function beginEmailLogin(sync: SyncClient, p: Omit<PendingEmailLogin, 'expiresAt'>): void {
  wait.save(p);
  resumeEmailLogin(sync);
  paintPick();
}

/** 启动时也调：上次发了邮件、App 却被系统收掉，回来接着等 */
export function resumeEmailLogin(sync: SyncClient): void {
  if (sync.user) wait.clear();
  if (!wait.pending()) return;
  wait.watch<null>({
    // 会话由 pollEmailLink 存好并通知界面（onUserChange 会收起登录面板）
    poll: async (id) => {
      const r = await sync.pollEmailLink(id);
      return r === 'ok' ? { status: 'ok', session: null } : { status: r };
    },
    onSession: () => {},
    onExpired: () => {
      paintPick();
      setText('login-status', '确认链接已失效，请重新发送');
    },
  });
}

/** 登录面板打开时调：还在等的那次接着显示配对数字 */
export function restoreLoginSheet(): void {
  const p = wait.pending();
  if (!p) return;
  const input = document.getElementById('login-email') as HTMLInputElement | null;
  if (input) input.value = p.email;
  setText('login-status', `登录邮件已发到 ${p.email}`);
  paintPick();
}

/** 安卓 App 之间不能直接共用登录：寻到登录着就点一下借过来，不用再收邮件（iOS 走共享钥匙串） */
export const canUseAskbibleLogin = (): boolean =>
  isNativeShell() && (getNativeHost()?.platform === 'android' || /Android/i.test(navigator.userAgent));

/** 壳会把站外链接交给系统，系统按已验证链接打开寻到 App */
export function openAskbibleLogin(): void {
  location.href = askbibleHandoffUrl('tingdao');
}
