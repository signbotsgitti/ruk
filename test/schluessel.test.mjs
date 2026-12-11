// Kennwort, Datenschlüssel und Einladung: Ver- und Entschlüsseln über Personen hinweg.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as K from "../public/lib/schluessel.js";

test("Kennwort: Form, Normalisieren, Zufall", () => {
  const kw = K.neuesKennwort();
  assert.ok(K.isKennwort(kw));
  assert.equal(K.normalizeKennwort(K.formatKennwort(kw).toLowerCase()), kw);
  assert.equal(K.normalizeKennwort("abcd-efgh-ijkl-mnop-qrst"), "ABCDEFGH1JK1MN0PQRST");
  assert.notEqual(K.neuesKennwort(), kw);
});

test("Datenschlüssel: K verpackt, Einladung trägt ihn zu R, falsches Kennwort scheitert", async () => {
  const it = 1000; // Tests: wenige Runden
  const zk = await K.zugangAusMaster(await K.masterFromKennwort("K".repeat(20), it));
  const roh = K.neuerDatenschluessel();
  const fuerK = await K.verpacke(zk.huelle, roh);
  // Einladung
  const code = K.neuesKennwort();
  const zi = await K.zugangAusMaster(await K.masterFromKennwort(code, it));
  const fuerEinladung = await K.verpacke(zi.huelle, await K.entpacke(zk.huelle, fuerK));
  const zr = await K.zugangAusMaster(await K.masterFromKennwort("R".repeat(20), it));
  const fuerR = await K.verpacke(zr.huelle, await K.entpacke(zi.huelle, fuerEinladung));
  assert.deepEqual(await K.entpacke(zr.huelle, fuerR), roh);
  assert.notEqual(zk.token, zr.token);
  assert.match(zk.token, /^[0-9a-f]{64}$/);
  await assert.rejects(K.entpacke(zr.huelle, fuerK));
  // Einträge: an die Kennung gebunden
  const dk = await K.datenKey(roh);
  const blob = await K.encrypt(dk, K.fachVon("zuo:abc-1"), JSON.stringify({ a: 1 }));
  assert.deepEqual(JSON.parse(await K.decrypt(dk, K.fachVon("zuo:abc-1"), blob)), { a: 1 });
  await assert.rejects(K.decrypt(dk, K.fachVon("zuo:xyz-1"), blob));
});
