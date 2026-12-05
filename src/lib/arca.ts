import "server-only";
import https from "node:https";
import { generateKeyPairSync } from "node:crypto";
import forge from "node-forge";

/**
 * ARCA (ex AFIP): pedido de certificado, login WSAA (firma CMS) y web service de facturación WSFEv1.
 * Producción. Los servidores de ARCA usan claves DH chicas: se baja el nivel de seguridad de TLS sólo para ellos.
 */
const WSAA = "https://wsaa.afip.gov.ar/ws/services/LoginCms";
const WSFE = "https://servicios1.afip.gov.ar/wsfev1/service.asmx";
const agent = new https.Agent({ ciphers: "DEFAULT@SECLEVEL=1", keepAlive: false });

export const cleanCuit = (s: string) => s.replace(/\D/g, "");

/** Genera clave privada (queda en el sistema) y el pedido de certificado (.csr) para subir a ARCA. */
export function generateCsr(cuit: string, alias: string, org: string) {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  const key = forge.pki.privateKeyFromPem(privateKey);
  const csr = forge.pki.createCertificationRequest();
  csr.publicKey = forge.pki.setRsaPublicKey(key.n, key.e);
  csr.setSubject([
    { name: "countryName", value: "AR" },
    { name: "organizationName", value: org.normalize("NFD").replace(/[̀-ͯ]/g, "").slice(0, 60) || "Empresa" },
    { name: "commonName", value: alias },
    { type: "2.5.4.5", value: `CUIT ${cleanCuit(cuit)}` },
  ]);
  csr.sign(key, forge.md.sha256.create());
  return { privateKeyPem: forge.pki.privateKeyToPem(key), csrPem: forge.pki.certificationRequestToPem(csr) };
}

/** Valida que el .crt de ARCA corresponda a la clave guardada; devuelve vencimiento y CUIT. */
export function inspectCertificate(certPem: string, privateKeyPem: string) {
  let cert: forge.pki.Certificate;
  try { cert = forge.pki.certificateFromPem(certPem.trim()); } catch { throw new Error("El archivo no es un certificado .crt válido"); }
  const key = forge.pki.privateKeyFromPem(privateKeyPem) as forge.pki.rsa.PrivateKey;
  const pub = cert.publicKey as forge.pki.rsa.PublicKey;
  if (pub.n.compareTo(key.n) !== 0) throw new Error("Este certificado no corresponde al pedido generado en el sistema (¿subiste el de otro alias?)");
  const serial = cert.subject.attributes.find((a) => a.type === "2.5.4.5")?.value as string | undefined;
  return { expiresAt: cert.validity.notAfter.toISOString(), subjectCuit: serial ? cleanCuit(serial) : null };
}

function post(url: string, body: string, action: string, timeoutMs = 25_000, soap12 = false): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method: "POST", agent, timeout: timeoutMs, headers: soap12 ? { "Content-Type": `application/soap+xml; charset=utf-8${action ? `; action="${action}"` : ""}`, "Content-Length": Buffer.byteLength(body) } : { "Content-Type": "text/xml; charset=utf-8", SOAPAction: action, "Content-Length": Buffer.byteLength(body) } }, (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (data += c));
      res.on("end", () => resolve(data));
    });
    req.on("timeout", () => req.destroy(new Error("ARCA no respondió a tiempo")));
    req.on("error", (e) => reject(new Error(`No se pudo conectar con ARCA: ${e.message}`)));
    req.end(body);
  });
}

