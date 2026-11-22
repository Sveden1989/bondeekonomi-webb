// Revisorns inloggning (Bondeekonomi Plus): källor för revisorssidan.
// PlusKalla pratar med Supabase (Auth, PostgREST och Storage) med vanliga fetch-anrop –
// inget extra bibliotek. Inloggningen hålls bara i minnet (och i adressen direkt efter
// inloggningslänken, som rensas). DemoRevisor visar påhittade kunder (?demo).
// Plus är AVSTÄNGT tills `plus` fylls i konfig.js (docs/plus-start.md).
"use strict";

var BondeekonomiPlus = (function () {
  function PlusFel(status, text) { this.name = "PlusFel"; this.status = status; this.message = text; }
  PlusFel.prototype = Object.create(Error.prototype);

  /** Felet från app.fail (code BE404 osv.) som en läsbar text. */
  async function felFrån(svar) {
    var text = "";
    try {
      var kropp = await svar.json();
      text = kropp.message || kropp.msg || kropp.error_description || "";
      try { text = JSON.parse(text).message || text; } catch (e) { /* vanlig text */ }
    } catch (e) { /* inget JSON */ }
    if (svar.status === 401) return new PlusFel(401, "Inloggningen har gått ut. Logga in igen.");
    return new PlusFel(svar.status, text || "Något gick fel (" + svar.status + "). Försök igen.");
  }

  function PlusKalla(konfig) {
    this.url = konfig.supabaseUrl.replace(/\/$/, "");
    this.nyckel = konfig.supabaseNyckel;
    this.token = null;
    this.epost = "";
    this.användarID = null;
    this.bildcache = {};
  }

  PlusKalla.prototype.huvud = function (extra) {
    var h = { apikey: this.nyckel, "Content-Type": "application/json" };
    if (this.token) h.Authorization = "Bearer " + this.token;
    return Object.assign(h, extra || {});
  };

  PlusKalla.prototype.anrop = async function (väg, alternativ) {
    var a = alternativ || {};
    var svar;
    try {
      svar = await fetch(this.url + väg, { method: a.method || "GET", headers: this.huvud(a.headers), body: a.body });
    } catch (e) {
      throw new PlusFel(0, "Ingen kontakt med servern. Kontrollera internet och försök igen.");
    }
    if (!svar.ok) throw await felFrån(svar);
    return svar;
  };

  PlusKalla.prototype.rpc = async function (namn, argument) {
    var svar = await this.anrop("/rest/v1/rpc/" + namn, { method: "POST", body: JSON.stringify(argument || {}) });
    var text = await svar.text();
    return text ? JSON.parse(text) : null;
  };

  /** Skickar en inloggningslänk till e-posten. Länken leder tillbaka hit. */
  PlusKalla.prototype.skickaLänk = async function (epost, tillbaka) {
    await this.anrop("/auth/v1/otp?redirect_to=" + encodeURIComponent(tillbaka), {
      method: "POST", body: JSON.stringify({ email: epost, create_user: true }),
    });
  };

  /** Läser inloggningen ur adressen efter länken (#access_token=…). Sant om den fanns. */
  PlusKalla.prototype.taEmotLänk = function (hash) {
    var p = new URLSearchParams((hash || "").replace(/^#/, ""));
    if (!p.get("access_token")) return false;
    this.token = p.get("access_token");
    return true;
  };

  PlusKalla.prototype.konto = async function () {
    var u = await (await this.anrop("/auth/v1/user")).json();
    this.epost = u.email || "";
    this.användarID = u.id || null;
    return this.epost;
  };

  PlusKalla.prototype.loggaUt = async function () {
    try { await this.anrop("/auth/v1/logout", { method: "POST" }); } catch (e) { /* utloggad ändå */ }
    this.token = null;
    this.glöm();
  };

  PlusKalla.prototype.inbjudningar = function () { return this.rpc("my_invitations"); };
  PlusKalla.prototype.svara = function (id, ja) { return this.rpc("answer_invitation", { p_invitation: id, p_accept: ja }); };

  /** Kunderna den inloggade når: [{ id, name, plus_until, owner_id }]. */
  PlusKalla.prototype.kunder = async function () {
    return (await this.anrop("/rest/v1/businesses?select=id,name,owner_id,plus_until&order=name")).json();
  };

  /** Kundens kvitton: [{ json, filer }] som webbappens källor (filer: filnamn → sökväg i hinken). */
  PlusKalla.prototype.kvitton = async function (kund) {
    var rader = await (await this.anrop("/rest/v1/receipts?select=id,data&business_id=eq." + encodeURIComponent(kund))).json();
    return rader.map(function (r) {
      var filer = {};
      (r.data.attachments || []).forEach(function (b) { filer[b.fileName] = kund + "/" + r.id + "/" + b.fileName; });
      return { json: r.data, filer: filer };
    });
  };

  var TYPER = ["image/jpeg", "image/png", "application/pdf"];

  /** En bild som blob-adress (laddas först när den visas). */
  PlusKalla.prototype.fil = async function (sökväg, typ) {
    if (this.bildcache[sökväg]) return this.bildcache[sökväg];
    var svar = await this.anrop("/storage/v1/object/authenticated/kvitton/" + sökväg.split("/").map(encodeURIComponent).join("/"));
    var adress = URL.createObjectURL(new Blob([await svar.blob()], { type: TYPER.indexOf(typ) >= 0 ? typ : "application/octet-stream" }));
    this.bildcache[sökväg] = adress;
    return adress;
  };

  PlusKalla.prototype.kommentarer = async function (kund) {
    return (await this.anrop("/rest/v1/comments?select=id,receipt_id,author_id,author_name,body,created_at&order=created_at&business_id=eq."
      + encodeURIComponent(kund))).json();
  };
  PlusKalla.prototype.kommentera = function (kund, kvitto, text) {
    return this.rpc("add_comment", { p_business: kund, p_receipt: kvitto, p_body: text });
  };
  PlusKalla.prototype.taBortKommentar = function (id) { return this.rpc("delete_comment", { p_comment: id }); };

  PlusKalla.prototype.glöm = function () {
    Object.keys(this.bildcache).forEach(function (k) { URL.revokeObjectURL(this.bildcache[k]); }, this);
    this.bildcache = {};
  };

  // MARK: Exempel (?demo)

  /** Två påhittade kunder, med webbappens exempelkvitton. Kommentarer bara i minnet. */
  function DemoRevisor() {
    this.epost = "revisor@exempel.se";
    this.användarID = "demo-revisor";
    this.källa = new BondeekonomiDemo.DemoKalla();
    this.kommentarlista = [{
      id: "k1", receipt_id: "D0000001-0000-4000-8000-000000000006", author_id: "demo-kund", author_name: "Anna Exempel",
      body: "Arbetskläderna är jag osäker på – kan de dras av?", created_at: new Date(Date.now() - 86400000).toISOString(),
    }];
  }
  DemoRevisor.prototype.konto = async function () { return this.epost; };
  DemoRevisor.prototype.inbjudningar = async function () {
    return this.svarat ? [] : [{ id: "i1", business_name: "Skogsgården Exempel", expires_at: new Date(Date.now() + 9 * 86400000).toISOString() }];
  };
  DemoRevisor.prototype.svara = async function (id, ja) { this.svarat = true; this.gickMed = ja; };
  DemoRevisor.prototype.kunder = async function () {
    var k = [{ id: "kund-1", name: "Gården Exempel AB" }];
    if (this.gickMed) k.push({ id: "kund-2", name: "Skogsgården Exempel" });
    return k;
  };
  DemoRevisor.prototype.kvitton = async function (kund) {
    var alla = await this.källa.läsAlla();
    return kund === "kund-1" ? alla : alla.slice(2, 5);
  };
  DemoRevisor.prototype.fil = function (id, typ) { return this.källa.fil(id, typ); };
  DemoRevisor.prototype.kommentarer = async function (kund) {
    return kund === "kund-1" ? this.kommentarlista.slice() : [];
  };
  DemoRevisor.prototype.kommentera = async function (kund, kvitto, text) {
    this.kommentarlista.push({ id: "k" + (this.kommentarlista.length + 1), receipt_id: kvitto, author_id: this.användarID,
      author_name: "Du (revisor)", body: text.trim(), created_at: new Date().toISOString() });
  };
  DemoRevisor.prototype.taBortKommentar = async function (id) {
    this.kommentarlista = this.kommentarlista.filter(function (k) { return k.id !== id; });
  };
  DemoRevisor.prototype.loggaUt = async function () {};
  DemoRevisor.prototype.glöm = function () {};

  return { PlusKalla: PlusKalla, DemoRevisor: DemoRevisor, PlusFel: PlusFel };
})();
