"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { FileUp, ImageIcon, Camera, Sparkles, ShieldCheck, Calculator, AlertTriangle, FolderUp, ClipboardPaste } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/primitives";
import { sha256Hex, uploadPrivate, validateFile } from "@/lib/upload";
import { cn } from "@/lib/utils";
import { checkDuplicate, registerImport } from "./actions";
import { BatchList, filesFromDrop, onlyOrders, useBatchImport } from "./batch";

type Dup = NonNullable<Awaited<ReturnType<typeof checkDuplicate>>>;

export function Uploader({ orgId, aiEnabled }: { orgId: string; aiEnabled: boolean }) {
  const router = useRouter();
  const fileInput = React.useRef<HTMLInputElement>(null);
  const camInput = React.useRef<HTMLInputElement>(null);
  const [drag, setDrag] = React.useState(false);
  const [stage, setStage] = React.useState<null | "hash" | "upload" | "register">(null);
  const [dup, setDup] = React.useState<Dup | null>(null);
  const folderInput = React.useRef<HTMLInputElement>(null);
  const batch = useBatchImport(orgId);

  // Varios archivos o una carpeta: se importan todos seguidos sin salir de esta pantalla
  const many = async (files: File[]) => {
    const list = onlyOrders(files);
    if (!list.length) return toast.error("No encontré PDF ni imágenes en lo que elegiste.");
    if (list.length === 1 && files.length === 1) return handle(list[0]);
    const n = await batch.start(list);
    toast.success(`Terminé con ${n} archivos`);
  };

  const handle = async (file: File | undefined) => {
    if (!file) return;
    setDup(null);
    const invalid = validateFile(file);
    if (invalid) return toast.error(invalid);
    try {
      setStage("hash");
      const hash = await sha256Hex(file);
      const existing = await checkDuplicate(hash);
      if (existing) {
        setDup(existing);
        setStage(null);
        return;
      }
      setStage("upload");
      const up = await uploadPrivate(file, orgId, "importaciones");
      setStage("register");
      const res = await registerImport({ storagePath: up.path, title: up.title, mimeType: up.mimeType as never, size: up.size, sha256: up.sha256 });
      if (!res.ok) throw new Error(res.error);
      router.push(`/ordenes/importar/${res.jobId}`);
    } catch (e) {
      toast.error((e as Error).message);
      setStage(null);
    }
  };

  // Texto copiado de BAC ("Ver documento contractual" → Ctrl+A, Ctrl+C): se guarda como .txt y se lee igual que un PDF
  const [pasted, setPasted] = React.useState("");
  const fromText = async (raw: string) => {
    const at = raw.search(/Datos de la Orden de compra/i);
    const text = (at >= 0 ? raw.slice(at) : raw).trim();
    const oc = text.match(/\b\d{2,5}-\d{3,6}-OC\d{2}\b/i)?.[0];
    if (!oc || text.length < 300) return toast.error("No parece el documento contractual de BAC: abrí la OC en BAC, apretá Ctrl+A y Ctrl+C, y pegalo acá.");
    setPasted("");
    const file = new File(["\uFEFF" + text], `${oc.toUpperCase()}.txt`, { type: "text/plain" });
    await batch.start([file]);
  };

  const busy = stage !== null || batch.running;
  const stageLabel = { hash: "Verificando duplicados…", upload: "Subiendo de forma privada…", register: "Preparando la lectura…" };

  return (
    <div className="flex flex-col gap-4">
      <Card
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={async (e) => { e.preventDefault(); setDrag(false); void many(await filesFromDrop(e.dataTransfer)); }}
        className={cn("border-2 border-dashed transition-colors", drag ? "border-primary bg-info-soft/60" : "border-border-strong/70")}
      >
        <CardBody className="flex flex-col items-center px-6 py-12 text-center sm:py-16">
          <div className="mb-4 grid size-12 place-items-center rounded-xl bg-primary/10 text-primary"><FileUp className="size-6" /></div>
          <p className="text-base font-medium">{stage ? stageLabel[stage] : batch.running ? "Importando las órdenes…" : "Arrastrá los PDF o la carpeta con las órdenes"}</p>
          <p className="mt-1 max-w-md text-sm text-fg-muted">
            PNG, JPG o PDF de la pantalla <span className="font-medium text-fg">“Ver documento contractual”</span> de BAC. Podés subir varios o una carpeta entera: las repetidas se saltean. Máximo 25 MB c/u.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            <Button onClick={() => fileInput.current?.click()} loading={busy}><ImageIcon /> Elegir archivos</Button>
            <Button variant="secondary" className="max-sm:hidden" onClick={() => folderInput.current?.click()} disabled={busy}><FolderUp /> Elegir carpeta</Button>
            <Button variant="secondary" className="sm:hidden" onClick={() => camInput.current?.click()} disabled={busy}><Camera /> Sacar foto</Button>
          </div>
          <input ref={fileInput} type="file" hidden multiple accept="application/pdf,image/png,image/jpeg,image/webp" onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; void many(f); }} />
          <input ref={folderInput} type="file" hidden multiple {...{ webkitdirectory: "", directory: "" }} onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; void many(f); }} />
          <input ref={camInput} type="file" hidden accept="image/*" capture="environment" onChange={(e) => { handle(e.target.files?.[0]); e.target.value = ""; }} />
        </CardBody>
      </Card>

      <Card>
        <CardBody className="space-y-2">
          <p className="flex items-center gap-2 text-sm font-medium"><ClipboardPaste className="size-4 text-fg-muted" /> Pegar desde BAC <span className="font-normal text-fg-subtle">· sin imprimir PDF</span></p>
          <p className="text-xs text-fg-muted">En BAC abrí la orden (“Ver documento contractual”), apretá <b>Ctrl+A</b> y <b>Ctrl+C</b>, y pegala acá con <b>Ctrl+V</b>. Se carga sola; podés pegar una atrás de otra.</p>
          <textarea
            aria-label="Pegar el documento contractual de BAC"
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            onPaste={(e) => { const t = e.clipboardData.getData("text"); if (t) { e.preventDefault(); void fromText(t); } }}
            rows={3}
            placeholder="Pegá acá el documento contractual de BAC…"
            className="w-full resize-y rounded-lg border border-card-border bg-field p-3 text-sm"
          />
          {pasted.trim() && <Button size="sm" onClick={() => void fromText(pasted)}>Importar texto</Button>}
        </CardBody>
      </Card>

      <BatchList items={batch.items} running={batch.running} />

      {dup && (
        <Card className="border-warn/50 bg-warn-soft/50">
          <CardBody className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="flex items-start gap-2 text-sm">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warn" />
              <span>Este archivo ya se subió como <span className="font-medium">“{dup.title}”</span>. No se duplicó.</span>
            </p>
            <div className="flex gap-2">
              {dup.purchaseOrderId && <Button asChild size="sm"><Link href={`/ordenes/${dup.purchaseOrderId}`}>Ver orden</Link></Button>}
              {!dup.purchaseOrderId && dup.jobId && <Button asChild size="sm" variant="secondary"><Link href={`/ordenes/importar/${dup.jobId}`}>Ver importación</Link></Button>}
            </div>
          </CardBody>
        </Card>
      )}

      {!aiEnabled && (
        <Card className="border-border bg-surface-2/50">
          <CardBody className="flex items-start gap-3 text-sm">
            <Sparkles className="mt-0.5 size-4 shrink-0 text-fg-muted" />
            <p className="text-fg-muted">
              Los PDF con texto se leen automáticamente. Para leer <span className="font-medium text-fg">capturas de pantalla y escaneos</span> configurá
              {" "}<code className="rounded bg-surface px-1 font-mono text-xs">ANTHROPIC_API_KEY</code> en Vercel. Sin eso podés subir la imagen igual y completar los datos mirándola al lado.
            </p>
          </CardBody>
        </Card>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        {[
          [ShieldCheck, "Privado y sin duplicados", "Se guarda el original, se calcula su huella SHA-256 y se detectan OC repetidas."],
          [Calculator, "Cuentas verificadas", "Cantidad × precio, suma de renglones y neto se controlan con decimales exactos."],
          [ScanIcon, "Vos confirmás", "Lo dudoso queda en amarillo. Nada se guarda sin tu revisión."],
        ].map(([Icon, t, d]) => {
          const I = Icon as React.ElementType;
          return (
            <div key={t as string} className="rounded-lg border border-border bg-surface p-4">
              <I className="size-4 text-primary" />
              <p className="mt-2 text-sm font-medium">{t as string}</p>
              <p className="mt-1 text-xs text-fg-muted">{d as string}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ScanIcon(props: React.SVGProps<SVGSVGElement>) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" {...props}><path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2" /><path d="m8 12 3 3 5-6" /></svg>;
}
