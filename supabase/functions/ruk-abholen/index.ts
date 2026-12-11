// Edge Function "ruk-abholen": holt die Umsätze des RuK-Kontos beim Bank-Hub ab. Logik: ../_shared/abholen.js
import postgres from "npm:postgres@3.4.5";
import { abholHandler, pgDb } from "../_shared/abholen.js";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL") ?? "", { prepare: false, max: 2 });
Deno.serve(abholHandler({
  db: pgDb(sql),
  fetch,
  hubUrl: "https://onxycnqqpagczkeucfmn.supabase.co/functions/v1/bankhub-lieferung",
  herkunft: ["https://signbotsgitti.github.io"],
}));