const tag = (xml: string, name: string) => new RegExp(`<(?:\\w+:)?${name}>([\\s\\S]*?)</(?:\\w+:)?${name}>`).exec(xml)?.[1] ?? null;
const unescapeXml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** Login en WSAA: firma el pedido de acceso (CMS) con el certificado y devuelve token y sign (12 horas). */
export async function wsaaLogin(certPem: string, keyPem: string, service = "wsfe") {
  const now = Date.now();
  const iso = (t: number) => new Date(t).toISOString().replace(/\.\d{3}Z$/, "Z");
  const tra = `<?xml version="1.0" encoding="UTF-8"?><loginTicketRequest version="1.0"><header><uniqueId>${Math.floor(now / 1000)}</uniqueId><generationTime>${iso(now - 10 * 60_000)}</generationTime><expirationTime>${iso(now + 10 * 60_000)}</expirationTime></header><service>${service}</service></loginTicketRequest>`;
  const cert = forge.pki.certificateFromPem(certPem);
  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(tra, "utf8");
  p7.addCertificate(cert);
  p7.addSigner({
    key: forge.pki.privateKeyFromPem(keyPem), certificate: cert, digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      { type: forge.pki.oids.signingTime, value: new Date(now) as unknown as string },
    ],
  });
  p7.sign();
  const cms = forge.util.encode64(forge.asn1.toDer(p7.toAsn1()).getBytes());
  const env = `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:wsaa="http://wsaa.view.sua.dvadac.desein.afip.gov"><soapenv:Header/><soapenv:Body><wsaa:loginCms><wsaa:in0>${cms}</wsaa:in0></wsaa:loginCms></soapenv:Body></soapenv:Envelope>`;
  const res = await post(WSAA, env, "");
  const fault = tag(res, "faultstring");
  if (fault) throw new Error(`ARCA (login): ${unescapeXml(fault)}`);
  const ret = tag(res, "loginCmsReturn");
  if (!ret) throw new Error("ARCA (login) respondió algo inesperado");
  const ta = unescapeXml(ret);
  const token = tag(ta, "token"), sign = tag(ta, "sign"), exp = tag(ta, "expirationTime");
  if (!token || !sign || !exp) throw new Error("ARCA no devolvió el acceso");
  return { token, sign, expiresAt: new Date(exp).toISOString() };
}

export type ArcaAuth = { token: string; sign: string; cuit: string };

async function wsfe(method: string, auth: ArcaAuth, inner: string) {
  const env = `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ar="http://ar.gov.afip.dif.FEV1/"><soap:Body><ar:${method}><ar:Auth><ar:Token>${auth.token}</ar:Token><ar:Sign>${auth.sign}</ar:Sign><ar:Cuit>${auth.cuit}</ar:Cuit></ar:Auth>${inner}</ar:${method}></soap:Body></soap:Envelope>`;
  const res = await post(WSFE, env, `http://ar.gov.afip.dif.FEV1/${method}`);
  const fault = tag(res, "faultstring");
  if (fault) throw new Error(`ARCA: ${unescapeXml(fault)}`);
  const errs = [...res.matchAll(/<Err>\s*<Code>(\d+)<\/Code>\s*<Msg>([\s\S]*?)<\/Msg>\s*<\/Err>/g)].map((m) => `${m[1]}: ${unescapeXml(m[2])}`);
  return { xml: res, errors: errs };
}

/** Número del último comprobante autorizado (A=1, B=6, C=11) en un punto de venta. */
export async function lastVoucher(auth: ArcaAuth, pointOfSale: number, voucherType: number) {
  const r = await wsfe("FECompUltimoAutorizado", auth, `<ar:PtoVta>${pointOfSale}</ar:PtoVta><ar:CbteTipo>${voucherType}</ar:CbteTipo>`);
  if (r.errors.length) throw new Error(`ARCA: ${r.errors.join(" · ")}`);
  return Number(tag(r.xml, "CbteNro") ?? 0);
}

/** Puntos de venta habilitados para web service (FEParamGetPtosVenta). Los de "Factura en línea" no aparecen. */
export async function wsPointsOfSale(auth: ArcaAuth) {
  const r = await wsfe("FEParamGetPtosVenta", auth, "");
  return [...r.xml.matchAll(/<PtoVenta>([\s\S]*?)<\/PtoVenta>/g)].map((m) => ({
    number: Number(tag(m[1], "Nro") ?? 0), type: tag(m[1], "EmisionTipo") ?? "", blocked: tag(m[1], "Bloqueado") === "S", until: tag(m[1], "FchBaja"),
  })).filter((p) => p.number > 0);
}

