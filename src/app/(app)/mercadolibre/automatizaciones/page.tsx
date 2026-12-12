import type { Metadata } from "next";
import Link from "next/link";
import { Card, CardBody, CardHeader, PageHeader } from "@/components/ui/primitives";
import { mlPage } from "@/lib/ml/page";
import { BlockBuyerButton, GoalsForm, HoursForm, SettingToggle, TemplateForm, VacationButton } from "../pro-ui";
import { NotConnected, ago } from "../pro-shared";
import { msgPrefs } from "@/lib/ml/messages";
import { MsgSettings } from "./msg-settings";

export const metadata: Metadata = { title: "Mercado Libre · Automatizaciones" };
export const dynamic = "force-dynamic";

const DEFAULT_TEMPLATE = `{titulo}

✔ Producto nuevo, original y con garantía.
✔ Emitimos factura A y B.
✔ Despachamos en el día comprando antes de las 13 hs (días hábiles).

📦 QUÉ INCLUYE
-

📐 CARACTERÍSTICAS
-

🏢 VENTAS MAYORISTAS
Consultanos por cantidades: tenemos precio especial.

Ibarra Insumos`;

export default async function MlAutomations() {
  const { sb, org, ml, edit } = await mlPage();
  if (!ml) return (<><PageHeader title="Automatizaciones" /><NotConnected /></>);
  const [settingsQ, blockedQ, rulesQ, logQ] = await Promise.all([
    sb.from("ml_settings").select("*").eq("org_id", org).maybeSingle(),
    sb.from("ml_blocked_buyers").select("*").eq("org_id", org).order("created_at", { ascending: false }),
    sb.from("ml_auto_answers").select("id, active").eq("org_id", org),
    sb.from("ml_msg_log").select("kind, ref, state, title, counterpart, sent, last_sent_at, invoice, last_error, updated_at").eq("org_id", org).order("updated_at", { ascending: false }).limit(30),
  ]);
  const log = (logQ.data ?? []) as { kind: string; ref: string; state: string; title: string | null; counterpart: string | null; sent: number; last_sent_at: string | null; invoice: { letter?: string | null; source?: string } | null; last_error: string | null; updated_at: string }[];
  const STATE: Record<string, string> = { pedida: "Factura pedida", recordada: "Recordatorio enviado", recibida: "Factura recibida ✔", no_es_a: "Llegó B/C (no se pudo avisar)", no_es_a_avisada: "Llegó B/C: se le pidió rehacerla", error: "No se pudo enviar", cerrada: "Cerrada (30 días)", enviado: "Enviado", pendiente: "Pendiente" };
  const KIND: Record<string, string> = { compra_factura: "Compra", venta_mensaje: "Venta", venta_fuera_horario: "Fuera de horario" };
  const s = settingsQ.data;
  if (!s) return (
    <><PageHeader title="Automatizaciones" />
      <Card><CardBody className="text-sm text-fg-muted">Falta activar la base de datos de esta sección (la actualización de Supabase pendiente). Apenas se aplique, aparecen acá los ajustes.</CardBody></Card></>
  );
  const activeRules = (rulesQ.data ?? []).filter((r) => r.active).length;

  return (
    <>
      <PageHeader title="Automatizaciones" description="Lo que la app hace sola cada 10 minutos con tu cuenta de Mercado Libre." />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Automático" />
          <CardBody className="divide-y divide-border">
            <SettingToggle field="auto_answers" value={s.auto_answers} label="Responder preguntas automáticamente" hint={`${activeRules} respuestas activas + mensaje fuera de horario. Editalas en Preguntas › Respuestas automáticas.`} />
            <SettingToggle field="repricing" value={s.repricing} label="Precio automático" hint="Aplica las reglas de Precios › Precio automático." />
          </CardBody>
          <CardHeader title="Avisos al celular" description="Notificaciones push (activá las notificaciones en este dispositivo desde Configuración)." />
          <CardBody className="divide-y divide-border">
            <SettingToggle field="push_sales" value={s.push_sales} label="Cada venta nueva" />
            <SettingToggle field="push_questions" value={s.push_questions} label="Cada pregunta nueva" />
            <SettingToggle field="push_claims" value={s.push_claims} label="Reclamos, bajas de publicaciones y cambios de la competencia" />
          </CardBody>
        </Card>

        <div className="space-y-5">
          <Card>
            <CardHeader title="Modo vacaciones" description="Pausa todas las publicaciones activas y al volver reactiva exactamente esas." />
            <CardBody className="space-y-2">
              {s.vacation && <p className="text-sm">Estás de vacaciones: {s.vacation_items.length} publicaciones pausadas.</p>}
              {edit && <VacationButton on={s.vacation} />}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Horario de atención" description="Fuera de este horario, si las respuestas automáticas están activas, se contesta con este mensaje." />
            <CardBody>{edit ? <HoursForm from={s.hours_from} to={s.hours_to} days={s.work_days} offAnswer={s.off_hours_answer ?? ""} /> : <p className="text-sm">{s.hours_from} a {s.hours_to} hs</p>}</CardBody>
          </Card>
        </div>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <Card id="metas">
          <CardHeader title="Metas del mes" description="Las ves en el Resumen con el avance día a día." />
          <CardBody>{edit && <GoalsForm sales={s.goal_sales} units={s.goal_units} profit={s.goal_profit} />}</CardBody>
        </Card>
        <Card>
          <CardHeader title={`Compradores bloqueados · ${(blockedQ.data ?? []).length}`} description="No te pueden comprar ni preguntar. Se bloquea desde Preguntas." />
          {(blockedQ.data ?? []).length === 0 ? <CardBody className="text-sm text-fg-muted">Nadie bloqueado.</CardBody> : (
            <ul className="divide-y divide-border text-sm">
              {(blockedQ.data ?? []).map((b) => (
                <li key={b.user_id} className="flex items-center justify-between px-5 py-2">
                  <span>{b.nickname ?? b.user_id} <span className="text-xs text-fg-subtle">· {ago(b.created_at)}{b.reason ? ` · ${b.reason}` : ""}</span></span>
                  {edit && <BlockBuyerButton userId={b.user_id} blocked />}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <Card id="mensajes">
          <CardHeader title="Mensajes automáticos" description="Factura A en tus compras y mensajes a tus compradores." />
          <CardBody><MsgSettings initial={msgPrefs((s as { msg_prefs?: unknown }).msg_prefs)} canEdit={edit} /></CardBody>
        </Card>
        <Card>
          <CardHeader title="Últimos mensajes automáticos" description="Qué mandó la app y cómo quedó cada compra o venta." />
          {log.length === 0 ? <CardBody className="text-sm text-fg-muted">Todavía no se mandó nada. Arranca con la próxima compra o venta después de activarlo.</CardBody> : (
            <ul className="divide-y divide-border text-sm">
              {log.map((l) => (
                <li key={`${l.kind}${l.ref}`} className="px-5 py-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <span className="min-w-0"><span className="text-xs text-fg-subtle">{KIND[l.kind] ?? l.kind} · {l.counterpart ?? l.ref}</span><span className="block truncate">{l.title ?? `Pack ${l.ref}`}</span></span>
                    <span className={`shrink-0 text-xs font-semibold ${l.state === "recibida" || l.state === "enviado" ? "text-accent" : l.state.startsWith("error") || l.state.startsWith("no_es_a") ? "text-danger" : "text-fg-muted"}`}>{STATE[l.state] ?? l.state}</span>
                  </div>
                  <p className="text-xs text-fg-subtle">{l.sent} mensaje{l.sent === 1 ? "" : "s"}{l.last_sent_at ? ` · último ${ago(l.last_sent_at)}` : ""}{l.invoice ? ` · factura ${l.invoice.letter ?? ""} (${l.invoice.source === "mensaje" ? "por mensaje" : "en ML"})` : ""}{l.last_error ? ` · ${l.last_error}` : ""}</p>
                  {l.invoice && l.kind === "compra_factura" && <a href={`/api/ml/compras/factura?pack=${l.ref}`} target="_blank" rel="noreferrer" className="text-xs font-medium text-brand hover:underline">Ver factura</a>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card className="mt-5">
        <CardHeader title="Plantilla de descripción" description="Se usa al crear publicaciones nuevas (botón “Usar mi plantilla” en Publicar)." />
        <CardBody>{edit && <TemplateForm value={s.desc_template ?? DEFAULT_TEMPLATE} />}</CardBody>
      </Card>
      <p className="mt-4 text-xs text-fg-subtle">Los datos de tus compras en Mercado Libre se guardan solo de las últimas 100. <Link href="/mercadolibre/compras" className="underline">Ver compras</Link></p>
    </>
  );
}
