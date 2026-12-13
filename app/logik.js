// Bondeekonomi på webben – ren logik utan sidan eller nätet.
// Samma regler som appen (Summering.swift, Kategori.swift, UnderlagJSON.swift),
// så att webben visar exakt samma siffror. Testas från appens testsvit
// via JavaScriptCore (WebblogikTests.swift).
"use strict";

var Bondeekonomi = (function () {
  /** Rutan om uppdaterad integritetspolicy (juristgranskningen 3 J) visas efter
   *  inloggning till och med 31 januari 2027. Inget sparas i webbläsaren, så den
   *  visas vid varje inloggning tills dess (stängs med OK). */
  var POLICYNOTIS_TILL = "2027-02-01T00:00:00+01:00";
  function visaPolicynotis(nu) { return new Date(nu).getTime() < new Date(POLICYNOTIS_TILL).getTime(); }

  // Ordningen är densamma som i appen. Nycklarna sparas i underlag.json.
  var KATEGORIER = [
    ["foder", "Foder och strö"],
    ["vaxtodling", "Utsäde, gödsel och växtskydd"],
    ["drivmedel", "Drivmedel och energi"],
    ["maskiner", "Maskiner, redskap och reparationer"],
    ["byggnader", "Byggnader, stängsel och mark"],
    ["tjanster", "Tjänster och entreprenad"],
    ["fordon", "Bil och transporter"],
    ["administration", "Försäkring, avgifter och kontor"],
    ["ovrig_kostnad", "Övriga kostnader"],
    ["forsaljning", "Försäljning"],
    ["stod", "Stöd och ersättningar"],
    ["ovrig_intakt", "Övriga intäkter"],
    ["osaker", "Osäker kategori – fråga revisorn"],
  ];
  var kategoriOrdning = {};
  var kategoriNamn = {};
  KATEGORIER.forEach(function (k, i) {
    kategoriOrdning[k[0]] = i;
    kategoriNamn[k[0]] = k[1];
  });

  // Användarens namn från kategorier.json: nya namn och egna kategorier.
  var egnaNamn = Object.create(null);
  // Egna kategorier: { kod: { riktning, sats } } och dolda koder.
  var egnaKategorier = Object.create(null);
  var dolda = Object.create(null);

  function ärInbyggd(kod) {
    return Object.prototype.hasOwnProperty.call(kategoriNamn, kod);
  }

  function ärEgenKod(kod) {
    return typeof kod === "string" && kod.length <= 64 && /^egen_[A-Za-z0-9_-]+$/.test(kod);
  }

  /** Läser kategorier.json. Utan fil (null) gäller standardnamnen. */
  function sättKategorier(inställningar) {
    egnaNamn = Object.create(null);
    egnaKategorier = Object.create(null);
    dolda = Object.create(null);
    var poster = inställningar && Array.isArray(inställningar.categories) ? inställningar.categories : [];
    poster.forEach(function (post) {
      if (!post || post.code === "osaker") return;
      if (!ärInbyggd(post.code) && !ärEgenKod(post.code)) return;
      if (post.hidden === true) dolda[post.code] = true;
      if (ärEgenKod(post.code) && (post.direction === "expense" || post.direction === "income")) {
        egnaKategorier[post.code] = {
          riktning: post.direction,
          sats: MOMSSATSER.indexOf(post.vatRate) >= 0 ? post.vatRate : null,
        };
      }
      if (typeof post.name !== "string") return;
      var namn = post.name.trim().slice(0, 40);
      if (namn) egnaNamn[post.code] = namn;
    });
  }

  /** Okänd kategori räknas som osäker, precis som i appen. Egna koder behålls. */
  function kategori(kod) {
    return ärInbyggd(kod) || ärEgenKod(kod) ? kod : "osaker";
  }

  function kategorinamn(kod) {
    var k = kategori(kod);
    return egnaNamn[k] || (ärInbyggd(k) ? kategoriNamn[k] : "Egen kategori");
  }

  /** Inbyggda, egna efter namn, sist osäker – samma ordning som i appen. */
  function ordningstal(kod) {
    if (kod === "osaker") return 200;
    return ärInbyggd(kod) ? kategoriOrdning[kod] : 100;
  }

  function jämförKategorier(a, b) {
    return ordningstal(a.kategori) - ordningstal(b.kategori)
      || a.namn.localeCompare(b.namn, "sv")
      || (a.kategori < b.kategori ? -1 : 1);
  }

  /** 127680 → "1 276,80" (svenskt format, vanligt bindestreck för minus). */
  function belopp(öre) {
    var tecken = öre < 0 ? "-" : "";
    var absolut = Math.abs(öre);
    var kronor = Math.floor(absolut / 100).toString();
    var ören = (absolut % 100).toString();
    if (ören.length < 2) ören = "0" + ören;
    // Tusentalsavgränsare: hårt mellanslag, som appen.
    var delar = [];
    while (kronor.length > 3) {
      delar.unshift(kronor.slice(-3));
      kronor = kronor.slice(0, -3);
    }
    delar.unshift(kronor);
    return tecken + delar.join(" ") + "," + ören;
  }

  function beloppMedValuta(öre) {
    return belopp(öre) + " kr";
  }

  /** Verifikationsnummer som text, t.ex. "2026-0001", eller "" om det saknas. */
  function verifikation(json) {
    var v = json.voucher;
    if (!v) return "";
    var nummer = String(v.number);
    while (nummer.length < 4) nummer = "0" + nummer;
    return v.year + "-" + nummer;
  }

  /** "ÅÅÅÅ-MM-DD": affärsdatum, annars dagen kvittot sparades (UTC-dagen räcker för listan). */
  function datum(json) {
    if (json.details && json.details.date) return json.details.date;
    return String(json.createdAt || "").slice(0, 10);
  }

  /** Ligger datumet ("ÅÅÅÅ-MM-DD") i året och – om given – månaden? */
  function iPeriod(datumText, år, månad) {
    if (!datumText || Number(datumText.slice(0, 4)) !== år) return false;
    return !månad || Number(datumText.slice(5, 7)) === månad;
  }

  function verksamhetsrader(json) {
    var rader = (json.details && json.details.lines) || [];
    return rader.filter(function (r) { return r.business; });
  }

  /** Verksamhetens del inklusive moms, i öre. */
  function summa(json) {
    return verksamhetsrader(json).reduce(function (s, r) { return s + r.amountMinor; }, 0);
  }

  function ärOsäkerRad(rad) {
    return kategori(rad.category) === "osaker" || rad.uncertain === true;
  }

  /** Synliga kvitton (inte papperskorgen), nyast först. Med `papperskorgen` bara de raderade. */
  function sorterade(kvitton, papperskorgen) {
    return kvitton
      .filter(function (k) { return papperskorgen ? k.status === "deleted" : k.status !== "deleted"; })
      .slice()
      .sort(function (a, b) {
        var d = datum(b).localeCompare(datum(a));
        return d !== 0 ? d : String(b.createdAt).localeCompare(String(a.createdAt));
      });
  }

  /** Bort med mellanslag (även hårda) så att "1245" hittar "1 245,00". */
  function utanMellanslag(text) {
    return text.replace(/[\s\u00a0\u202f]/g, "");
  }

  /**
   * Söker i motpart, beskrivning, anteckning, rader, verifikation, ID och
   * belopp (verksamhetens del och varje rad, t.ex. "1245" eller "1 245,00").
   */
  function matchar(json, sökning) {
    var text = (sökning || "").trim().toLowerCase();
    if (!text) return true;
    var d = json.details || {};
    var delar = [d.counterparty, d.description, d.note, verifikation(json), json.id]
      .concat((d.lines || []).map(function (r) { return r.text; }));
    if (delar.join(" ").toLowerCase().indexOf(text) !== -1) return true;
    var sökt = utanMellanslag(text);
    if (!/^[0-9.,-]+$/.test(sökt)) return false;
    var beloppen = (d.lines && d.lines.length ? [summa(json)] : [])
      .concat((d.lines || []).map(function (r) { return r.amountMinor; }));
    return beloppen.some(function (öre) { return utanMellanslag(belopp(öre)).indexOf(sökt) !== -1; });
  }

  /**
   * Filter i listan: `visa` är "alla", "utgift", "inkomst" eller "attGåIgenom";
   * `kategori` en kategorikod (tom = alla). Kategorin matchar om någon av
   * verksamhetens rader har den.
   */
  function passarFilter(json, filter) {
    var f = filter || {};
    var d = json.details || {};
    if (f.visa === "attGåIgenom" && json.status !== "toReview") return false;
    if (f.visa === "utgift" && (json.status === "toReview" || d.direction === "income")) return false;
    if (f.visa === "inkomst" && (json.status === "toReview" || d.direction !== "income")) return false;
    if (f.kategori && !verksamhetsrader(json).some(function (r) { return kategori(r.category) === f.kategori; })) return false;
    return true;
  }

  /** Kategorierna som finns på kvittona, i appens ordning: [{ kategori, namn }]. */
  function användaKategorier(kvitton) {
    var sett = {};
    kvitton.forEach(function (json) {
      if (json.status === "deleted") return;
      verksamhetsrader(json).forEach(function (r) { sett[kategori(r.category)] = true; });
    });
    return Object.keys(sett).map(function (k) { return { kategori: k, namn: kategorinamn(k) }; }).sort(jämförKategorier);
  }

  /** Störst belopp först; lika belopp i datumordning (nyast först). */
  function sorteradePåBelopp(kvitton, papperskorgen) {
    var datumordning = sorterade(kvitton, papperskorgen);
    var plats = {};
    datumordning.forEach(function (k, i) { plats[k.id] = i; });
    return datumordning.slice().sort(function (a, b) { return summa(b) - summa(a) || plats[a.id] - plats[b.id]; });
  }

  /**
   * Samma uträkning som Summering.swift: bara genomgångna kvitton med datum i
   * perioden, bara verksamhetens rader; per kategori och per momssats.
   */
  function summering(kvitton, år, månad) {
    var resultat = {
      antalUnderlag: 0, antalOsäkraRader: 0, antalFrågaRevisorn: 0,
      inkomster: { beloppMinor: 0, momsMinor: 0, perKategori: [] },
      utgifter: { beloppMinor: 0, momsMinor: 0, perKategori: [] },
      moms: { utgående: [], ingående: [], utgåendeMinor: 0, ingåendeMinor: 0, ingåendeOsäkerMinor: 0, skillnadMinor: 0 },
    };
    var inkomst = {}, utgift = {}, utgåendeMoms = {}, ingåendeMoms = {};

    kvitton.forEach(function (json) {
      if (json.status !== "done" || !json.details || !json.details.date) return;
      if (!iPeriod(json.details.date, år, månad)) return;
      var rader = verksamhetsrader(json);
      if (rader.length === 0) return;
      resultat.antalUnderlag += 1;
      var ärInkomst = json.details.direction === "income";
      rader.forEach(function (rad) {
        var kod = kategori(rad.category);
        if (kod === "osaker") resultat.antalOsäkraRader += 1;
        if (rad.uncertain === true) resultat.antalFrågaRevisorn += 1;
        var sida = ärInkomst ? inkomst : utgift;
        var post = sida[kod] || (sida[kod] = { kategori: kod, namn: kategorinamn(kod), beloppMinor: 0, momsMinor: 0, antal: 0 });
        post.beloppMinor += rad.amountMinor;
        post.momsMinor += rad.vatMinor;
        post.antal += 1;
        var momsSida = ärInkomst ? utgåendeMoms : ingåendeMoms;
        var sats = momsSida[rad.vatRate] || (momsSida[rad.vatRate] = { sats: rad.vatRate, underlagMinor: 0, momsMinor: 0 });
        sats.underlagMinor += rad.amountMinor - rad.vatMinor;
        sats.momsMinor += rad.vatMinor;
        if (!ärInkomst && ärOsäkerRad(rad)) resultat.moms.ingåendeOsäkerMinor += rad.vatMinor;
      });
    });

    function sida(poster) {
      var lista = Object.keys(poster).map(function (k) { return poster[k]; })
        .sort(jämförKategorier);
      return {
        beloppMinor: lista.reduce(function (s, p) { return s + p.beloppMinor; }, 0),
        momsMinor: lista.reduce(function (s, p) { return s + p.momsMinor; }, 0),
        perKategori: lista,
      };
    }
    function satser(poster) {
      return Object.keys(poster).map(function (k) { return poster[k]; })
        .sort(function (a, b) { return b.sats - a.sats; });
    }

    resultat.inkomster = sida(inkomst);
    resultat.utgifter = sida(utgift);
    resultat.moms.utgående = satser(utgåendeMoms);
    resultat.moms.ingående = satser(ingåendeMoms);
    resultat.moms.utgåendeMinor = resultat.moms.utgående.reduce(function (s, p) { return s + p.momsMinor; }, 0);
    resultat.moms.ingåendeMinor = resultat.moms.ingående.reduce(function (s, p) { return s + p.momsMinor; }, 0);
    resultat.moms.skillnadMinor = resultat.moms.utgåendeMinor - resultat.moms.ingåendeMinor;
    return resultat;
  }

  /** Åren som finns bland kvittona plus innevarande år, nyast först. */
  function år(kvitton, iÅr) {
    var mängd = {};
    mängd[iÅr] = true;
    kvitton.forEach(function (k) {
      var å = Number(datum(k).slice(0, 4));
      if (å) mängd[å] = true;
    });
    return Object.keys(mängd).map(Number).sort(function (a, b) { return b - a; });
  }

  /**
   * Varning när inte alla kvitton i Drive kom med, så att en summa aldrig ser
   * komplett ut när den inte är det. null om allt lästes.
   */
  function ofullständigText(ofullständigt) {
    if (!ofullständigt) return null;
    var delar = [];
    var st = function (n) { return n === 1 ? "1 kvitto" : n + " kvitton"; };
    if (ofullständigt.olästa) delar.push(st(ofullständigt.olästa) + " kunde inte läsas – uppdatera appen på telefonen eller kontakta support");
    if (ofullständigt.ejHämtade) delar.push(st(ofullständigt.ejHämtade) + " kunde inte hämtas från Google Drive just nu – ladda om sidan om en stund");
    if (ofullständigt.uppladdas) delar.push(st(ofullständigt.uppladdas) + (ofullständigt.uppladdas === 1 ? " är inte färdiguppladdat" : " är inte färdiguppladdade") + " från telefonen än");
    if (!delar.length) return null;
    return delar.join(". ") + ". De räknas inte med i listan och summeringen.";
  }

  /**
   * Läser en underlag.json-text. Returnerar null om filen inte kan användas:
   * okänd version, okänd status eller ID som inte stämmer med mappnamnet.
   */
  function tolka(text, mappnamn) {
    var json;
    try { json = JSON.parse(text); } catch (e) { return null; }
    if (!json || typeof json !== "object" || json.schemaVersion > 1) return null;
    if (["toReview", "done", "deleted"].indexOf(json.status) === -1) return null;
    if (mappnamn && String(json.id).toUpperCase() !== String(mappnamn).toUpperCase()) return null;
    return json;
  }

  // MARK: Nya kvitton – samma regler som appen (Kategori.swift › Belopp,
  // Utkast.swift, UnderlagArkiv.swift, UnderlagJSON.swift).

  var MOMSSATSER = [25, 12, 6, 0];
  var MAX_ÖRE = 100000000000;
  var UTGIFTER = ["foder", "vaxtodling", "drivmedel", "maskiner", "byggnader", "tjanster", "fordon", "administration", "ovrig_kostnad"];
  var INKOMSTER = ["forsaljning", "stod", "ovrig_intakt"];

  /** Tolkar t.ex. "638", "638,5", "1 234,50" eller "-49.90" till öre. Annars null. */
  function tolkaBelopp(text) {
    var r = String(text == null ? "" : text).replace(/[\s  ]/g, "").replace(/kr/g, "").replace(/,/g, ".");
    var m = /^(-?)([0-9]*)(?:\.([0-9]*))?$/.exec(r);
    // Som appen (Decimal): "-" och "." utan siffror blir 0.
    if (!m || r === "") return null;
    if ((m[3] || "").length > 2) return null;
    var heltal = m[2].replace(/^0+(?=\d)/, "");
    if (heltal.length > 10) return null;
    var öre = Number(heltal || "0") * 100 + Number(((m[3] || "") + "00").slice(0, 2));
    if (öre > MAX_ÖRE) return null;
    return m[1] && öre !== 0 ? -öre : öre;
  }

  /** 127680 → "1276,80": för inmatningsfält (utan tusentalsavgränsare). */
  function beloppFält(öre) {
    return belopp(öre).replace(/\s/g, "");
  }

  function ärRimligt(öre) {
    return typeof öre === "number" && öre >= -MAX_ÖRE && öre <= MAX_ÖRE;
  }

  /** Momsen som ingår i ett belopp inklusive moms, avrundad till hela ören. */
  function momsIBrutto(brutto, sats) {
    if (!(sats > 0 && sats <= 100) || !ärRimligt(brutto)) return 0;
    var täljare = Math.abs(brutto) * sats;
    var nämnare = 100 + sats;
    var avrundat = Math.floor((2 * täljare + nämnare) / (2 * nämnare));
    return brutto < 0 ? -avrundat : avrundat;
  }

  /** Momsen ingår i beloppet: högst lika stor och med samma tecken. */
  function momsPassar(moms, beloppÖre) {
    return Math.abs(moms) <= Math.abs(beloppÖre) && (moms === 0 || (moms < 0) === (beloppÖre < 0));
  }

  /** `värde * del / helhet` avrundat till hela ören, halvor bort från noll (exakt). */
  function andel(värde, del, helhet) {
    if (helhet === 0) return 0;
    var täljare = BigInt(värde) * BigInt(del);
    var nämnare = BigInt(helhet);
    if (nämnare < 0n) { täljare = -täljare; nämnare = -nämnare; }
    var negativ = täljare < 0n;
    var abs = negativ ? -täljare : täljare;
    var avrundat = (2n * abs + nämnare) / (2n * nämnare);
    return Number(negativ ? -avrundat : avrundat);
  }

  /** Förvald momssats i kategorin, eller null när den varierar. */
  function vanligMomssats(kod) {
    if (egnaKategorier[kod]) return egnaKategorier[kod].sats;
    if (kod === "stod") return 0;
    if (kod === "administration" || kod === "forsaljning" || kod === "osaker") return null;
    return ärInbyggd(kod) ? 25 : null;
  }

  /** Kategorier som kan väljas i ett nytt kvitto: [{ kategori, namn }], osäker sist. */
  function kategorierFör(riktning) {
    var inbyggda = (riktning === "income" ? INKOMSTER : UTGIFTER)
      .filter(function (k) { return !dolda[k]; })
      .map(function (k) { return { kategori: k, namn: kategorinamn(k) }; });
    var egna = Object.keys(egnaKategorier)
      .filter(function (k) { return egnaKategorier[k].riktning === riktning && !dolda[k] && egnaNamn[k]; })
      .map(function (k) { return { kategori: k, namn: egnaNamn[k] }; })
      .sort(function (a, b) { return a.namn.localeCompare(b.namn, "sv"); });
    return inbyggda.concat(egna, [{ kategori: "osaker", namn: kategorinamn("osaker") }]);
  }

  /** Samma krav som appen: något belopp, butik/kund eller beskrivning, och att delarna blir totalen. */
  function ärKomplett(d) {
    if (!d) return false;
    var rader = d.lines || [];
    var summaRader = rader.reduce(function (s, r) { return s + r.amountMinor; }, 0);
    return rader.some(function (r) { return r.amountMinor !== 0; })
      && !!(String(d.counterparty || "").trim() || String(d.description || "").trim())
      && (d.totalMinor == null || d.totalMinor === summaRader);
  }

  function slumpID() {
    return crypto.randomUUID().toUpperCase();
  }

  function giltigSats(sats) { return MOMSSATSER.indexOf(Number(sats)) >= 0; }

  /**
   * Formuläret som uppgifter (details). `f` är formulärets text:
   * { riktning, datum, motpart, beskrivning, anteckning, delning: whole|part|items,
   *   total, moms, sats, kategori, osäker, verksamhet,
   *   rader: [{ text, belopp, sats, moms, kategori, verksamhet, osäker }] }.
   * Returnerar { details } eller { fel: "text som visas" }.
   */
  function uppgifterFrånFormulär(f, nyttID) {
    nyttID = nyttID || slumpID;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.datum || "")) return { fel: "Ange ett datum." };
    var riktning = f.riktning === "income" ? "income" : "expense";
    var lines = [];
    var total = null;

    function tomt(t) { return String(t == null ? "" : t).trim() === ""; }
    function beloppEllerNoll(t) { return tomt(t) ? 0 : tolkaBelopp(t); }
    function rad(beloppÖre, sats, moms, kategoriKod, verksamhet, osäker, text) {
      var r = { id: nyttID(), amountMinor: beloppÖre, vatRate: sats, vatMinor: moms,
        category: kategori(kategoriKod), business: verksamhet, text: text || "" };
      if (osäker) r.uncertain = true;
      return r;
    }

    if (f.delning === "items") {
      if (!tomt(f.total)) {
        total = tolkaBelopp(f.total);
        if (total === null) return { fel: "Totalbeloppet går inte att läsa. Skriv t.ex. 1 245,50." };
      }
      var rader = f.rader || [];
      for (var i = 0; i < rader.length; i += 1) {
        var r = rader[i];
        if (tomt(r.belopp) && tomt(r.text)) continue;
        var b = tolkaBelopp(r.belopp);
        if (b === null) return { fel: "Beloppet i del " + (i + 1) + " går inte att läsa." };
        if (!giltigSats(r.sats)) return { fel: "Välj momssats i del " + (i + 1) + "." };
        var m = tomt(r.moms) ? momsIBrutto(b, Number(r.sats)) : tolkaBelopp(r.moms);
        if (m === null || !momsPassar(m, b)) return { fel: "Momsen i del " + (i + 1) + " kan inte vara större än beloppet." };
        var nyRad = rad(b, Number(r.sats), m, r.kategori, r.verksamhet !== false, !!r.osäker, String(r.text || "").trim());
        if (r.id) nyRad.id = r.id; // en befintlig rad behåller sitt ID
        lines.push(nyRad);
      }
    } else {
      var beloppÖre = beloppEllerNoll(f.total);
      if (beloppÖre === null) return { fel: "Totalbeloppet går inte att läsa. Skriv t.ex. 1 245,50." };
      var moms = beloppEllerNoll(f.moms);
      if (moms === null || !momsPassar(moms, beloppÖre)) return { fel: "Momsen kan inte vara större än totalbeloppet." };
      if (!giltigSats(f.sats)) return { fel: "Välj momssats." };
      var sats = Number(f.sats);
      total = beloppÖre;
      if (f.delning === "part") {
        var del = tolkaBelopp(f.verksamhet);
        if (del === null) return { fel: "Skriv verksamhetens del av kvittot." };
        if (Math.abs(del) > Math.abs(beloppÖre) || (del !== 0 && (del < 0) !== (beloppÖre < 0))) {
          return { fel: "Verksamhetens del kan inte vara större än kvittots totalbelopp." };
        }
        // Momsen delas i samma proportion som beloppet; resten är den privata delen.
        var delMoms = andel(moms, del, beloppÖre);
        lines.push(rad(del, sats, delMoms, f.kategori, true, !!f.osäker, String(f.radtext || "")));
        if (beloppÖre - del !== 0) lines.push(rad(beloppÖre - del, sats, moms - delMoms, f.kategori, false, false, String(f.privattext || "")));
      } else {
        lines.push(rad(beloppÖre, sats, moms, f.kategori, true, !!f.osäker, String(f.radtext || "")));
      }
    }
    var details = {
      date: f.datum,
      counterparty: String(f.motpart || "").trim(),
      description: String(f.beskrivning || "").trim(),
      direction: riktning,
      currency: "SEK",
      lines: lines,
      note: String(f.anteckning || "").trim(),
      splitMode: f.delning === "items" || f.delning === "part" ? f.delning : "whole",
    };
    if (total !== null) details.totalMinor = total;
    return { details: details };
  }

  /** Nästa lediga verifikationsnummer för året. Även kvitton i papperskorgen räknas. */
  function nästaVerifikationsnummer(kvitton, årtal) {
    return kvitton.reduce(function (högst, k) {
      return k.voucher && k.voucher.year === årtal ? Math.max(högst, k.voucher.number) : högst;
    }, 0) + 1;
  }

  /** Affärsdatumets år, annars året kvittot sparades. */
  function verifikationsår(json) {
    var å = json.details && json.details.date ? Number(json.details.date.slice(0, 4)) : 0;
    return å >= 1900 && å <= 2999 ? å : Number(String(json.createdAt).slice(0, 4));
  }

  /** Nuvarande tid i hela sekunder: "2026-11-22T10:15:00Z". */
  function nuISO(datum) {
    return (datum || new Date()).toISOString().replace(/\.\d{3}Z$/, "Z");
  }

  /**
   * Ett nytt underlag.json. `bilagor` är attachments (minst en). Med kompletta
   * uppgifter blir kvittot genomgånget och får nästa verifikationsnummer
   * bland `kvitton` (alla kvitton som finns, även papperskorgen).
   */
  function nyttUnderlag(id, nu, bilagor, details, kvitton) {
    var json = { schemaVersion: 1, id: id, createdAt: nu, updatedAt: nu, status: "toReview", attachments: bilagor };
    if (details) json.details = details;
    if (ärKomplett(details)) {
      json.status = "done";
      var å = verifikationsår(json);
      json.voucher = { year: å, number: nästaVerifikationsnummer(kvitton, å), assignedAt: nu };
    }
    return json;
  }

  // MARK: Ändra befintliga kvitton – samma regler som UnderlagArkiv.uppdatera.

  /** JSON med sorterade nycklar, för att jämföra två versioner av uppgifterna. */
  function stabil(värde) {
    if (Array.isArray(värde)) return "[" + värde.map(stabil).join(",") + "]";
    if (värde && typeof värde === "object") {
      return "{" + Object.keys(värde).filter(function (k) { return värde[k] !== undefined; }).sort()
        .map(function (k) { return JSON.stringify(k) + ":" + stabil(värde[k]); }).join(",") + "}";
    }
    return JSON.stringify(värde === undefined ? null : värde);
  }

  function lika(a, b) { return stabil(a == null ? null : a) === stabil(b == null ? null : b); }

  /** En sekund efter förra versionen, minst nu (så att andra enheter ser att den är nyare). */
  function nästaTid(före, nu) {
    var efter = new Date(new Date(före.updatedAt).getTime() + 1000);
    return nuISO(new Date(Math.max(new Date(nu).getTime(), efter.getTime())));
  }

  /**
   * Ny version av ett kvitto efter en ändring. `ändra(json)` gör ändringen på en
   * kopia. Verifikationsnummer delas ut första gången kvittot blir genomgånget
   * och ändras aldrig; rättas uppgifterna i ett kvitto med nummer sparas de
   * gamla i `corrections`. Returnerar null om inget ändrades.
   */
  function ändrat(före, nu, kvitton, ändra) {
    var json = JSON.parse(JSON.stringify(före));
    ändra(json);
    json.id = före.id;
    json.createdAt = före.createdAt;
    json.schemaVersion = 1;
    json.voucher = före.voucher;
    json.corrections = före.corrections;
    json.updatedAt = före.updatedAt;
    if (json.status === "done" && !json.voucher) {
      var å = verifikationsår(json);
      json.voucher = { year: å, number: nästaVerifikationsnummer(kvitton, å), assignedAt: nuISO(new Date(nu)) };
    }
    if (lika(json, före)) return null;
    json.updatedAt = nästaTid(före, nu);
    if (före.voucher && !lika(json.details, före.details)) {
      json.corrections = (före.corrections || []).concat([{ changedAt: json.updatedAt, previousDetails: före.details }]);
    }
    if (!json.voucher) delete json.voucher;
    if (!json.corrections) delete json.corrections;
    return json;
  }

  /** Nya uppgifter från formuläret: genomgånget om de är kompletta, annars Att gå igenom. */
  function medUppgifter(före, details, nu, kvitton) {
    return ändrat(före, nu, kvitton, function (json) {
      json.details = details;
      json.status = ärKomplett(details) ? "done" : "toReview";
    });
  }

  /**
   * Ny version med ändrade bilder. `ordning` är bilagornas ID:n i den ordning de
   * ska visas (befintliga och nya). `nya` är bilagorna för nya filer. Bilder som
   * inte finns med i `ordning` flyttas till `removedAttachments` – ett original
   * försvinner aldrig ur filen (som UnderlagArkiv.ordnaBilagor). En borttagen
   * bild som finns med i `ordning` tas tillbaka. Minst en bild måste finnas kvar.
   * Returnerar null om inget ändrades.
   */
  function medBilder(före, ordning, nya, nu) {
    if (!ordning.length) throw new Error("Ett kvitto måste ha minst en bild.");
    var original = (före.attachments || []).concat(före.removedAttachments || []);
    var perID = {};
    original.concat(nya || []).forEach(function (b) {
      var nyckel = String(b.id).toUpperCase();
      if (!perID[nyckel]) perID[nyckel] = b;
    });
    var kvar = {};
    var bilagor = [];
    ordning.forEach(function (id) {
      var nyckel = String(id).toUpperCase();
      var b = perID[nyckel];
      if (!b || kvar[nyckel]) return;
      kvar[nyckel] = true;
      bilagor.push(Object.assign({}, b, { order: bilagor.length + 1 }));
    });
    if (!bilagor.length) throw new Error("Ett kvitto måste ha minst en bild.");
    var borttagna = original.filter(function (b) { return !kvar[String(b.id).toUpperCase()]; });
    return ändrat(före, nu, [], function (json) {
      json.attachments = bilagor;
      if (borttagna.length) json.removedAttachments = borttagna; else delete json.removedAttachments;
    });
  }

  function iPapperskorgen(före, nu) {
    return ändrat(före, nu, [], function (json) { json.status = "deleted"; });
  }

  /** Ur papperskorgen: genomgånget om uppgifterna är kompletta, annars Att gå igenom. */
  function återställt(före, nu, kvitton) {
    return ändrat(före, nu, kvitton, function (json) { json.status = ärKomplett(json.details) ? "done" : "toReview"; });
  }

  /**
   * Formulärets text från sparade uppgifter. Hela kvittot eller bara en del
   * används bara om formuläret återskapar exakt samma rader – annars visas
   * kvittot som flera delar, så att inget ändras utan att användaren gör det.
   */
  function formulärFrånUppgifter(d) {
    var f = { radIDn: (d.lines || []).map(function (r) { return r.id; }),
      riktning: d.direction === "income" ? "income" : "expense", datum: d.date || "",
      motpart: d.counterparty || "", beskrivning: d.description || "", anteckning: d.note || "" };
    var rader = d.lines || [];
    var verksamhet = rader.filter(function (r) { return r.business; });
    var privat = rader.filter(function (r) { return !r.business; });
    var summaRader = rader.reduce(function (s, r) { return s + r.amountMinor; }, 0);
    var totalt = d.totalMinor != null ? d.totalMinor : summaRader;
    var momsTotalt = rader.reduce(function (s, r) { return s + r.vatMinor; }, 0);
    var ids = rader.map(function (r) { return r.id; });

    function försök(enkel) {
      var kopia = Object.assign({}, f, enkel);
      var i = 0;
      var svar = uppgifterFrånFormulär(kopia, function () { return ids[i++] || slumpID(); });
      if (svar.fel) return null;
      var samma = svar.details.lines.length === rader.length && svar.details.lines.every(function (r, j) {
        var o = rader[j];
        return r.amountMinor === o.amountMinor && r.vatRate === o.vatRate && r.vatMinor === o.vatMinor
          && r.category === kategori(o.category) && r.business === o.business && (r.text || "") === (o.text || "")
          && !!r.uncertain === !!o.uncertain;
      }) && svar.details.totalMinor === totalt;
      return samma ? kopia : null;
    }

    if (rader.length === 1 && verksamhet.length === 1 && d.splitMode !== "items" && d.splitMode !== "part") {
      var r = rader[0];
      var hela = försök({ delning: "whole", total: beloppFält(totalt), moms: beloppFält(momsTotalt), sats: r.vatRate,
        kategori: kategori(r.category), osäker: !!r.uncertain, radtext: r.text || "" });
      if (hela) return hela;
    }
    if (d.splitMode === "part" && verksamhet.length === 1 && privat.length <= 1) {
      var v = verksamhet[0];
      var del = försök({ delning: "part", total: beloppFält(totalt), moms: beloppFält(momsTotalt), sats: v.vatRate,
        kategori: kategori(v.category), osäker: !!v.uncertain, verksamhet: beloppFält(v.amountMinor),
        radtext: v.text || "", privattext: privat.length ? privat[0].text || "" : "" });
      if (del) return del;
    }
    return Object.assign(f, {
      delning: "items", total: d.totalMinor != null ? beloppFält(d.totalMinor) : "", sats: 25, kategori: "osaker",
      rader: rader.map(function (r) {
        return { id: r.id, text: r.text || "", belopp: beloppFält(r.amountMinor), sats: r.vatRate, moms: beloppFält(r.vatMinor),
          kategori: kategori(r.category), verksamhet: r.business, osäker: !!r.uncertain };
      }),
    });
  }

  /** Filtyp → filändelse som appen godtar, eller null. */
  function filändelse(typ) {
    return { "image/jpeg": "jpeg", "image/png": "png", "application/pdf": "pdf" }[typ] || null;
  }

  // MARK: Export (samma innehåll som Export.swift i appen)

  /** Kvitton i perioden (affärsdatum, annars när det sparades), utan papperskorgen. */
  function exportUrval(kvitton, år, månad, medEjGenomgångna, kod) {
    return kvitton.filter(function (json) {
      return iPeriod(datum(json), år, månad) && json.status !== "deleted"
        && (medEjGenomgångna || json.status === "done") && (!kod || harKategori(json, kod));
    }).sort(iVerifikationsordning);
  }

  /** Har verksamhetens del av kvittot kategorin? (Privata delar räknas inte.) */
  function harKategori(json, kod) {
    return verksamhetsrader(json).some(function (r) { return kategori(r.category) === kod; });
  }

  /** Antal genomgångna och i "Att gå igenom" i perioden – visas innan filerna skapas. */
  function exportAntal(kvitton, år, månad, kod) {
    var i = kvitton.filter(function (json) { return iPeriod(datum(json), år, månad) && (!kod || harKategori(json, kod)); });
    return {
      klara: i.filter(function (k) { return k.status === "done"; }).length,
      ejGenomgångna: i.filter(function (k) { return k.status === "toReview"; }).length,
    };
  }

  /** Med verifikationsnummer först i nummerordning, sedan övriga i datumordning. */
  function iVerifikationsordning(a, b) {
    var x = [a.voucher ? 0 : 1, a.voucher ? a.voucher.year : 0, a.voucher ? a.voucher.number : 0];
    var y = [b.voucher ? 0 : 1, b.voucher ? b.voucher.year : 0, b.voucher ? b.voucher.number : 0];
    for (var i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] - y[i];
    var da = datum(a), db = datum(b);
    if (da !== db) return da < db ? -1 : 1;
    if (a.createdAt !== b.createdAt) return String(a.createdAt) < String(b.createdAt) ? -1 : 1;
    return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0;
  }

  function kortID(json) { return String(json.id || "").toUpperCase().slice(0, 8); }

  /** "Ver 2026-0001", annars "ID 1A2B3C4D". */
  function märkning(json) {
    return json.voucher ? "Ver " + verifikation(json) : "ID " + kortID(json);
  }

  /** "-1234,50": decimalkomma utan tusentalsavgränsare (för Excel). */
  function csvBelopp(öre) {
    var abs = Math.abs(öre);
    var ören = String(abs % 100);
    return (öre < 0 ? "-" : "") + Math.floor(abs / 100) + "," + (ören.length < 2 ? "0" : "") + ören;
  }

  /** Fri text: skydd mot Excel-formler och citattecken vid semikolon/radbrytning. */
  function textfält(text) {
    var värde = String(text == null ? "" : text);
    var inledande = värde.replace(/^[ \t   -   　]+/, "").charAt(0);
    var kontroll = /^[\u0000-\u001F\u007F-\u009F]/.test(värde);
    if ("=+-@".indexOf(inledande) >= 0 && inledande !== "" || kontroll) värde = "'" + värde;
    värde = värde.replace(/ /g, " ");
    if (/[;"\n\r]/.test(värde)) return '"' + värde.replace(/"/g, '""') + '"';
    return värde;
  }

  var CSV_KOLUMNER = [
    "Verifikation", "Underlags-ID", "Fullständigt ID", "Datum", "Typ", "Motpart", "Beskrivning", "Del",
    "Kategori", "Kategorikod", "Belopp inkl moms", "Momssats", "Moms", "Belopp exkl moms",
    "Verksamhet", "Fråga revisorn om avdrag", "Status", "Anteckning", "Antal bilder",
    "Kvittots totalbelopp",
  ];

  /** En rad per kvittorad, semikolon och decimalkomma. BOM läggs till när filen skapas. */
  function csv(underlag) {
    var rader = [CSV_KOLUMNER.map(textfält).join(";")];
    underlag.forEach(function (json) {
      var u = json.details;
      function gemensamt(rad) {
        return [
          textfält(verifikation(json)),
          textfält(kortID(json)),
          textfält(String(json.id || "").toUpperCase()),
          textfält(u && u.date ? u.date : ""),
          textfält(u ? (u.direction === "income" ? "Inkomst" : "Utgift") : ""),
          textfält(u ? u.counterparty || "" : ""),
          textfält(u ? u.description || "" : ""),
          textfält(rad ? rad.text || "" : ""),
          textfält(rad ? kategorinamn(rad.category) : ""),
          textfält(rad ? kategori(rad.category) : ""),
          rad ? csvBelopp(rad.amountMinor) : "",
          rad ? String(rad.vatRate) : "",
          rad ? csvBelopp(rad.vatMinor) : "",
          rad ? csvBelopp(rad.amountMinor - rad.vatMinor) : "",
          textfält(rad ? (rad.business ? "Ja" : "Nej (privat)") : ""),
          textfält(rad && rad.uncertain === true ? "Ja" : ""),
          textfält(json.status === "done" ? "Genomgånget" : "Att gå igenom"),
          textfält(u ? u.note || "" : ""),
          String((json.attachments || []).length),
          u && u.totalMinor != null ? csvBelopp(u.totalMinor) : "",
        ].join(";");
      }
      var kvittorader = (u && u.lines) || [];
      if (!kvittorader.length) rader.push(gemensamt(null));
      else kvittorader.forEach(function (r) { rader.push(gemensamt(r)); });
    });
    return rader.join("\r\n") + "\r\n";
  }

  /** Vilka fält en rättelse ändrade (som Uppgifter.ändradeFält i appen). */
  function ändradeFält(före, efter) {
    var a = före || {}, b = efter || {};
    function s(x) { return x == null ? "" : x; }
    function lista(d, f) { return JSON.stringify((d.lines || []).map(f)); }
    var fält = [];
    if ((a.date || null) !== (b.date || null)) fält.push("datum");
    if (s(a.counterparty) !== s(b.counterparty)) fält.push("butik/kund");
    if (s(a.description) !== s(b.description)) fält.push("beskrivning");
    if ((a.direction || "expense") !== (b.direction || "expense")) fält.push("inkomst/utgift");
    if ((a.totalMinor == null ? null : a.totalMinor) !== (b.totalMinor == null ? null : b.totalMinor)) fält.push("totalbelopp");
    if (lista(a, function (r) { return r.amountMinor; }) !== lista(b, function (r) { return r.amountMinor; })) fält.push("belopp");
    if (lista(a, function (r) { return [r.vatRate, r.vatMinor]; }) !== lista(b, function (r) { return [r.vatRate, r.vatMinor]; })) fält.push("moms");
    if (lista(a, function (r) { return r.category; }) !== lista(b, function (r) { return r.category; })) fält.push("kategori");
    if (lista(a, function (r) { return r.business; }) !== lista(b, function (r) { return r.business; })) fält.push("verksamhet/privat");
    if (lista(a, function (r) { return s(r.text); }) !== lista(b, function (r) { return s(r.text); })) fält.push("radtext");
    if (lista(a, function (r) { return r.uncertain === true; }) !== lista(b, function (r) { return r.uncertain === true; })) fält.push("fråga revisorn");
    if (s(a.note) !== s(b.note)) fält.push("anteckning");
    if ((a.currency || "SEK") !== (b.currency || "SEK")) fält.push("valuta");
    return fält.length ? fält : ["uppgifter"];
  }

  function tvåSiffror(n) { return (n < 10 ? "0" : "") + n; }

  /** "Rättad 2026-11-18 14:02: belopp, moms. Före: 2026-11-02, Lantmännen, 389,00 kr, moms 77,80 kr" */
  function rättelserader(json) {
    var lista = Array.isArray(json.corrections) ? json.corrections : [];
    return lista.map(function (r, i) {
      var efter = i + 1 < lista.length ? lista[i + 1].previousDetails : json.details;
      var t = new Date(r.changedAt);
      var tid = isNaN(t) ? "" : t.getFullYear() + "-" + tvåSiffror(t.getMonth() + 1) + "-" + tvåSiffror(t.getDate())
        + " " + tvåSiffror(t.getHours()) + ":" + tvåSiffror(t.getMinutes());
      var text = "Rättad " + tid + ": " + ändradeFält(r.previousDetails, efter).join(", ");
      var före = r.previousDetails;
      if (före) {
        var v = (före.lines || []).filter(function (rad) { return rad.business; });
        var delar = [före.date, före.counterparty ? före.counterparty : null,
          belopp(v.reduce(function (s, rad) { return s + rad.amountMinor; }, 0)) + " kr",
          "moms " + belopp(v.reduce(function (s, rad) { return s + rad.vatMinor; }, 0)) + " kr"]
          .filter(function (x) { return x; });
        text += ". Före: " + delar.join(", ");
      }
      return text;
    });
  }

  function rubrikrad(json) {
    var d = datum(json);
    var motpart = (json.details && json.details.counterparty) || "";
    var id = "ID " + kortID(json);
    var början = json.voucher ? "Ver " + verifikation(json) + " · " + d : id + " · " + d;
    return början + (motpart ? " · " + motpart : "") + (json.voucher ? " · " + id : "");
  }

  /** Fasta kolumnbredder i tecken; beloppen högerjusteras. */
  function kolumner(fält) {
    var bredder = [16, 11, 22, 14, 13, 11];
    return fält.map(function (text, i) {
      var t = Array.from(String(text));
      var kort = t.length > bredder[i] - 1 ? t.slice(0, bredder[i] - 2).join("") + "…" : t.join("");
      var fyll = new Array(Math.max(0, bredder[i] - Array.from(kort).length) + 1).join(" ");
      return i >= 4 ? fyll + kort : kort + fyll;
    }).join("");
  }

  /**
   * PDF:ens textdel som en lista med block, i samma ordning och med samma
   * texter som appens PDF. Ritas av export.js. Typer: text (stil: rubrik,
   * fet, vanlig, liten, kursiv, mono, monofet, monoliten, monolitenfet,
   * stor; färg: svart, grå, orange, röd), luft och reservera (höjd i punkter).
   */
  /** Kvittona med bara verksamhetens rader i kategorin – för summorna i en kategoriexport (som appen). */
  function baraKategori(kvitton, kod) {
    return kvitton.map(function (json) {
      var kopia = JSON.parse(JSON.stringify(json));
      if (kopia.details) kopia.details.lines = (kopia.details.lines || []).filter(function (r) { return r.business && kategori(r.category) === kod; });
      return kopia;
    });
  }

  function kategoritext(kod) {
    return "Summor och moms gäller bara raderna i kategorin " + kategorinamn(kod) + ". Kvittona nedan visas hela.";
  }

  function pdfBlock(underlag, rubrik, år, månad, skapad, kod) {
    var b = [];
    function text(t, stil, färg) { b.push({ typ: "text", text: t, stil: stil, färg: färg || "svart" }); }
    function luft(h) { b.push({ typ: "luft", höjd: h }); }
    function reservera(h) { b.push({ typ: "reservera", höjd: h }); }

    text("Bondeekonomi – underlag " + rubrik, "rubrik");
    luft(4);
    text("Sammanställning av underlag för redovisningshjälpen. Inte ett resultat eller en momsdeklaration. "
      + "Belopp i kronor inklusive moms. Skapad " + skapad + ".", "liten", "grå");
    luft(8);

    if (kod) { text(kategoritext(kod), "kursiv", "grå"); luft(4); }
    var s = summering(kod ? baraKategori(underlag, kod) : underlag, år, månad);
    [["Inkomster", s.inkomster], ["Utgifter", s.utgifter]].forEach(function (par) {
      if (!par[1].perKategori.length) return;
      text(par[0] + ": " + belopp(par[1].beloppMinor) + " kr (moms " + belopp(par[1].momsMinor) + " kr)", "fet");
      par[1].perKategori.forEach(function (rad) {
        text("    " + rad.namn + ": " + belopp(rad.beloppMinor) + " kr, moms " + belopp(rad.momsMinor) + " kr", "mono");
      });
      luft(4);
    });

    var m = s.moms;
    if (m.utgående.length || m.ingående.length) {
      reservera(80);
      text("Moms (preliminärt – inte en momsdeklaration)", "fet");
      [["Utgående moms (försäljning/inkomster)", m.utgående, m.utgåendeMinor],
       ["Ingående moms (inköp/utgifter)", m.ingående, m.ingåendeMinor]].forEach(function (par) {
        if (!par[1].length) return;
        text("    " + par[0] + ": " + belopp(par[2]) + " kr", "monofet");
        par[1].forEach(function (sats) {
          text("        " + sats.sats + " %: moms " + belopp(sats.momsMinor) + " kr på " + belopp(sats.underlagMinor) + " kr exkl. moms", "mono");
        });
      });
      text("    Skillnad mellan registrerad utgående och ingående moms: " + belopp(m.skillnadMinor) + " kr", "monofet");
      if (m.ingåendeOsäkerMinor !== 0) {
        text("    Varav " + belopp(m.ingåendeOsäkerMinor) + " kr ingående moms på rader markerade som osäkra – fråga revisorn.", "kursiv", "orange");
      }
      luft(6);
    }

    if (underlag.length) {
      reservera(60);
      text("Verifikationslista", "fet");
      text(kolumner(["Verifikation", "Datum", "Motpart", "Typ", "Belopp", "Moms"]), "monolitenfet");
      underlag.forEach(function (json) {
        var u = json.details;
        var v = verksamhetsrader(json);
        var klar = json.status === "done";
        var typ = u ? (u.direction === "income" ? "Inkomst" : "Utgift") : "–";
        text(kolumner([
          märkning(json), datum(json), (u && u.counterparty) || "",
          klar ? typ : "Att gå igenom",
          klar ? belopp(v.reduce(function (x, r) { return x + r.amountMinor; }, 0)) : "",
          klar ? belopp(v.reduce(function (x, r) { return x + r.vatMinor; }, 0)) : "",
        ]), "monoliten", klar ? "svart" : "orange");
      });
      luft(6);
    }

    var ej = underlag.filter(function (k) { return k.status !== "done"; }).length;
    if (ej > 0) text(ej + " kvitto(n) är inte genomgångna och ingår inte i summorna.", "kursiv", "orange");
    luft(12);

    underlag.forEach(function (json) {
      reservera(40);
      text(rubrikrad(json), "fet");
      var u = json.details;
      var rader = (u && u.lines) || [];
      if (!u || !(json.status === "done" || rader.length)) {
        text("Att gå igenom – uppgifter saknas. " + (json.attachments || []).length + " bild(er).", "kursiv", "grå");
        luft(8);
        return;
      }
      var typ = u.direction === "income" ? "Inkomst" : "Utgift";
      var total = u.totalMinor != null ? "kvittots totalbelopp " + belopp(u.totalMinor) + " kr" : "";
      text([typ, u.description || "", total].filter(function (x) { return x; }).join(" – "), "vanlig");
      rader.forEach(function (rad) {
        var privat = rad.business ? "" : "  (privat, räknas inte)";
        var fråga = rad.uncertain === true ? "  (osäker om avdrag – fråga revisorn)" : "";
        var vad = rad.text ? rad.text + " – " : "";
        text("    " + vad + kategorinamn(rad.category) + ": " + belopp(rad.amountMinor) + " kr, moms " + rad.vatRate
          + " % " + belopp(rad.vatMinor) + " kr" + privat + fråga, "mono");
      });
      if (u.note) text("    Anteckning: " + u.note, "kursiv");
      if (json.status !== "done") text("    Ej genomgånget", "kursiv", "orange");
      rättelserader(json).forEach(function (r) { text("    " + r, "litenkursiv", "grå"); });
      luft(8);
    });
    return b;
  }

  /** Texten på sidan med kvittobilden (samma som Export.bildsidetext i appen). */
  function bildsidetext(json) {
    var u = json.details;
    if (!u) return [];
    var ut = [];
    if (u.note) ut.push("Anteckning: " + u.note);
    (u.lines || []).forEach(function (rad) {
      var vad = rad.text || kategorinamn(rad.category);
      if (!rad.business) ut.push("Privat, räknas inte: " + vad + " " + belopp(rad.amountMinor) + " kr");
      else if (rad.uncertain === true) ut.push("Fråga revisorn om avdrag: " + vad + " " + belopp(rad.amountMinor) + " kr");
    });
    return ut;
  }

  // MARK: Revisorsmappen (samma som Revisorsdelning.swift)

  /** Åren som har kvitton (utom papperskorgen), äldst först. */
  function revisorsår(kvitton) {
    var sett = {};
    kvitton.forEach(function (json) { if (json.status !== "deleted") sett[Number(datum(json).slice(0, 4))] = true; });
    return Object.keys(sett).map(Number).sort(function (a, b) { return a - b; });
  }

  /** Årsfiler ("Bondeekonomi 2025.pdf"/".csv") för år utan kvitton (samma som appen). */
  function föråldradeRevisorsfiler(namn, år) {
    return namn.filter(function (n) {
      var träff = /^Bondeekonomi (\d{4})\.(pdf|csv)$/.exec(n);
      return !!träff && år.indexOf(Number(träff[1])) < 0;
    });
  }

  /** Texten i "Läs mig.txt". `tid` t.ex. "2026-11-22 10:15". */
  function läsMig(år, tid) {
    var filer = år.map(function (å) { return "  Bondeekonomi " + å + ".pdf och Bondeekonomi " + å + ".csv"; }).join("\n");
    return [
      "Kvitton från Bondeekonomi",
      "Uppdaterad " + tid + ".",
      "",
      "Mappen delas av kunden med läsrätt och uppdateras från kundens app.",
      "För varje år finns:",
      filer,
      "",
      "PDF: momsrapport, verifikationslista och varje kvitto med bild, märkt med",
      "verifikationsnummer (Ver ÅÅÅÅ-NNNN). Anteckningar, privata delar och rader",
      "där kunden vill fråga revisorn står på sidan med kvittobilden.",
      "CSV: samma kvitton för Excel (semikolon, decimalkomma). Filtrera t.ex. på",
      "kategori för att gå igenom en typ av verifikationer i taget.",
      "",
      "Kvitton i Att gå igenom är inte färdiga och är märkta så.",
      "Originalen ändras aldrig. Bondeekonomi ersätter inte bokföring.",
    ].join("\n");
  }

  /** "2026-11-22 10:15" i lokal tid. */
  function tidtext(d) {
    return d.getFullYear() + "-" + tvåSiffror(d.getMonth() + 1) + "-" + tvåSiffror(d.getDate()) + " "
      + tvåSiffror(d.getHours()) + ":" + tvåSiffror(d.getMinutes());
  }

  /** "Bondeekonomi 2026-03" eller "Bondeekonomi 2026" (samma som appen). */
  function exportnamn(år, månad, kod) {
    var namn = "Bondeekonomi " + år + (månad ? "-" + tvåSiffror(månad) : "");
    return kod ? namn + " " + kategorinamn(kod).replace(/[\/\\:*?"<>|]/g, "-") : namn;
  }

  /** "2026-03" eller "2026-03 – Foder och strö" (samma som appen). */
  function exportrubrik(år, månad, kod) {
    var rubrik = år + (månad ? "-" + tvåSiffror(månad) : "");
    return kod ? rubrik + " – " + kategorinamn(kod) : rubrik;
  }

  /** "Ver 2026-0001 bild 2" (+ " sida 3" för PDF med flera sidor). */
  function bildnamn(json, bilaga, sida, antalSidor) {
    return märkning(json) + " bild " + bilaga.order + (antalSidor > 1 ? " sida " + sida : "");
  }


  // MARK: Betalning (RevenueCat)

  /** RevenueCats kund-ID: samma i appen och på webben (Google Drive-kontots permissionId). */
  function kundID(permissionId) {
    return typeof permissionId === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(permissionId) ? "gd_" + permissionId : null;
  }

  /**
   * Svaret från RevenueCat (GET /v1/subscribers/{id}) → { aktiv, slutar }.
   * Ingen slutdag (t.ex. ett livstidsköp) räknas som aktiv. Respitperioden
   * vid misslyckad dragning räknas med, som i RevenueCats SDK.
   */
  function tillgångFrånRevenueCat(svar, namn, nu) {
    var e = svar && svar.subscriber && svar.subscriber.entitlements && svar.subscriber.entitlements[namn];
    if (!e) return { aktiv: false, slutar: null };
    if (e.expires_date == null) return { aktiv: true, slutar: null };
    var slut = Math.max(Date.parse(e.expires_date) || 0, Date.parse(e.grace_period_expires_date || "") || 0);
    return { aktiv: slut > nu.getTime(), slutar: slut ? new Date(slut).toISOString() : null };
  }

  return {
    kundID: kundID,
    tillgångFrånRevenueCat: tillgångFrånRevenueCat,
    exportUrval: exportUrval,
    exportAntal: exportAntal,
    märkning: märkning,
    csv: csv,
    csvBelopp: csvBelopp,
    textfält: textfält,
    ändradeFält: ändradeFält,
    rättelserader: rättelserader,
    rubrikrad: rubrikrad,
    bildsidetext: bildsidetext,
    baraKategori: baraKategori,
    kategoritext: kategoritext,
    pdfBlock: pdfBlock,
    exportnamn: exportnamn,
    exportrubrik: exportrubrik,
    revisorsår: revisorsår,
    föråldradeRevisorsfiler: föråldradeRevisorsfiler,
    läsMig: läsMig,
    tidtext: tidtext,
    bildnamn: bildnamn,
    MOMSSATSER: MOMSSATSER,
    tolkaBelopp: tolkaBelopp,
    beloppFält: beloppFält,
    momsIBrutto: momsIBrutto,
    momsPassar: momsPassar,
    andel: andel,
    vanligMomssats: vanligMomssats,
    kategorierFör: kategorierFör,
    ärKomplett: ärKomplett,
    uppgifterFrånFormulär: uppgifterFrånFormulär,
    nästaVerifikationsnummer: nästaVerifikationsnummer,
    verifikationsår: verifikationsår,
    nuISO: nuISO,
    nyttUnderlag: nyttUnderlag,
    filändelse: filändelse,
    lika: lika,
    medUppgifter: medUppgifter,
    iPapperskorgen: iPapperskorgen,
    medBilder: medBilder,
    återställt: återställt,
    formulärFrånUppgifter: formulärFrånUppgifter,
    ofullständigText: ofullständigText,
    KATEGORIER: KATEGORIER,
    kategori: kategori,
    kategorinamn: kategorinamn,
    sättKategorier: sättKategorier,
    belopp: belopp,
    beloppMedValuta: beloppMedValuta,
    verifikation: verifikation,
    datum: datum,
    iPeriod: iPeriod,
    summa: summa,
    verksamhetsrader: verksamhetsrader,
    sorterade: sorterade,
    matchar: matchar,
    passarFilter: passarFilter,
    användaKategorier: användaKategorier,
    sorteradePåBelopp: sorteradePåBelopp,
    summering: summering,
    år: år,
    tolka: tolka,
    visaPolicynotis: visaPolicynotis,
  };
})();
