// Testhelfer: PGlite mit dem RuK-Schema laden und Funktionen wie PostgREST aufrufen (benannte Parameter).
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";

export const SCHEMA = new URL("../supabase/2026-12-11-ruk-schema.sql", import.meta.url);

/** Leere Datenbank mit den Rollen, die es bei Supabase gibt, und dem RuK-Schema. */
export async function freshDb() {
  const db = new PGlite();
  await db.exec("do $$ begin if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if; if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if; end $$;");
  await db.exec(readFileSync(SCHEMA, "utf8"));
  return db;
}

/** Ruft eine Funktion wie PostgREST auf. Wirft {status, code, message, detail} bei Fehlern. */
export async function rpc(db, fn, params = {}) {
  if (!/^ruk_(api|dienst)_[a-z_]+$/.test(fn)) { const e = new Error("Unbekannte Funktion"); e.status = 404; throw e; }
  const keys = Object.keys(params);
  const args = keys.map((k, i) => `${k} := $${i + 1}`).join(", ");
  const vals = keys.map((k) => (params[k] !== null && typeof params[k] === "object" ? JSON.stringify(params[k]) : params[k]));
  try {
    const r = await db.query(`select public.${fn}(${args}) as result`, vals);
    return r.rows[0].result;
  } catch (err) {
    const code = err.code ?? "";
    const e = new Error(err.message?.replace(/^.*?error:\s*/i, "") ?? String(err));
    e.status = /^PT\d{3}$/.test(code) ? Number(code.slice(2)) : 400;
    e.code = code; e.detail = err.detail;
    throw e;
  }
}

export const tok = (c) => c.repeat(64).slice(0, 64);           // gültiges Token aus einem Hex-Zeichen
export const blob = (s = "x") => "v1." + Buffer.from("inhalt-" + s).toString("base64");
export const OEFF = "A".repeat(400);