const n2 = (n: number) => (Math.round(n * 100) / 100).toFixed(2);

export type CaeRequest = {
  pointOfSale: number; type: number; number: number; date: string; // AAAA-MM-DD
  docType: number; docNumber: string; ivaCondition: number;
  net: number; vatTotal: number; total: number; vat: { id: number; base: number; amount: number }[];
  associated?: { type: number; pointOfSale: number; number: number; cuit: string; date: string } | null;
  /** 1 productos, 2 servicios, 3 ambos. Con 2 o 3 van período y vencimiento de pago. */
  concept?: 1 | 2 | 3; service?: { from: string; to: string; due: string } | null;
};

/** Pide el CAE (FECAESolicitar). Concepto 1 = productos. Devuelve CAE y vencimiento, o el motivo del rechazo. */
export async function requestCae(auth: ArcaAuth, r: CaeRequest) {
  const ymd = r.date.slice(0, 10).replace(/-/g, "");
  const asoc = r.associated
    ? `<ar:CbtesAsoc><ar:CbteAsoc><ar:Tipo>${r.associated.type}</ar:Tipo><ar:PtoVta>${r.associated.pointOfSale}</ar:PtoVta><ar:Nro>${r.associated.number}</ar:Nro><ar:Cuit>${r.associated.cuit}</ar:Cuit><ar:CbteFch>${r.associated.date.replace(/-/g, "")}</ar:CbteFch></ar:CbteAsoc></ar:CbtesAsoc>`
    : "";
  const iva = r.vat.filter((v) => v.base > 0 || v.amount > 0)
    .map((v) => `<ar:AlicIva><ar:Id>${v.id}</ar:Id><ar:BaseImp>${n2(v.base)}</ar:BaseImp><ar:Importe>${n2(v.amount)}</ar:Importe></ar:AlicIva>`).join("");
  // Servicios (2) o productos y servicios (3): ARCA exige período facturado y vencimiento de pago
  const svc = r.concept && r.concept !== 1 && r.service
    ? `<ar:FchServDesde>${r.service.from.replace(/-/g, "")}</ar:FchServDesde><ar:FchServHasta>${r.service.to.replace(/-/g, "")}</ar:FchServHasta><ar:FchVtoPago>${r.service.due.replace(/-/g, "")}</ar:FchVtoPago>`
    : "";
  const inner = `<ar:FeCAEReq><ar:FeCabReq><ar:CantReg>1</ar:CantReg><ar:PtoVta>${r.pointOfSale}</ar:PtoVta><ar:CbteTipo>${r.type}</ar:CbteTipo></ar:FeCabReq>`
    + `<ar:FeDetReq><ar:FECAEDetRequest><ar:Concepto>${r.concept ?? 1}</ar:Concepto><ar:DocTipo>${r.docType}</ar:DocTipo><ar:DocNro>${r.docNumber.replace(/\D/g, "") || "0"}</ar:DocNro>`
    + `<ar:CbteDesde>${r.number}</ar:CbteDesde><ar:CbteHasta>${r.number}</ar:CbteHasta><ar:CbteFch>${ymd}</ar:CbteFch>`
    + `<ar:ImpTotal>${n2(r.total)}</ar:ImpTotal><ar:ImpTotConc>0.00</ar:ImpTotConc><ar:ImpNeto>${n2(r.net)}</ar:ImpNeto><ar:ImpOpEx>0.00</ar:ImpOpEx>`
    + `<ar:ImpTrib>0.00</ar:ImpTrib><ar:ImpIVA>${n2(r.vatTotal)}</ar:ImpIVA>${svc}<ar:MonId>PES</ar:MonId><ar:MonCotiz>1</ar:MonCotiz>`
    + `<ar:CondicionIVAReceptorId>${r.ivaCondition}</ar:CondicionIVAReceptorId>${asoc}${iva ? `<ar:Iva>${iva}</ar:Iva>` : ""}`
    + `</ar:FECAEDetRequest></ar:FeDetReq></ar:FeCAEReq>`;
  const res = await wsfe("FECAESolicitar", auth, inner);
  const det = tag(res.xml, "FECAEDetResponse") ?? "";
  const obs = [...det.matchAll(/<Obs>\s*<Code>(\d+)<\/Code>\s*<Msg>([\s\S]*?)<\/Msg>\s*<\/Obs>/g)].map((m) => `${m[1]}: ${unescapeXml(m[2])}`);
  const result = tag(det, "Resultado") ?? tag(res.xml, "Resultado");
  const cae = tag(det, "CAE");
  if (result !== "A" || !cae || !/^\d{14}$/.test(cae)) {
    const why = [...res.errors, ...obs].join(" · ") || "ARCA rechazó el comprobante sin dar motivo";
    return { ok: false as const, error: why };
  }
  return { ok: true as const, cae, caeDue: tag(det, "CAEFchVto"), observations: obs };
}

