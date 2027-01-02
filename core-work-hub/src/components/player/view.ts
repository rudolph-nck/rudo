// Player or List: how this person likes My work shown. Kept on this computer only (one key per person); nothing
// about the choice goes to the shared folder.
import { useCallback, useEffect, useState } from 'react';
import { parseWorkView, workViewKey, type WorkView } from '../../model/listview';

function load(me: string): WorkView {
  try { return parseWorkView(localStorage.getItem(workViewKey(me))); } catch { return 'player'; }
}

export function useWorkView(me: string): [WorkView, (v: WorkView) => void] {
  const [view, setView] = useState<WorkView>(() => load(me));
  useEffect(() => { setView(load(me)); }, [me]);
  const set = useCallback((v: WorkView) => {
    setView(v);
    try { localStorage.setItem(workViewKey(me), v); } catch { /* storage is closed to us: the choice lasts for this visit */ }
  }, [me]);
  return [view, set];
}
