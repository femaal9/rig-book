import {fail, limited} from "../_lib.js";

// Promemoria di Vehicle (app delle scadenze dell'auto, vehicles-app.femaal9.workers.dev) come file .ics creato al volo.
// Serve perché sull'iPhone l'app installata sulla schermata Home non riesce ad aprire un .ics creato sul telefono:
// un link a un indirizzo vero invece apre "Aggiungi al calendario". Non salva niente.
// GET /api/vehicle-ics?e=<voce>~<AAAA-MM-GG>~<giorni avviso,…>[~<nome>]&e=…
//   voce: assicurazione | bollo | revisione | tagliando | invernali | estive | patente | x<id> (voce dell'utente, con nome)
//   nome: per le voci x<id> è il nome della voce; per le altre, se c'è, è il nome del veicolo (chi ha più veicoli)
const KINDS = {
  assicurazione:{name:"Assicurazione RC", icon:"🛡️"}, bollo:{name:"Bollo auto", icon:"🧾"}, revisione:{name:"Revisione", icon:"🔧"},
  tagliando:{name:"Tagliando", icon:"🛢️"}, invernali:{name:"Gomme invernali", icon:"❄️"}, estive:{name:"Gomme estive", icon:"☀️"},
  patente:{name:"Patente", icon:"🪪"},
};
const APP = "https://vehicles-app.femaal9.workers.dev/";
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const clean = (s, max) => String(s ?? "").replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, " ").trim().slice(0, max);
const icsText = s => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,");
function okDate(s){
  if(!DATE_RE.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number), t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCMonth() === m - 1 && y >= 2000 && y <= 2100;
}
function fold(line){
  const enc = new TextEncoder(), out = [];
  let cur = "", n = 0;
  for(const ch of line){
    const b = enc.encode(ch).length;
    if(n + b > (out.length ? 74 : 75)){ out.push(cur); cur = ""; n = 0; }
    cur += ch; n += b;
  }
  out.push(cur);
  return out.join("\r\n ");
}
// avviso alle 9 di mattina, "d" giorni prima
const trigger = d => d === 0 ? "PT9H" : d === 1 ? "-PT15H" : `-P${d - 1}DT15H`;

export async function onRequestGet({request, env}){
  if(await limited(env.DB, request, "vics", 120)) return fail("SLOW_DOWN", 429);
  const list = new URL(request.url).searchParams.getAll("e").slice(0, 20);
  const now = new Date();
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const seq = Math.max(0, Math.floor(now / 1000) - 1.7e9 | 0); // cresce: il Calendario aggiorna l'evento invece di duplicarlo
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Vehicle//IT", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  let n = 0;
  for(const raw of list){
    const [k0, due, al, nm] = String(raw).split("~");
    const kind = clean(k0, 40).replace(/[^a-z0-9_-]/gi, "");
    if(!kind || !okDate(due)) continue;
    const preset = KINDS[kind];
    if(!preset && !/^x[a-z0-9]{1,30}$/i.test(kind)) continue;
    const name = preset ? preset.name : (clean(nm, 40) || "Scadenza");
    const icon = preset ? preset.icon : "📌";
    const alarms = String(al || "").split(".").map(Number).filter(x => Number.isInteger(x) && x >= 0 && x <= 365).slice(0, 2);
    const [y, m, d] = due.split("-").map(Number);
    const day = due.replace(/-/g, "");
    const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10).replace(/-/g, "");
    const vehicle = preset ? clean(nm, 30) : "";
    const title = `${icon} Scadenza ${name}${vehicle ? ` (${vehicle})` : ""}`;
    lines.push("BEGIN:VEVENT", `UID:${kind}@vehicle-scadenze`, `SEQUENCE:${seq}`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${day}`, `DTEND;VALUE=DATE:${next}`,
      `SUMMARY:${icsText(title)}`, `DESCRIPTION:${icsText("Quando hai fatto, segnalo nell'app Vehicle: " + APP)}`, `URL:${APP}`, "TRANSP:TRANSPARENT");
    for(const a of alarms){
      const what = a === 0 ? `Oggi: ${name}` : a === 1 ? `${name}: scadenza domani` : `${name}: scadenza tra ${a} giorni`;
      lines.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${icsText(what)}`, `TRIGGER:${trigger(a)}`, "END:VALARM");
    }
    lines.push("END:VEVENT");
    n++;
  }
  if(!n) return fail("NO_EVENTS", 400);
  lines.push("END:VCALENDAR");
  return new Response(lines.map(fold).join("\r\n") + "\r\n", {headers: {
    "Content-Type": "text/calendar; charset=utf-8",
    "Content-Disposition": `attachment; filename="${n === 1 ? "scadenza" : "scadenze"}-vehicle.ics"`,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  }});
}