/** Consulta un comprobante emitido (FECompConsultar). null si no existe. */
export async function getVoucher(auth: ArcaAuth, pointOfSale: number, type: number, number: number) {
  const r = await wsfe("FECompConsultar", auth, `<ar:FeCompConsReq><ar:CbteTipo>${type}</ar:CbteTipo><ar:CbteNro>${number}</ar:CbteNro><ar:PtoVta>${pointOfSale}</ar:PtoVta></ar:FeCompConsReq>`);
  const g = tag(r.xml, "ResultGet");
  if (!g || r.errors.some((e) => e.startsWith("602"))) return null;
  const num = (k: string) => Number(tag(g, k) ?? 0);
  const ivas = [...g.matchAll(/<AlicIva>\s*<Id>(\d+)<\/Id>\s*<BaseImp>([\d.]+)<\/BaseImp>\s*<Importe>([\d.]+)<\/Importe>\s*<\/AlicIva>/g)].map((m) => ({ id: Number(m[1]), base: Number(m[2]), amount: Number(m[3]) }));
  return {
    type, pointOfSale, number, date: tag(g, "CbteFch"), docType: num("DocTipo"), docNumber: tag(g, "DocNro") ?? "",
    total: num("ImpTotal"), net: num("ImpNeto"), untaxed: num("ImpTotConc"), exempt: num("ImpOpEx"), otherTaxes: num("ImpTrib"), vat: num("ImpIVA"),
    currency: tag(g, "MonId") ?? "PES", rate: Number(tag(g, "MonCotiz") ?? 1), cae: tag(g, "CodAutorizacion"), caeDue: tag(g, "FchVto"),
    result: tag(g, "Resultado"), ivas,
  };
}

export type ArcaRpc = (action: string, data?: Record<string, unknown>) => Promise<Record<string, unknown>>;

/** Obtiene (o reutiliza) el acceso de WSAA. ARCA no da uno nuevo mientras el anterior siga vigente: se guarda. */
export async function arcaAuth(rpc: ArcaRpc): Promise<ArcaAuth & { pointOfSale: number | null }> {
  const c = await rpc("creds");
  if (!c.certificate) throw new Error("Falta subir el certificado de ARCA");
  if (!c.cuit) throw new Error("Falta el CUIT");
  if (c.ta_token && c.ta_sign) return { token: String(c.ta_token), sign: String(c.ta_sign), cuit: String(c.cuit), pointOfSale: (c.point_of_sale as number) ?? null };
  const ta = await wsaaLogin(String(c.certificate), String(c.private_key));
  await rpc("save_ta", { token: ta.token, sign: ta.sign, expires_at: ta.expiresAt });
  return { token: ta.token, sign: ta.sign, cuit: String(c.cuit), pointOfSale: (c.point_of_sale as number) ?? null };
}

