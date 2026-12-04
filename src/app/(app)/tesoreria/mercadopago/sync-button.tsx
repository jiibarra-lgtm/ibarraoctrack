"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { syncMp } from "./actions";

/** Trae de Mercado Pago; si quedó a medias (mucho historial), sigue solo hasta terminar. */
export function SyncMpButton({ auto }: { auto: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const run = React.useCallback(async (quiet: boolean) => {
    setBusy(true);
    let added = 0;
    for (let i = 0; i < 15; i++) {
      const r = await syncMp();
      if (!r.ok) { toast.error(r.error, { duration: 20000 }); break; }
      added += r.added;
      router.refresh();
      if (r.complete) break;
    }
    setBusy(false);
    if (!quiet) toast.success(added ? `${added} movimientos actualizados` : "Mercado Pago al día");
  }, [router]);
  const done = React.useRef(false);
  React.useEffect(() => {
    if (!auto || done.current) return;
    done.current = true;
    void run(true);
  }, [auto, run]);
  return <Button size="sm" variant="secondary" loading={busy} onClick={() => run(false)}>{!busy && <RefreshCw />} Actualizar</Button>;
}
