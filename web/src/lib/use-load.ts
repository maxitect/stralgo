import { useCallback, useEffect, useState } from 'react';
import { getJson } from './api';

/** One read of the API, with `reload` to read it again after a write or a failure. */
export function useLoad<T>(path: string) {
  const [state, setState] = useState<{ data?: T; failed?: boolean }>({});
  const reload = useCallback(
    () =>
      getJson<T>(path).then(
        (data) => setState({ data }),
        () => setState((last) => ({ ...last, failed: true })),
      ),
    [path],
  );
  useEffect(() => void reload(), [reload]);
  return { ...state, reload };
}