const PADRON = "https://aws.afip.gov.ar/sr-padron/webservices/personaServiceA5";
export const PADRON_SERVICE = "ws_sr_constancia_inscripcion";

export type Persona = {
  cuit: string; name: string; address: string | null; status: string | null;
  ivaCondition: number; taxes: string[]; monotributo: string | null; activity: string | null;
};

/** Constancia de inscripción (padrón A5): razón social, domicilio fiscal y condición frente al IVA de un CUIT. */
export async function getPersona(auth: ArcaAuth, cuit: string): Promise<Persona> {
  const id = cleanCuit(cuit);
  const env = `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:a5="http://a5.soap.ws.server.puc.sr/"><soapenv:Header/><soapenv:Body><a5:getPersona_v2><token>${auth.token}</token><sign>${auth.sign}</sign><cuitRepresentada>${auth.cuit}</cuitRepresentada><idPersona>${id}</idPersona></a5:getPersona_v2></soapenv:Body></soapenv:Envelope>`;
  const res = await post(PADRON, env, "");
  const fault = tag(res, "faultstring");
  if (fault) throw new Error(`ARCA (padrón): ${unescapeXml(fault)}`);
  const err = tag(tag(res, "errorConstancia") ?? "", "error");
  const gen = tag(res, "datosGenerales");
  if (!gen) throw new Error(err ? `ARCA (padrón): ${unescapeXml(err)}` : "ARCA no encontró ese CUIT");
  const name = unescapeXml(tag(gen, "razonSocial") ?? [tag(gen, "apellido"), tag(gen, "nombre")].filter(Boolean).join(" "));
  const dom = tag(gen, "domicilioFiscal") ?? "";
  const address = [tag(dom, "direccion"), tag(dom, "localidad"), tag(dom, "descripcionProvincia")].filter(Boolean).map((x) => unescapeXml(x!)).join(", ") || null;
  const taxes = [...res.matchAll(/<impuesto>([\s\S]*?)<\/impuesto>/g)].map((m) => `${tag(m[1], "idImpuesto")}:${unescapeXml(tag(m[1], "descripcionImpuesto") ?? "")}`);
  const ids = taxes.map((t) => Number(t.split(":")[0]));
  const mono = tag(res, "datosMonotributo");
  const ivaCondition = mono ? 6 : ids.includes(30) ? 1 : ids.includes(32) ? 4 : 5;
  const act = tag(res, "actividad") ?? tag(res, "actividadMonotributista");
  return {
    cuit: id, name: name.trim(), address, status: tag(gen, "estadoClave"), ivaCondition, taxes,
    monotributo: mono ? unescapeXml(tag(mono, "descripcionCategoria") ?? tag(mono, "categoriaMonotributo") ?? "Monotributo") : null,
    activity: act ? unescapeXml(tag(act, "descripcionActividad") ?? "") || null : null,
  };
}

export type TicketRpc = (service: string, data?: Record<string, unknown>) => Promise<Record<string, unknown>>;

