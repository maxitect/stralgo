import { useCallback, useEffect, useRef, useState } from 'react';
import { getJson } from './api';

/**
 * One read of the API, with `reload` to read it again after a write or a failure, which says whether it could. An
 * answer that comes after the path has changed is dropped, and the data of another path is never returned.
 */
export function useLoad<T>(path: string) {
  const [state, setState] = useState<{ path: string; data?: T; failed?: boolean }>({ path });
  const latest = useRef(path);
  const reload = useCallback(
    () =>
      getJson<T>(path).then(
        (data) => {
          if (latest.current === path) setState({ path, data });
          return true;
        },
        () => {
          if (latest.current === path) setState((last) => ({ ...(last.path === path && last), path, failed: true }));
          return false;
        },
      ),
    [path],
  );
  useEffect(() => {
    latest.current = path;
    void reload();
  }, [path, reload]);
  const { data, failed } = state.path === path ? state : {};
  return { data, failed, reload };
}
