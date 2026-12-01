import { isTauri } from '@tauri-apps/api/core';
import type { Update } from '@tauri-apps/plugin-updater';
import { useCallback, useEffect, useRef, useState } from 'react';

type Phase = 'idle' | 'available' | 'deferred' | 'downloading' | 'preparing' | 'installing' | 'restarting'
  | 'check-error' | 'download-error' | 'install-error' | 'restart-error';

export function useDesktopUpdate(canInstall: () => boolean, prepareInstall: (target: string) => Promise<boolean>, releaseInstall: () => void) {
  const enabled = isTauri();
  const [phase, setPhase] = useState<Phase>('idle');
  const [version, setVersion] = useState('');
  const active = useRef(false);
  const busy = useRef(false);
  const checkAgain = useRef(false);
  const pending = useRef<Update | null>(null);
  const downloaded = useRef(false);
  const installed = useRef(false);

  const close = useCallback(() => {
    const update = pending.current;
    pending.current = null;
    downloaded.current = false;
    void update?.close().catch(() => undefined);
  }, []);

  const check = useCallback(async (refresh = false): Promise<void> => {
    if (!enabled || !active.current || installed.current) return;
    if (busy.current) {
      checkAgain.current ||= refresh;
      return;
    }
    if (pending.current && !refresh) return;
    close();
    busy.current = true;
    setPhase('idle');
    try {
      const { check: checkFeed } = await import('@tauri-apps/plugin-updater');
      const update = await checkFeed({ timeout: 15_000 });
      pending.current = update;
      if (active.current && update) {
        setVersion(update.version);
        setPhase('available');
      }
    } catch {
      if (active.current) setPhase('check-error');
    } finally {
      busy.current = false;
      const queued = checkAgain.current;
      checkAgain.current = false;
      if (!active.current) close();
      else if (queued) void check(true);
    }
  }, [close, enabled]);

  useEffect(() => {
    active.current = true;
    void check();
    return () => {
      active.current = false;
      if (!busy.current) close();
    };
  }, [check, close]);

  async function apply() {
    const update = pending.current;
    if (!update || busy.current || !canInstall()) return;
    busy.current = true;
    try {
      if (!downloaded.current) {
        setPhase('downloading');
        await update.download(undefined, { timeout: 120_000 });
        downloaded.current = true;
      }
      const { relaunch } = await import('@tauri-apps/plugin-process');
      if (!active.current || checkAgain.current) return;
      if (!canInstall()) {
        setPhase('deferred');
        return;
      }
      setPhase('preparing');
      if (!await prepareInstall(update.version)) {
        if (active.current) setPhase('deferred');
        return;
      }
      if (!active.current || checkAgain.current) {
        releaseInstall();
        return;
      }
      try {
        if (!installed.current) {
          setPhase('installing');
          // NSIS exits and restarts the app. AppImage needs an explicit relaunch.
          await update.install();
          installed.current = true;
        }
        setPhase('restarting');
        await relaunch();
      } catch (error) {
        releaseInstall();
        throw error;
      }
    } catch {
      if (active.current) setPhase(installed.current ? 'restart-error' : downloaded.current ? 'install-error' : 'download-error');
    } finally {
      busy.current = false;
      if (!active.current) close();
      else if (checkAgain.current) {
        checkAgain.current = false;
        void check(true);
      }
    }
  }

  return { enabled, phase, version, check, apply };
}

export function DesktopUpdateNotice({ update, canInstall }: { update: ReturnType<typeof useDesktopUpdate>; canInstall: boolean }) {
  const { phase, version } = update;
  if (phase === 'idle') return null;
  const progress = phase === 'downloading' || phase === 'preparing' || phase === 'installing' || phase === 'restarting';
  const message = {
    available: `Có bản desktop ${version}.`,
    deferred: `Đã tải bản ${version}. Bạn có thể cài khi trở về sảnh hoặc phòng chờ.`,
    downloading: `Đang tải bản ${version}…`,
    preparing: 'Đang xác nhận với máy chủ…',
    installing: `Đang cài bản ${version}…`,
    restarting: 'Đang khởi động lại…',
    'check-error': 'Chưa kiểm tra được bản cập nhật. Hãy kiểm tra kết nối rồi thử lại.',
    'download-error': 'Chưa tải được bản cập nhật. Hãy kiểm tra lại để lấy bản mới nhất.',
    'install-error': 'Chưa cài được bản cập nhật. Hãy thử lại.',
    'restart-error': 'Đã cài bản cập nhật. Hãy thử khởi động lại.',
  }[phase];
  const refresh = phase === 'check-error' || phase === 'download-error';
  const label = refresh ? 'Kiểm tra lại'
    : phase === 'install-error' ? 'Thử cài lại' : phase === 'restart-error' ? 'Khởi động lại' : 'Cập nhật và khởi động lại';

  return <aside className="desktop-update mx-4 flex flex-wrap items-center justify-between gap-3 border border-amber-900 bg-stone-900 px-4 py-3 text-sm" aria-label="Cập nhật desktop">
    <p role="status">{message}</p>
    {!progress && <button className="western-button" type="button" disabled={!refresh && !canInstall}
      onClick={() => void (refresh ? update.check(true) : update.apply())}>{label}</button>}
  </aside>;
}