/** Acceso de WSAA para un servicio que no es facturación (se guarda mientras dure). */
export async function serviceAuth(rpc: ArcaRpc, tickets: TicketRpc, service: string): Promise<ArcaAuth> {
  const c = await rpc("creds");
  if (!c.certificate) throw new Error("Falta subir el certificado de ARCA");
  const t = await tickets(service);
  if (t.token && t.sign) return { token: String(t.token), sign: String(t.sign), cuit: String(c.cuit) };
  try {
    const ta = await wsaaLogin(String(c.certificate), String(c.private_key), service);
    await tickets(service, { token: ta.token, sign: ta.sign, expires_at: ta.expiresAt });
    return { token: ta.token, sign: ta.sign, cuit: String(c.cuit) };
  } catch (e) {
    const msg = (e as Error).message;
    if (/notAuthorized|no autorizado|Computador no autorizado|cms.cert.untrusted|alcance/i.test(msg)) {
      throw new Error(`El certificado no tiene permiso para "${service}". En ARCA → Administrador de Relaciones de Clave Fiscal → Nueva relación → buscá "${service === PADRON_SERVICE ? "Consulta de Constancia de Inscripción" : service === "wscdc" ? "Constatación de Comprobantes (wscdc)" : service === "veconsumerws" ? "Consulta y lectura de Comunicaciones (Ventanilla Electrónica)" : service}" y asocialo al computador fiscal "octrack".`);
    }
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Constatación de comprobantes (WSCDC): ARCA confirma que el CAE existe y que
// corresponde a ese emisor, número, fecha, importe y receptor.
// ---------------------------------------------------------------------------
export const CDC_SERVICE = "wscdc";
const WSCDC = "https://servicios1.afip.gov.ar/WSCDC/service.asmx";
const CDC_NS = ["http://servicios1.afip.gob.ar/wscdc/", "http://servicios1.arca.gob.ar/wscdc/"];

export type CdcRequest = {
  cuitEmisor: string; pointOfSale: number; type: number; number: number; date: string; total: number; cae: string;
  docType?: string | null; docNumber?: string | null; mode?: "CAE" | "CAEA";
};
export type CdcResult = { result: "A" | "R" | "O"; message: string | null };

export async function constatar(auth: ArcaAuth, r: CdcRequest): Promise<CdcResult> {
  const doc = r.docType && r.docNumber && r.docNumber.replace(/\D/g, "") !== "0" && r.docType !== "99"
    ? `<DocTipoReceptor>${r.docType}</DocTipoReceptor><DocNroReceptor>${r.docNumber.replace(/\D/g, "")}</DocNroReceptor>` : "";
  const body = (ns: string) => `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns="${ns}"><soapenv:Header/><soapenv:Body><ComprobanteConstatar>`
    + `<Auth><Token>${auth.token}</Token><Sign>${auth.sign}</Sign><Cuit>${auth.cuit}</Cuit></Auth>`
    + `<CmpReq><CbteModo>${r.mode ?? "CAE"}</CbteModo><CuitEmisor>${cleanCuit(r.cuitEmisor)}</CuitEmisor><PtoVta>${r.pointOfSale}</PtoVta><CbteTipo>${r.type}</CbteTipo>`
    + `<CbteNro>${r.number}</CbteNro><CbteFch>${r.date.replace(/-/g, "").slice(0, 8)}</CbteFch><ImpTotal>${Math.abs(r.total).toFixed(2)}</ImpTotal>`
    + `<CodAutorizacion>${r.cae.replace(/\D/g, "")}</CodAutorizacion>${doc}</CmpReq></ComprobanteConstatar></soapenv:Body></soapenv:Envelope>`;
  let res = "";
  for (const ns of CDC_NS) {
    res = await post(WSCDC, body(ns), `${ns}ComprobanteConstatar`, 9_000);
    if (!/did not recognize the value of HTTP Header SOAPAction|no reconoci/i.test(res)) break;
  }
  const fault = tag(res, "faultstring");
  if (fault) throw new Error(`ARCA (constatación): ${unescapeXml(fault)}`);
  const errs = [...res.matchAll(/<Err>([\s\S]*?)<\/Err>/g)].map((m) => `${tag(m[1], "Code")}: ${unescapeXml(tag(m[1], "Msg") ?? "")}`);
  const obs = [...res.matchAll(/<Obs>([\s\S]*?)<\/Obs>/g)].map((m) => `${tag(m[1], "Code")}: ${unescapeXml(tag(m[1], "Msg") ?? "")}`);
  const result = tag(res, "Resultado");
  // Errores de acceso o de ARCA (600-602 / 500-503): no dicen nada del comprobante
  if (!result || (errs.length && errs.every((e) => /^(5\d\d|60[0-2]):/.test(e)))) {
    throw new Error(`ARCA (constatación): ${errs.join(" · ") || "respuesta vacía"}`);
  }
  if (result === "A") return { result: obs.length ? "O" : "A", message: obs.join(" · ") || null };
  return { result: "R", message: [...errs, ...obs].join(" · ") || "Rechazado por ARCA" };
}

// ---------------------------------------------------------------------------
// Domicilio Fiscal Electrónico / Ventanilla Electrónica (WSCCOMU, "veconsumerws").
// Solo se LISTAN las comunicaciones: no se abren por web service, así ARCA no las
// marca como leídas por el sistema (se leen en ARCA).
// ---------------------------------------------------------------------------
export const VE_SERVICE = "veconsumerws";
const VE = "https://infraestructura.afip.gob.ar/ve-ws/services/veconsumer";

export type VeComunicacion = {
  id: number; fechaPublicacion: string | null; fechaVencimiento: string | null; sistema: string | null; sistemaDesc: string | null;
  estado: number | null; estadoDesc: string | null; asunto: string; prioridad: number | null; tieneAdjunto: boolean;
};

export async function veComunicaciones(auth: ArcaAuth, desde: string, pagina = 1, hasta: string | null = null): Promise<{ items: VeComunicacion[]; totalPaginas: number }> {
  // authRequest y filter van sin namespace; los campos de authRequest, con el de core (así lo exige el servicio)
  const body = `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope" xmlns:typ="http://ve.tecno.afip.gov.ar/domain/service/ws/types" xmlns:typ1="http://core.tecno.afip.gov.ar/model/ws/types"><soap:Header/><soap:Body>`
    + `<typ:consultarComunicaciones><authRequest><typ1:token>${auth.token}</typ1:token><typ1:sign>${auth.sign}</typ1:sign><typ1:cuitRepresentada>${auth.cuit}</typ1:cuitRepresentada></authRequest>`
    + `<filter><fechaDesde>${desde}</fechaDesde>${hasta ? `<fechaHasta>${hasta}</fechaHasta>` : ""}<pagina>${pagina}</pagina><resultadosPorPagina>100</resultadosPorPagina></filter></typ:consultarComunicaciones></soap:Body></soap:Envelope>`;
  const res = await post(VE, body, "", 25_000, true);
  const fault = tag(res, "Text") ?? tag(res, "faultstring") ?? tag(res, "Reason");
  if (/Fault>/.test(res)) throw new Error(`ARCA (Domicilio Fiscal Electrónico): ${unescapeXml(fault ?? "error")}`);
  const blocks = [...res.matchAll(/<(?:\w+:)?(?:ComunicacionSimplificada|items)>((?:(?!<(?:\w+:)?(?:ComunicacionSimplificada|items)>)[\s\S])*?<(?:\w+:)?idComunicacion>[\s\S]*?)<\/(?:\w+:)?(?:ComunicacionSimplificada|items)>/g)].map((m) => m[1]);
  const num = (x: string | null) => (x == null || x === "" ? null : Number(x));
  const items = blocks.map((b) => ({
    id: Number(tag(b, "idComunicacion")), fechaPublicacion: tag(b, "fechaPublicacion"), fechaVencimiento: tag(b, "fechaVencimiento"),
    sistema: tag(b, "sistemaPublicador"), sistemaDesc: tag(b, "sistemaPublicadorDesc") ? unescapeXml(tag(b, "sistemaPublicadorDesc")!) : null,
    estado: num(tag(b, "estado")), estadoDesc: tag(b, "estadoDesc"), asunto: unescapeXml(tag(b, "asunto") ?? ""), prioridad: num(tag(b, "prioridad")),
    tieneAdjunto: tag(b, "tieneAdjunto") === "true",
  })).filter((c) => Number.isFinite(c.id) && c.id > 0);
  return { items, totalPaginas: Number(tag(res, "totalPaginas") ?? 1) || 1 };
}
