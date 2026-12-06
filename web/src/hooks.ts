import { App } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';

/** 加载数据：返回数据、加载状态和重新加载方法；依赖变化时自动重新请求，旧请求的结果会被丢弃 */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error>();
  const seq = useRef(0);
  const load = useCallback(async () => {
    const my = ++seq.current;
    setLoading(true);
    try {
      const d = await fn();
      if (my === seq.current) {
        setData(d);
        setError(undefined);
      }
    } catch (e) {
      if (my === seq.current) setError(e as Error);
    } finally {
      if (my === seq.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    void load();
  }, [load]);
  return { data, loading, error, reload: load, setData };
}

/** 执行一个操作：成功时提示，失败时把后端返回的原因显示出来 */
export function useAction() {
  const { message } = App.useApp();
  return useCallback(
    async <T,>(p: Promise<T>, ok?: string): Promise<T | undefined> => {
      try {
        const r = await p;
        if (ok) message.success(ok);
        return r;
      } catch (e) {
        message.error((e as Error).message);
        return undefined;
      }
    },
    [message],
  );
}
