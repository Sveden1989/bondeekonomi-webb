// Mina kvitton – gränssnittet. All text från kvittona sätts in som text
// (textContent), aldrig som HTML.
"use strict";

(function () {
  var B = Bondeekonomi;
  var MÅNADER = ["januari", "februari", "mars", "april", "maj", "juni", "juli", "augusti",
    "september", "oktober", "november", "december"];

  var läge = {
    källa: null,
    kvitton: [],          // [{ json, filer }]
    år: new Date().getFullYear(),
    månad: 0,             // 0 = hela året
    sök: "",
    visa: "alla",         // alla | utgift | inkomst | attGåIgenom
    kategori: "",         // "" = alla kategorier
    sortering: "datum",   // datum | belopp
    flik: "kvitton",
    tillgång: null,       // { aktiv, slutar } från RevenueCat, null = okänd/ingen betalning inställd
  };

  function $(id) { return document.getElementById(id); }

  /** el("p", { class: "x" }, "text", barn …) – text blir alltid ren text. */
  function el(tagg, attribut) {
    var nod = document.createElement(tagg);
    Object.keys(attribut || {}).forEach(function (k) {
      if (k === "text") nod.textContent = attribut[k];
      else if (k.indexOf("on") === 0) nod.addEventListener(k.slice(2), attribut[k]);
      else nod.setAttribute(k, attribut[k]);
    });
    for (var i = 2; i < arguments.length; i++) {
      var barn = arguments[i];
      if (barn == null || barn === false) continue;
      nod.appendChild(typeof barn === "string" ? document.createTextNode(barn) : barn);
    }
    return nod;
  }

  function visa(vy) {
    ["inloggning", "laddar", "innehåll"].forEach(function (id) { $(id).hidden = id !== vy; });
  }

  function visaFel(text) {
    $("fel").textContent = text;
    $("fel").hidden = !text;
  }

  function datumtext(text) {
    var d = text.split("-").map(Number);
    if (d.length !== 3 || !d[0]) return text;
    return d[2] + " " + MÅNADER[d[1] - 1].slice(0, 3) + " " + d[0];
  }

  // MARK: Start

  function konfigureradKlient() {
    var k = window.BONDEEKONOMI_KONFIG;
    return k && k.googleKlientID ? k.googleKlientID : null;
  }

  async function starta(källa) {
    läge.källa = källa;
    B.sättKategorier(null);
    visaFel("");
    visa("laddar");
    $("laddartext").textContent = "Hämtar dina kvitton från Google Drive …";
    try {
      var namn = await källa.konto();
      var kvitton = await källa.läsAlla(function (klara, av) {
        $("laddartext").textContent = "Hämtar kvitton … " + klara + " av " + av;
      });
      $("kontonamn").textContent = namn;
      $("konto").hidden = false;
      var ärExempel = typeof BondeekonomiDemo !== "undefined" && källa instanceof BondeekonomiDemo.DemoKalla;
      $("policynotis").hidden = ärExempel || !B.visaPolicynotis(new Date());
      $("nyttKvitto").hidden = !källa.skapaKvitto;
      $("revisorKnapp").hidden = !källa.dela;
      läge.tillgång = null;
      kontrolleraTillgång();
      if (kvitton === null) {
        läge.kvitton = [];
        visa("innehåll");
        visaFel("Ingen säkerhetskopia från Bondeekonomi hittades i den här Google Drive. Slå på säkerhetskopian i appen under Mer › Säkerhetskopia, med samma Google-konto.");
      } else {
        läge.kvitton = kvitton;
        visa("innehåll");
      }
      var varning = B.ofullständigText(källa.ofullständigt);
      $("ofullständigt").textContent = varning || "";
      $("ofullständigt").hidden = !varning;
      fyllPeriodval();
      rita();
      öppnaFrånAdress();
    } catch (fel) {
      läge.källa = null;
      $("konto").hidden = true;
      visa("inloggning");
      visaFel(fel.message || "Något gick fel. Försök igen.");
    }
  }

  async function loggaIn() {
    var klient = konfigureradKlient();
    if (!klient) {
      visaFel("Inloggningen är inte inställd på den här sidan än. Prova med exempelkvitton så länge.");
      return;
    }
    visaFel("");
    try {
      var token = await BondeekonomiDrive.loggaIn(klient);
      await starta(new BondeekonomiDrive.DriveKalla(token));
    } catch (fel) {
      visaFel(fel.message);
    }
  }

  function loggaUt() {
    var varInloggad = läge.källa instanceof BondeekonomiDrive.DriveKalla;
    if (läge.källa && läge.källa.glöm) läge.källa.glöm();
    $("detalj").close();
    if (!nya.sparar) $("nytt").close();
    $("nyttKvitto").hidden = true;
    $("klart").hidden = true;
    $("deladdator").hidden = !varInloggad;
    läge.källa = null;
    läge.kvitton = [];
    $("konto").hidden = true;
    $("demoband").hidden = true;
    $("policynotis").hidden = true;
    $("ofullständigt").hidden = true;
    if (location.search) history.replaceState(null, "", location.pathname);
    visa("inloggning");
  }

  // MARK: Val

  function fyllPeriodval() {
    var årval = $("år");
    årval.textContent = "";
    var åren = B.år(läge.kvitton.map(function (k) { return k.json; }), new Date().getFullYear());
    if (åren.indexOf(läge.år) === -1) läge.år = åren[0];
    åren.forEach(function (å) { årval.appendChild(el("option", { value: å, text: String(å) })); });
    årval.value = läge.år;

    var månadsval = $("månad");
    månadsval.textContent = "";
    månadsval.appendChild(el("option", { value: 0, text: "Hela året" }));
    MÅNADER.forEach(function (m, i) {
      månadsval.appendChild(el("option", { value: i + 1, text: m.charAt(0).toUpperCase() + m.slice(1) }));
    });
    månadsval.value = läge.månad;
    fyllKategorival();
  }

  function fyllKategorival() {
    var val = $("kategori");
    val.textContent = "";
    val.appendChild(el("option", { value: "", text: "Alla kategorier" }));
    var finns = B.användaKategorier(läge.kvitton.map(function (k) { return k.json; }));
    finns.forEach(function (k) { val.appendChild(el("option", { value: k.kategori, text: k.namn })); });
    if (!finns.some(function (k) { return k.kategori === läge.kategori; })) läge.kategori = "";
    val.value = läge.kategori;
  }

  function väljFlik(flik) {
    läge.flik = flik;
    $("flikKvitton").setAttribute("aria-selected", flik === "kvitton");
    $("flikSummering").setAttribute("aria-selected", flik === "summering");
    ["visaval", "kategorival", "sorteringsval", "sökval"].forEach(function (id) { $(id).hidden = flik !== "kvitton"; });
    rita();
  }

  // MARK: Rita

  function rita() {
    $("kvittolista").hidden = läge.flik !== "kvitton";
    $("summering").hidden = läge.flik !== "summering";
    if (läge.flik === "kvitton") ritaLista(); else ritaSummering();
  }

  function iVald(json) {
    return B.iPeriod(B.datum(json), läge.år, läge.månad || null);
  }

  function ritaLista() {
    var behållare = $("kvittolista");
    behållare.textContent = "";
    var poster = {};
    läge.kvitton.forEach(function (k) { poster[k.json.id] = k; });
    var alla = läge.kvitton.map(function (k) { return k.json; });
    var filter = { visa: läge.visa, kategori: läge.kategori };
    var papperskorg = läge.visa === "papperskorg";
    var synliga = (läge.sortering === "belopp" ? B.sorteradePåBelopp(alla, papperskorg) : B.sorterade(alla, papperskorg))
      .filter(iVald)
      .filter(function (json) { return B.passarFilter(json, filter); })
      .filter(function (json) { return B.matchar(json, läge.sök); });

    if (synliga.length === 0) {
      var filtrerat = läge.sök || läge.visa !== "alla" || läge.kategori;
      behållare.appendChild(el("p", { class: "tomt", text: papperskorg && !läge.sök && !läge.kategori
        ? "Papperskorgen är tom för den här perioden." : filtrerat
        ? "Inga kvitton matchar sökningen och filtren."
        : "Inga kvitton i den här perioden." }));
      return;
    }
    behållare.appendChild(el("p", { class: "antal", role: "status",
      text: synliga.length === 1 ? "1 kvitto" : synliga.length + " kvitton" }));
    var lista = el("div", { class: "lista" });
    synliga.forEach(function (json) {
      var d = json.details || {};
      var titel = d.counterparty || d.description || "Kvitto";
      var kategorier = (d.lines || []).filter(function (r) { return r.business; })
        .map(function (r) { return B.kategorinamn(r.category); })
        .filter(function (namn, i, alla) { return alla.indexOf(namn) === i; });
      var ver = B.verifikation(json);
      var ejKlar = json.status === "toReview";
      var summa = B.summa(json);
      var inkomst = d.direction === "income";
      lista.appendChild(el("button", { type: "button", class: "kvitto", onclick: function () { visaDetalj(poster[json.id]); } },
        el("span", { class: "datum" }, ver ? el("span", { class: "ver", text: "Ver " + ver }) : null, datumtext(B.datum(json))),
        el("span", null,
          el("span", { class: "titel" }, ejKlar && !d.counterparty ? "Nytt kvitto" : titel,
            ejKlar ? el("span", { class: "märke orange", text: "Att gå igenom" }) : null),
          el("span", { class: "under", text: kategorier.join(" · ") || (ejKlar ? (kanÄndra() ? "Fyll i uppgifterna" : "Uppgifter fylls i i appen") : "") })),
        el("span", { class: "belopp" + (inkomst ? " inkomst" : ""), text: d.lines && d.lines.length ? (inkomst ? "+" : "") + B.beloppMedValuta(summa) : "" })));
    });
    behållare.appendChild(lista);
  }

  function ritaSummering() {
    var behållare = $("summering");
    behållare.textContent = "";
    var jsonLista = läge.kvitton.map(function (k) { return k.json; });
    var s = B.summering(jsonLista, läge.år, läge.månad || null);
    var ejGenomgångna = jsonLista.filter(function (j) { return j.status === "toReview" && iVald(j); }).length;

    function satsrader(satser) {
      return el.apply(null, ["ul", null].concat(satser.map(function (p) {
        return el("li", { text: p.sats + " %: moms " + B.beloppMedValuta(p.momsMinor) + " på " + B.beloppMedValuta(p.underlagMinor) + " exkl. moms" });
      })));
    }

    // Rubrik och knapp för utskrift (årsrapport eller månad). Rubriken syns bara på papper.
    var period = läge.månad ? MÅNADER[läge.månad - 1] + " " + läge.år : "hela " + läge.år;
    behållare.appendChild(el("div", { class: "utskriftsrad" },
      el("button", { type: "button", class: "knapp sekundär liten-knapp", text: "Skriv ut", onclick: function () { window.print(); } })));
    behållare.appendChild(el("div", { class: "bara-utskrift" },
      el("h2", { text: "Bondeekonomi – summering " + period }),
      el("p", { class: "liten", text: "Utskriven " + new Date().toLocaleDateString("sv-SE") + ". Belopp i kronor inklusive moms." })));

    behållare.appendChild(el("div", { class: "kort-rad" },
      el("div", { class: "kort" },
        el("h3", { text: "Utgående moms" }),
        el("div", { class: "stort", text: B.beloppMedValuta(s.moms.utgåendeMinor) }),
        el("p", { class: "förklaring", text: "på försäljning och inkomster" }),
        satsrader(s.moms.utgående)),
      el("div", { class: "kort" },
        el("h3", { text: "Ingående moms" }),
        el("div", { class: "stort", text: B.beloppMedValuta(s.moms.ingåendeMinor) }),
        el("p", { class: "förklaring", text: "på inköp och utgifter" }),
        satsrader(s.moms.ingående),
        s.moms.ingåendeOsäkerMinor ? el("p", { class: "varning", text: "Varav " + B.beloppMedValuta(s.moms.ingåendeOsäkerMinor) + " på rader du är osäker på – fråga revisorn." }) : null),
      el("div", { class: "kort" },
        el("h3", { text: "Skillnad mellan registrerad moms" }),
        el("div", { class: "stort", text: B.beloppMedValuta(s.moms.skillnadMinor) }),
        el("p", { class: "förklaring", text: "utgående minus ingående moms" }))));

    if (!$("ofullständigt").hidden) {
      behållare.appendChild(el("p", { class: "varning", text: "Summeringen är ofullständig: " + $("ofullständigt").textContent }));
    }
    if (ejGenomgångna) {
      behållare.appendChild(el("p", { class: "varning", text: (ejGenomgångna === 1 ? "1 kvitto" : ejGenomgångna + " kvitton") + " i Att gå igenom räknas inte med." }));
    }

    function tabell(rubrik, sida) {
      var kropp = el("tbody");
      sida.perKategori.forEach(function (p) {
        kropp.appendChild(el("tr", null,
          el("td", { text: p.namn }),
          el("td", { class: "tal", text: B.beloppMedValuta(p.beloppMinor) }),
          el("td", { class: "tal", text: B.beloppMedValuta(p.momsMinor) })));
      });
      if (!sida.perKategori.length) kropp.appendChild(el("tr", null, el("td", { colspan: 3, text: "Inga" })));
      return el("div", { class: "kort" },
        el("h3", { text: rubrik }),
        el("table", { class: "summor" },
          el("thead", null, el("tr", null, el("th", { text: "Kategori" }), el("th", { class: "tal", text: "Inkl. moms" }), el("th", { class: "tal", text: "Moms" }))),
          kropp,
          el("tfoot", null, el("tr", null, el("td", { text: "Totalt" }),
            el("td", { class: "tal", text: B.beloppMedValuta(sida.beloppMinor) }),
            el("td", { class: "tal", text: B.beloppMedValuta(sida.momsMinor) })))));
    }
    behållare.appendChild(el("div", { class: "kort-rad" }, tabell("Inkomster", s.inkomster), tabell("Utgifter", s.utgifter)));
    if (!läge.månad) behållare.appendChild(månadstabell(jsonLista));
    behållare.appendChild(el("p", { class: "fotnot", text: s.antalUnderlag + " genomgångna kvitton. Bara verksamhetens del räknas. Ett underlag till redovisningshjälpen – inte en momsdeklaration och inget besked om vad du ska betala." }));
  }

  /** Helår: inkomster, utgifter och moms per månad, med staplar för utgifter och inkomster. */
  function månadstabell(jsonLista) {
    var månader = MÅNADER.map(function (namn, i) {
      var m = B.summering(jsonLista, läge.år, i + 1);
      return { namn: namn, in: m.inkomster.beloppMinor, ut: m.utgifter.beloppMinor, moms: m.moms.skillnadMinor };
    });
    var störst = Math.max.apply(null, månader.map(function (m) { return Math.max(Math.abs(m.in), Math.abs(m.ut)); }).concat([1]));
    function stapel(värde, klass) {
      var bredd = Math.round(Math.abs(värde) / störst * 100);
      // Bredden sätts via CSSOM – CSP:n tillåter inte style-attribut.
      var s = el("span", { class: "stapel " + klass, "aria-hidden": "true" });
      s.style.width = bredd + "%";
      return s;
    }
    var kropp = el("tbody");
    månader.forEach(function (m) {
      kropp.appendChild(el("tr", null,
        el("td", { text: m.namn.charAt(0).toUpperCase() + m.namn.slice(1) }),
        el("td", { class: "tal" }, B.beloppMedValuta(m.in), stapel(m.in, "in")),
        el("td", { class: "tal" }, B.beloppMedValuta(m.ut), stapel(m.ut, "ut")),
        el("td", { class: "tal", text: B.beloppMedValuta(m.moms) })));
    });
    return el("div", { class: "kort månader" },
      el("h3", { text: "Per månad" }),
      el("table", { class: "summor" },
        el("thead", null, el("tr", null, el("th", { text: "Månad" }), el("th", { class: "tal", text: "Inkomster" }),
          el("th", { class: "tal", text: "Utgifter" }), el("th", { class: "tal", text: "Momsskillnad" }))),
        kropp));
  }

  // MARK: Direktlänk (#kvitto=<ID>)

  /** Kvittots ID ur adressen, t.ex. bondeekonomi.se/app/#kvitto=BE82F718-…, eller null. */
  function kvittoIAdressen() {
    var m = /^#kvitto=([0-9A-Fa-f-]{36})$/.exec(location.hash);
    return m ? m[1].toUpperCase() : null;
  }

  function öppnaFrånAdress() {
    var id = kvittoIAdressen();
    if (!id || !läge.kvitton) return;
    var post = läge.kvitton.filter(function (k) { return String(k.json.id).toUpperCase() === id; })[0];
    if (post) visaDetalj(post);
    else visaFel("Kvittot i länken finns inte i den här Google Drive.");
  }

  function sättAdress(id) {
    var ny = id ? "#kvitto=" + id : location.pathname + location.search;
    if ((id ? "#kvitto=" + id : "") !== location.hash) history.replaceState(null, "", ny);
  }

  // MARK: Detalj

  function visaDetalj(post) {
    var json = post.json;
    var d = json.details || {};
    var innehåll = $("detaljinnehåll");
    innehåll.textContent = "";
    var ver = B.verifikation(json);
    if (ver) innehåll.appendChild(el("p", { class: "detalj-ver", text: "Ver " + ver }));
    innehåll.appendChild(el("h2", { id: "detaljrubrik", text: d.counterparty || d.description || "Kvitto" }));

    var lista = el("dl", { class: "uppgifter" });
    function rad(etikett, värde) { if (värde) lista.append(el("dt", { text: etikett }), el("dd", { text: värde })); }
    rad("Status", json.status === "done" ? "Genomgånget" : json.status === "deleted" ? "I papperskorgen"
      : kanÄndra() ? "Att gå igenom" : "Att gå igenom – fylls i i appen");
    rad("Datum", datumtext(B.datum(json)));
    rad("Typ", d.lines && d.lines.length ? (d.direction === "income" ? "Inkomst" : "Utgift") : "");
    rad("Avser", d.description);
    if (d.totalMinor != null) rad("Kvittots totalbelopp", B.beloppMedValuta(d.totalMinor));
    rad("Anteckning", d.note);
    innehåll.appendChild(lista);
    if (kanÄndra()) innehåll.appendChild(ändringsknappar(post));

    if (d.lines && d.lines.length) {
      var rader = el("ul", { class: "rader" });
      d.lines.forEach(function (r) {
        var märken = [];
        if (!r.business) märken.push(el("span", { class: "märke grå", text: "Privat – räknas inte" }));
        if (r.uncertain) märken.push(el("span", { class: "märke orange", text: "Fråga revisorn" }));
        rader.appendChild(el.apply(null, ["li", { class: r.business ? "" : "privat" },
          el("span", { class: "radtitel", text: r.text || B.kategorinamn(r.category) }),
          el("span", { class: "radbelopp", text: B.beloppMedValuta(r.amountMinor) }),
          el("span", { class: "radinfo", text: (r.text ? B.kategorinamn(r.category) + " · " : "") + "moms " + r.vatRate + " %: " + B.beloppMedValuta(r.vatMinor) })
        ].concat(märken)));
      });
      innehåll.appendChild(rader);
      innehåll.appendChild(el("p", { class: "verksamhet" }, "Verksamhetens del: ",
        el("strong", { text: B.beloppMedValuta(B.summa(json)) })));
    }

    var bilder = el("div", { class: "bilder" });
    (json.attachments || []).slice().sort(function (a, b) { return a.order - b.order; }).forEach(function (bilaga) {
      var plats = el("div", { class: "bildplats", text: "Laddar bild …" });
      bilder.appendChild(plats);
      var filID = post.filer[bilaga.fileName];
      if (!filID) { plats.textContent = "Bilden finns inte i Google Drive."; return; }
      läge.källa.fil(filID, bilaga.contentType).then(function (adress) {
        var ärPdf = bilaga.contentType === "application/pdf";
        var länk = el("a", { href: adress, target: "_blank", rel: "noopener" },
          ärPdf ? el("span", { class: "bildplats", text: "Öppna PDF (bild " + bilaga.order + ")" })
                : el("img", { src: adress, alt: "Kvittobild " + bilaga.order, loading: "lazy" }));
        plats.replaceWith(länk);
      }).catch(function () { plats.textContent = "Bilden kunde inte laddas."; });
    });
    innehåll.appendChild(bilder);
    var rättelser = Array.isArray(json.corrections) ? json.corrections : [];
    if (rättelser.length) {
      innehåll.appendChild(el("h3", { text: "Ändringshistorik" }));
      innehåll.appendChild(el.apply(null, ["ul", { class: "rättelser" }].concat(rättelser.map(function (r) {
        var när = new Date(r.changedAt);
        var tid = isNaN(när) ? "" : när.toLocaleString("sv-SE", { dateStyle: "medium", timeStyle: "short" });
        var före = r.previousDetails || {};
        var verksamhet = (före.lines || []).filter(function (rad) { return rad.business; });
        var summa = verksamhet.reduce(function (s, rad) { return s + rad.amountMinor; }, 0);
        var moms = verksamhet.reduce(function (s, rad) { return s + rad.vatMinor; }, 0);
        var delar = [före.date ? datumtext(före.date) : null, före.counterparty || null,
          B.beloppMedValuta(summa) + ", moms " + B.beloppMedValuta(moms)].filter(Boolean);
        return el("li", null, el("strong", { text: "Rättad " + tid }), " – före: " + delar.join(" · "));
      }))));
    }
    var länktext = el("span", { class: "liten", role: "status" });
    innehåll.appendChild(el("p", { class: "liten" }, "Underlags-ID " + json.id + " · ",
      el("button", { type: "button", class: "länkknapp", text: "Kopiera länk till kvittot", onclick: function () {
        var adress = location.origin + location.pathname + "#kvitto=" + String(json.id).toUpperCase();
        (navigator.clipboard ? navigator.clipboard.writeText(adress) : Promise.reject()).then(function () {
          länktext.textContent = " Kopierad. Länken fungerar bara för dig, inloggad med samma Google-konto.";
        }, function () { länktext.textContent = " " + adress; });
      } }), länktext));
    sättAdress(String(json.id).toUpperCase());
    if (!$("detalj").open) $("detalj").showModal();
  }

  // MARK: Nytt kvitto

  /** Bilderna i formuläret: [{ fileName, contentType, data, adress }]. */
  var nya = { bilder: [], id: null, momsFörHand: false, satsVald: false, sparar: false };
  /** Så stora bilder sparas som de är; större bilder och andra format blir JPEG. */
  var MAX_BILD = 8 * 1024 * 1024;
  var MAX_PDF = 25 * 1024 * 1024;

  function idag() {
    var d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function riktning() {
    return document.querySelector('input[name="riktning"]:checked').value;
  }

  function nyttFel(text) {
    $("nyttFel").textContent = text || "";
    $("nyttFel").hidden = !text;
  }

  function fyllKategorier(val, vald) {
    val.textContent = "";
    B.kategorierFör(riktning()).forEach(function (k) {
      val.appendChild(el("option", { value: k.kategori, text: k.namn }));
    });
    val.value = vald && Array.prototype.some.call(val.options, function (o) { return o.value === vald; }) ? vald : "osaker";
  }

  /** Får kvitton ändras här? Kräver iPhone-appen 1.0.3 (tvåvägssynk) – se konfig. */
  function kanÄndra() {
    var k = window.BONDEEKONOMI_KONFIG || {};
    return !!(läge.källa && läge.källa.sparaÄndring && (läge.källa.kanÄndra || k.tillåtÄndringar === true));
  }

  /** Nytt kvitto, eller med `post` ändra/fylla i ett befintligt. */
  function öppnaNytt(post) {
    nya.bilder.forEach(function (b) { URL.revokeObjectURL(b.adress); });
    var redigerar = post && post.json ? post : null;
    nya = { bilder: [], id: crypto.randomUUID().toUpperCase(), momsFörHand: false, satsVald: false, sparar: false,
      redigerar: redigerar, radIDn: [] };
    $("nyttFormulär").reset();
    $("fDatum").value = idag();
    $("delar").textContent = "";
    $("nyttrubrik").textContent = !redigerar ? "Nytt kvitto" : redigerar.json.status === "done" ? "Ändra kvitto" : "Fyll i kvitto";
    $("sparaNytt").textContent = redigerar ? "Spara ändringen" : "Spara kvittot";
    [".bildval", "#nyaBilder"].forEach(function (v) { document.querySelector(v).hidden = !!redigerar; });
    $("sparaSenare").hidden = !!redigerar;
    $("ändringsinfo").hidden = !(redigerar && redigerar.json.voucher);
    if (redigerar) fyllFormulär(redigerar.json);
    else läggTillDel();
    bytRiktning();
    bytDelning();
    nya.startform = redigerar ? formulärtext() : null;
    ritaBilder();
    nyttFel("");
    $("nyttStatus").textContent = "";
    $("loggaInIgen").hidden = true;
    $("detalj").close();
    $("nytt").showModal();
  }

  /** Fyller formuläret med kvittots sparade uppgifter. */
  function fyllFormulär(json) {
    var d = json.details || { direction: "expense", date: B.datum(json), lines: [] };
    var f = B.formulärFrånUppgifter(d);
    nya.radIDn = f.radIDn;
    nya.radtext = f.radtext || "";
    nya.privattext = f.privattext || "";
    document.querySelector('input[name="riktning"][value="' + f.riktning + '"]').checked = true;
    fyllKategorier($("fKategori"), "osaker");
    $("fDatum").value = f.datum || B.datum(json);
    $("fMotpart").value = f.motpart;
    $("fBeskrivning").value = f.beskrivning;
    $("fAnteckning").value = f.anteckning;
    $("fDelning").value = (d.lines || []).length ? f.delning : "whole";
    if (f.delning === "items" && (d.lines || []).length) {
      $("fRaderTotal").value = f.total;
      f.rader.forEach(function (r) { läggTillDel(r); });
    } else {
      läggTillDel();
      if ((d.lines || []).length) {
        $("fTotal").value = f.total;
        $("fSats").value = String(f.sats);
        $("fMoms").value = f.moms;
        fyllKategorier($("fKategori"), f.kategori);
        $("fOsäker").checked = !!f.osäker;
        $("fVerksamhet").value = f.verksamhet || "";
        nya.satsVald = true;
        var total = B.tolkaBelopp(f.total);
        nya.momsFörHand = total === null || B.momsIBrutto(total, f.sats) !== B.tolkaBelopp(f.moms);
      }
    }
    visaRadsumma();
  }

  /** Formuläret som text, för att se om användaren ändrat något. */
  function formulärtext() {
    var f = formuläret();
    f.rader = f.delning === "items" ? f.rader : [];
    return JSON.stringify(f);
  }

  /** Knappar i kvittots detaljruta: ändra, fyll i, papperskorgen, återställ. */
  function ändringsknappar(post) {
    var fel = el("p", { class: "fel", role: "alert", hidden: "" });
    var rad = el("div", { class: "knapprad detaljknappar" });
    async function spara(ny, text) {
      fel.hidden = true;
      Array.prototype.forEach.call(rad.querySelectorAll("button"), function (k) { k.disabled = true; });
      try {
        await sparaVersion(post, ny);
        $("detalj").close();
        visaKlart(text);
      } catch (e) {
        fel.textContent = felText(e);
        fel.hidden = false;
        Array.prototype.forEach.call(rad.querySelectorAll("button"), function (k) { k.disabled = false; });
      }
    }
    if (post.json.status === "deleted") {
      rad.appendChild(el("button", { type: "button", class: "knapp", text: "Återställ kvittot", onclick: function () {
        spara(B.återställt(post.json, B.nuISO(), läge.kvitton.map(function (k) { return k.json; })), "Kvittot är återställt.");
      } }));
    } else {
      rad.appendChild(el("button", { type: "button", class: "knapp",
        text: post.json.status === "done" ? "Ändra" : "Fyll i uppgifterna", onclick: function () { öppnaNytt(post); } }));
      rad.appendChild(el("button", { type: "button", class: "knapp sekundär", text: "Ändra bilder", onclick: function () { öppnaBilder(post); } }));
      rad.appendChild(el("button", { type: "button", class: "knapp sekundär", text: "Lägg i papperskorgen", onclick: function () {
        spara(B.iPapperskorgen(post.json, B.nuISO()), "Kvittot ligger i papperskorgen (Visa › Papperskorgen). Det räknas inte längre i summorna.");
      } }));
    }
    return el("div", null, fel, rad);
  }

  /** Sparar en ny version i Drive och visar den direkt. */
  async function sparaVersion(post, ny, nyaFiler, framsteg) {
    if (!ny) return post;
    var sparad = await läge.källa.sparaÄndring(post, ny, nyaFiler || [], framsteg);
    var plats = läge.kvitton.indexOf(post);
    if (plats >= 0) läge.kvitton[plats] = sparad; else läge.kvitton.push(sparad);
    fyllPeriodval();
    rita();
    return sparad;
  }

  function felText(e) {
    if (e instanceof BondeekonomiDrive.Utloggad) return "Inloggningen har gått ut. Logga ut och in igen.";
    if (e instanceof BondeekonomiDrive.Ändrat) return e.message;
    return (e.message || "Något gick fel.") + " Inget är ändrat – försök igen.";
  }

  function visaKlart(text) {
    $("klart").textContent = text;
    $("klart").hidden = false;
  }

  function bytRiktning() {
    $("motpartEtikett").textContent = riktning() === "income" ? "Kund" : "Butik";
    fyllKategorier($("fKategori"), $("fKategori").value);
    Array.prototype.forEach.call(document.querySelectorAll(".delkategori"), function (val) { fyllKategorier(val, val.value); });
  }

  function bytDelning() {
    var d = $("fDelning").value;
    $("delEnkel").hidden = d === "items";
    $("delRader").hidden = d !== "items";
    $("verksamhetEtikett").hidden = d !== "part";
  }

  /** Momsen räknas fram tills användaren skriver den själv. */
  function räknaMoms() {
    if (nya.momsFörHand) return;
    var total = B.tolkaBelopp($("fTotal").value);
    $("fMoms").value = total === null ? "" : B.beloppFält(B.momsIBrutto(total, Number($("fSats").value)));
  }

  function väljKategori() {
    if (nya.satsVald) return;
    var sats = B.vanligMomssats($("fKategori").value);
    if (sats !== null) { $("fSats").value = String(sats); räknaMoms(); }
  }

  /** Lägger till en del i "Flera delar", tom eller med sparade värden `v`. */
  function läggTillDel(v) {
    var nummer = $("delar").children.length + 1;
    var för = { moms: false, sats: false };
    var text = el("input", { type: "text", maxlength: "200", placeholder: "T.ex. diesel", autocomplete: "off" });
    var belopp = el("input", { type: "text", inputmode: "decimal", placeholder: "0,00", autocomplete: "off" });
    var sats = el("select");
    B.MOMSSATSER.forEach(function (s) { sats.appendChild(el("option", { value: s, text: s + " %" })); });
    var moms = el("input", { type: "text", inputmode: "decimal", placeholder: "0,00", autocomplete: "off" });
    var kategori = el("select", { class: "delkategori" });
    fyllKategorier(kategori, "osaker");
    var privat = el("input", { type: "checkbox" });
    var osäker = el("input", { type: "checkbox" });
    function räkna() {
      if (!för.moms) {
        var b = B.tolkaBelopp(belopp.value);
        moms.value = b === null ? "" : B.beloppFält(B.momsIBrutto(b, Number(sats.value)));
      }
      visaRadsumma();
    }
    belopp.addEventListener("input", räkna);
    sats.addEventListener("change", function () { för.sats = true; räkna(); });
    moms.addEventListener("input", function () { för.moms = moms.value.trim() !== ""; visaRadsumma(); });
    kategori.addEventListener("change", function () {
      var s = B.vanligMomssats(kategori.value);
      if (!för.sats && s !== null) { sats.value = String(s); räkna(); }
    });
    var ta = el("button", { type: "button", class: "länkknapp", text: "Ta bort", onclick: function () {
      li.remove();
      Array.prototype.forEach.call($("delar").children, function (rad, i) { rad.querySelector(".delnummer").textContent = "Del " + (i + 1); });
      visaRadsumma();
    } });
    var li = el("li", null,
      el("div", { class: "delhuvud" }, el("span", { class: "delnummer", text: "Del " + nummer }), ta),
      el("label", null, "Benämning", text),
      el("div", { class: "fältrad" },
        el("label", null, "Belopp inkl. moms", belopp),
        el("label", null, "Momssats", sats),
        el("label", null, "Moms", moms)),
      el("label", null, "Kategori", kategori),
      el("label", { class: "kryss" }, privat, " Privat – räknas inte"),
      el("label", { class: "kryss" }, osäker, " Fråga revisorn"));
    var radID = v && v.id;
    li.läs = function () {
      return { id: radID, text: text.value, belopp: belopp.value, sats: Number(sats.value), moms: moms.value,
        kategori: kategori.value, verksamhet: !privat.checked, osäker: osäker.checked };
    };
    if (v) {
      text.value = v.text || "";
      belopp.value = v.belopp || "";
      sats.value = String(v.sats);
      moms.value = v.moms || "";
      fyllKategorier(kategori, v.kategori);
      privat.checked = v.verksamhet === false;
      osäker.checked = !!v.osäker;
      för.sats = true;
      var b = B.tolkaBelopp(belopp.value);
      för.moms = b === null || B.momsIBrutto(b, Number(sats.value)) !== B.tolkaBelopp(moms.value);
    }
    $("delar").appendChild(li);
  }

  function visaRadsumma() {
    var summa = 0, ok = true;
    Array.prototype.forEach.call($("delar").children, function (li) {
      var v = li.läs().belopp.trim();
      if (!v) return;
      var b = B.tolkaBelopp(v);
      if (b === null) ok = false; else summa += b;
    });
    var total = B.tolkaBelopp($("fRaderTotal").value);
    var text = ok ? "Delarna blir " + B.beloppMedValuta(summa) : "Något belopp går inte att läsa.";
    if (ok && total !== null && total !== summa) text += " – " + B.beloppMedValuta(Math.abs(total - summa)) + (total > summa ? " kvar till totalen." : " mer än totalen.");
    $("radsumma").textContent = text;
  }

  function formuläret() {
    var items = $("fDelning").value === "items";
    return {
      riktning: riktning(), datum: $("fDatum").value, motpart: $("fMotpart").value,
      beskrivning: $("fBeskrivning").value, anteckning: $("fAnteckning").value,
      delning: $("fDelning").value,
      total: items ? $("fRaderTotal").value : $("fTotal").value,
      moms: $("fMoms").value, sats: Number($("fSats").value), kategori: $("fKategori").value,
      osäker: $("fOsäker").checked, verksamhet: $("fVerksamhet").value,
      radtext: nya.radtext || "", privattext: nya.privattext || "",
      rader: Array.prototype.map.call($("delar").children, function (li) { return li.läs(); }),
    };
  }

  async function sha256(data) {
    var summa = await crypto.subtle.digest("SHA-256", await data.arrayBuffer());
    return Array.prototype.map.call(new Uint8Array(summa), function (b) { return b.toString(16).padStart(2, "0"); }).join("");
  }

  /** Gör om en bild till JPEG (högst 3000 px), som appen gör med kamerabilder. */
  async function somJpeg(fil) {
    var bild;
    try { bild = await createImageBitmap(fil, { imageOrientation: "from-image" }); }
    catch (e) { throw new Error("Bilden “" + fil.name + "” går inte att öppna. Välj en JPEG-, PNG- eller PDF-fil."); }
    var skala = Math.min(1, 3000 / Math.max(bild.width, bild.height));
    var duk = document.createElement("canvas");
    duk.width = Math.round(bild.width * skala);
    duk.height = Math.round(bild.height * skala);
    duk.getContext("2d").drawImage(bild, 0, 0, duk.width, duk.height);
    bild.close && bild.close();
    return new Promise(function (lös, avvisa) {
      duk.toBlob(function (blob) { blob ? lös(blob) : avvisa(new Error("Bilden kunde inte sparas.")); }, "image/jpeg", 0.85);
    });
  }

  /** En vald fil som ny bilaga: { id, fileName, contentType, data, adress }. */
  async function förberedFil(fil) {
    var data = fil, typ = fil.type;
    if (typ === "application/pdf") {
      if (fil.size > MAX_PDF) throw new Error("PDF-filen “" + fil.name + "” är större än 25 MB.");
    } else if (!(B.filändelse(typ) && fil.size <= MAX_BILD)) {
      data = await somJpeg(fil);
      typ = "image/jpeg";
    }
    var id = crypto.randomUUID().toUpperCase();
    return { id: id, fileName: id + "." + B.filändelse(typ), contentType: typ, data: data, adress: URL.createObjectURL(data) };
  }

  async function läggTillFiler(filer) {
    nyttFel("");
    for (var i = 0; i < filer.length; i += 1) {
      try { nya.bilder.push(await förberedFil(filer[i])); } catch (fel) { nyttFel(fel.message); }
    }
    ritaBilder();
  }

  // MARK: Bilder i ett befintligt kvitto

  /** { post, ordning: [bilage-ID], nya: { id: bild }, sparar } */
  var bildläge = null;

  function släppNyaBildfiler() {
    if (!bildläge) return;
    Object.keys(bildläge.nya).forEach(function (id) { URL.revokeObjectURL(bildläge.nya[id].adress); });
    bildläge.nya = {};
  }

  function öppnaBilder(post) {
    släppNyaBildfiler();
    bildläge = { post: post, nya: {}, sparar: false,
      ordning: (post.json.attachments || []).slice().sort(function (a, b) { return a.order - b.order; })
        .map(function (b) { return b.id; }) };
    bildFel("");
    $("bStatus").textContent = "";
    $("bSpara").disabled = false;
    $("bAvbryt").disabled = false;
    $("detalj").close();
    ritaBildval();
    $("bilder").showModal();
  }

  function bildFel(text) {
    $("bFel").textContent = text || "";
    $("bFel").hidden = !text;
  }

  /** Miniatyr av en bilaga: ny (från datorn) eller sparad i Drive. */
  function miniatyr(bilaga, nr) {
    if (bilaga.contentType === "application/pdf") return el("span", { text: "PDF" });
    if (bilaga.adress) return el("img", { src: bilaga.adress, alt: "Bild " + nr });
    var plats = el("span", { text: "Laddar …" });
    var filID = bildläge.post.filer[bilaga.fileName];
    if (!filID) { plats.textContent = "Saknas"; return plats; }
    läge.källa.fil(filID, bilaga.contentType).then(function (adress) {
      plats.replaceWith(el("img", { src: adress, alt: "Bild " + nr }));
    }).catch(function () { plats.textContent = "Kunde inte laddas"; });
    return plats;
  }

  function ritaBildval() {
    var json = bildläge.post.json;
    var original = (json.attachments || []).concat(json.removedAttachments || []);
    var perID = {};
    original.forEach(function (b) { perID[b.id] = b; });
    var lista = $("bLista");
    lista.textContent = "";
    bildläge.ordning.forEach(function (id, i) {
      var bilaga = bildläge.nya[id] || perID[id];
      var li = el("li", null, miniatyr(bilaga, i + 1),
        el("button", { type: "button", "aria-label": "Ta bort bild " + (i + 1), text: "×", onclick: function () {
          bildläge.ordning.splice(i, 1);
          if (bildläge.nya[id]) { URL.revokeObjectURL(bildläge.nya[id].adress); delete bildläge.nya[id]; }
          ritaBildval();
        } }));
      if (i > 0) {
        li.appendChild(el("button", { type: "button", class: "flytta", "aria-label": "Flytta bild " + (i + 1) + " ett steg fram", text: "‹", onclick: function () {
          bildläge.ordning.splice(i - 1, 0, bildläge.ordning.splice(i, 1)[0]);
          ritaBildval();
        } }));
      }
      if (bildläge.nya[id]) li.appendChild(el("span", { class: "ny", text: "Ny" }));
      lista.appendChild(li);
    });
    var borttagna = original.filter(function (b) { return bildläge.ordning.indexOf(b.id) < 0; });
    var ut = $("bBorttagna");
    ut.textContent = "";
    borttagna.forEach(function (bilaga, i) {
      ut.appendChild(el("li", null, miniatyr(bilaga, i + 1),
        el("button", { type: "button", class: "åter", text: "Lägg tillbaka", onclick: function () {
          bildläge.ordning.push(bilaga.id);
          ritaBildval();
        } })));
    });
    $("bBorttagnaDel").hidden = !borttagna.length;
    bildFel(bildläge.ordning.length ? "" : "Ett kvitto måste ha minst en bild. Lägg till en bild eller lägg tillbaka en borttagen.");
    $("bSpara").disabled = !bildläge.ordning.length || bildläge.sparar;
  }

  async function läggTillBildfiler(filer) {
    bildFel("");
    var fel = "";
    for (var i = 0; i < filer.length; i += 1) {
      try {
        var b = await förberedFil(filer[i]);
        bildläge.nya[b.id] = b;
        bildläge.ordning.push(b.id);
      } catch (e) { fel = e.message; }
    }
    ritaBildval();
    if (fel) bildFel(fel);
  }

  async function sparaBilder() {
    if (!bildläge || bildläge.sparar) return;
    var post = bildläge.post;
    var nu = B.nuISO();
    var nyaFiler = bildläge.ordning.filter(function (id) { return bildläge.nya[id]; })
      .map(function (id) { return bildläge.nya[id]; });
    bildläge.sparar = true;
    $("bSpara").disabled = true;
    $("bAvbryt").disabled = true;
    bildFel("");
    try {
      var bilagor = [];
      for (var i = 0; i < nyaFiler.length; i += 1) {
        var f = nyaFiler[i];
        bilagor.push({ id: f.id, fileName: f.fileName, contentType: f.contentType, order: 0,
          sha256: await sha256(f.data), byteCount: f.data.size, addedAt: nu });
      }
      var ny = B.medBilder(post.json, bildläge.ordning, bilagor, nu);
      if (!ny) { $("bilder").close(); visaKlart("Inget ändrades."); return; }
      $("bStatus").textContent = "Sparar …";
      await sparaVersion(post, ny, nyaFiler, function (klara, av) {
        $("bStatus").textContent = "Laddar upp bild " + klara + " av " + av + " …";
      });
      $("bilder").close();
      visaKlart("Bilderna är sparade.");
    } catch (fel) {
      bildFel(felText(fel));
    } finally {
      if (bildläge) {
        bildläge.sparar = false;
        $("bAvbryt").disabled = false;
        $("bSpara").disabled = !bildläge.ordning.length;
      }
      $("bStatus").textContent = "";
    }
  }

  function ritaBilder() {
    var lista = $("nyaBilder");
    lista.textContent = "";
    nya.bilder.forEach(function (b, i) {
      lista.appendChild(el("li", null,
        b.contentType === "application/pdf" ? el("span", { text: "PDF" }) : el("img", { src: b.adress, alt: "Bild " + (i + 1) }),
        el("button", { type: "button", "aria-label": "Ta bort bild " + (i + 1), text: "×", onclick: function () {
          URL.revokeObjectURL(b.adress);
          nya.bilder.splice(i, 1);
          ritaBilder();
        } })));
    });
  }

  /** Sparar ändrade uppgifter i ett befintligt kvitto. */
  async function sparaRedigering() {
    var post = nya.redigerar;
    // Inget ändrat i formuläret: spara inget (annars kunde t.ex. ett uträknat
    // totalbelopp bli en rättelse i historiken utan att något ändrats).
    if (formulärtext() === nya.startform) {
      $("nytt").close();
      visaKlart("Inget ändrades.");
      return;
    }
    var i = 0;
    var form = formuläret();
    // Hela kvittot / bara en del: raderna behåller sina ID:n. Flera delar: varje
    // del bär sitt eget ID, och nya delar får nya.
    var gamla = form.delning === "items" ? [] : nya.radIDn;
    var svar = B.uppgifterFrånFormulär(form, function () { return gamla[i++] || crypto.randomUUID().toUpperCase(); });
    if (svar.fel) { nyttFel(svar.fel); return; }
    nya.sparar = true;
    $("sparaNytt").disabled = true;
    try {
      var alla = läge.kvitton.map(function (k) { return k.json; });
      if (B.ärKomplett(svar.details) && !post.json.voucher && läge.källa.läsÄndradeSedan && läge.källa.lästTid) {
        $("nyttStatus").textContent = "Kontrollerar verifikationsnummer …";
        alla = alla.concat(await läge.källa.läsÄndradeSedan(läge.källa.lästTid));
      }
      var ny = B.medUppgifter(post.json, svar.details, B.nuISO(), alla);
      $("nyttStatus").textContent = "Sparar …";
      var sparad = await sparaVersion(post, ny);
      $("nytt").close();
      var ver = B.verifikation(sparad.json);
      visaKlart(!ny ? "Inget ändrades."
        : sparad.json.status === "done" ? "Ändringen är sparad" + (ver ? " (verifikation " + ver + ")" : "") + "."
        : "Sparat i Att gå igenom – uppgifter saknas eller delarna blir inte totalbeloppet.");
    } catch (fel) {
      if (fel instanceof BondeekonomiDrive.Utloggad) {
        nyttFel("Inloggningen har gått ut. Tryck Logga in igen – det du fyllt i finns kvar.");
        $("loggaInIgen").hidden = false;
      } else {
        nyttFel(felText(fel));
      }
    } finally {
      nya.sparar = false;
      $("nyttStatus").textContent = "";
      $("sparaNytt").disabled = false;
    }
  }

  async function sparaNytt(fyllIn) {
    if (nya.sparar) return;
    if (nya.redigerar) return sparaRedigering();
    nyttFel("");
    if (!nya.bilder.length) { nyttFel("Lägg till minst en bild eller PDF av kvittot."); return; }
    var details = null;
    if (fyllIn) {
      var svar = B.uppgifterFrånFormulär(formuläret());
      if (svar.fel) { nyttFel(svar.fel); return; }
      details = svar.details;
    }
    nya.sparar = true;
    ["sparaNytt", "sparaSenare"].forEach(function (id) { $(id).disabled = true; });
    try {
      var nu = B.nuISO();
      var bilagor = [];
      for (var i = 0; i < nya.bilder.length; i += 1) {
        var b = nya.bilder[i];
        bilagor.push({ id: b.id, fileName: b.fileName, contentType: b.contentType, order: i + 1,
          sha256: await sha256(b.data), byteCount: b.data.size, addedAt: nu });
      }
      var alla = läge.kvitton.map(function (k) { return k.json; });
      if (B.ärKomplett(details) && läge.källa.läsÄndradeSedan && läge.källa.lästTid) {
        // Kvitton som telefonen hunnit spara medan sidan varit öppen, så att
        // verifikationsnumret blir nästa lediga.
        $("nyttStatus").textContent = "Kontrollerar verifikationsnummer …";
        alla = alla.concat(await läge.källa.läsÄndradeSedan(läge.källa.lästTid));
      }
      var json = B.nyttUnderlag(nya.id, nu, bilagor, details, alla);
      var post = await läge.källa.skapaKvitto(json, nya.bilder, function (klara, av) {
        $("nyttStatus").textContent = "Laddar upp bild " + klara + " av " + av + " …";
      });
      läge.kvitton.push(post);
      $("nytt").close();
      var ver = B.verifikation(json);
      $("klart").textContent = json.status === "done"
        ? "Kvittot är sparat" + (ver ? " som verifikation " + ver : "") + "."
        : "Kvittot är sparat i Att gå igenom" + (fyllIn ? " – uppgifter saknas eller delarna blir inte totalbeloppet." : ".");
      $("klart").hidden = false;
      fyllPeriodval();
      rita();
    } catch (fel) {
      if (fel instanceof BondeekonomiDrive.Utloggad) {
        nyttFel("Inloggningen har gått ut. Tryck Logga in igen – det du fyllt i finns kvar.");
        $("loggaInIgen").hidden = false;
      } else {
        nyttFel((fel.message || "Något gick fel.") + " Kvittot är inte sparat – försök igen.");
      }
    } finally {
      nya.sparar = false;
      $("nyttStatus").textContent = "";
      ["sparaNytt", "sparaSenare"].forEach(function (id) { $(id).disabled = false; });
    }
  }

  async function loggaInIgen() {
    try {
      läge.källa.token = await BondeekonomiDrive.loggaIn(konfigureradKlient());
      $("loggaInIgen").hidden = true;
      nyttFel("");
    } catch (fel) {
      nyttFel(fel.message);
    }
  }

  // MARK: Kopplingar

  // MARK: Fullversionen

  /** Nya kvitton kräver fullversionen när betalningen är inställd (inte i exemplet). */
  function kanSkapaNya() {
    if (!(läge.källa instanceof BondeekonomiDrive.DriveKalla) || !BondeekonomiBetalning.inställning()) return true;
    return !läge.tillgång || läge.tillgång.aktiv;
  }

  async function kontrolleraTillgång() {
    var källa = läge.källa;
    if (!(källa instanceof BondeekonomiDrive.DriveKalla) || !BondeekonomiBetalning.inställning()) return null;
    var svar = await BondeekonomiBetalning.tillgång(B.kundID(källa.kontoID));
    if (läge.källa === källa) läge.tillgång = svar;
    return svar;
  }

  function öppnaKöp() {
    var id = B.kundID(läge.källa && läge.källa.kontoID);
    var epost = läge.källa && läge.källa.epost;
    var kort = BondeekonomiBetalning.köplänk(id, epost), faktura = BondeekonomiBetalning.fakturalänk(id, epost);
    $("köpKort").hidden = !kort;
    if (kort) $("köpKort").href = kort;
    $("köpFaktura").hidden = !faktura;
    if (faktura) $("köpFaktura").href = faktura;
    $("köpStatus").textContent = id ? "" : "Kontot kunde inte läsas. Logga ut och in igen.";
    $("köp").showModal();
  }

  async function kontrolleraIgen() {
    $("köpStatus").textContent = "Kontrollerar …";
    var svar = await kontrolleraTillgång();
    if (svar && svar.aktiv) {
      $("köp").close();
      öppnaNytt();
    } else {
      $("köpStatus").textContent = svar ? "Vi hittar ingen betalning än. Det kan ta en minut – försök igen strax. Årsfakturor läggs in när de skickats."
        : "Det gick inte att kontrollera just nu. Kontrollera nätet och försök igen.";
    }
  }

  document.addEventListener("DOMContentLoaded", function () {
    $("stängKöp").addEventListener("click", function () { $("köp").close(); });
    $("köpKontrollera").addEventListener("click", kontrolleraIgen);
  });

  // MARK: Export

  var exportfiler = { adresser: [], filer: [], arbetar: false };

  function släppExportfiler() {
    exportfiler.adresser.forEach(function (a) { URL.revokeObjectURL(a); });
    exportfiler.adresser = [];
    exportfiler.filer = [];
    $("eKlar").hidden = true;
    $("eSkapaRad").hidden = false;
  }

  function öppnaExport() {
    var eÅr = $("eÅr"), eMånad = $("eMånad");
    eÅr.textContent = "";
    Array.prototype.forEach.call($("år").options, function (o) { eÅr.appendChild(el("option", { value: o.value, text: o.text })); });
    eÅr.value = läge.år;
    eMånad.textContent = "";
    Array.prototype.forEach.call($("månad").options, function (o) { eMånad.appendChild(el("option", { value: o.value, text: o.text })); });
    eMånad.value = läge.månad;
    var eKategori = $("eKategori");
    eKategori.textContent = "";
    eKategori.appendChild(el("option", { value: "", text: "Alla kategorier" }));
    B.användaKategorier(läge.kvitton.map(function (k) { return k.json; })).forEach(function (k) {
      eKategori.appendChild(el("option", { value: k.kategori, text: k.namn }));
    });
    eKategori.value = läge.kategori || "";
    if (eKategori.value !== (läge.kategori || "")) eKategori.value = "";
    $("eFel").hidden = true;
    $("eStatus").textContent = "";
    släppExportfiler();
    visaExportval();
    $("export").showModal();
  }

  function exportval() {
    return { år: Number($("eÅr").value), månad: Number($("eMånad").value) || 0,
      medBilder: $("eBilder").checked, medEj: $("eEjGenomgångna").checked, kategori: $("eKategori").value || null };
  }

  function visaExportval() {
    var v = exportval();
    var antal = B.exportAntal(läge.kvitton.map(function (k) { return k.json; }), v.år, v.månad || null, v.kategori);
    var st = function (n) { return n === 1 ? "1 kvitto" : n + " kvitton"; };
    $("eAntal").textContent = "Genomgångna: " + st(antal.klara)
      + (antal.ejGenomgångna ? ". I Att gå igenom: " + st(antal.ejGenomgångna) + "." : ".");
    $("eSammanfattning").textContent = (v.medBilder
      ? "En PDF med momsrapport, verifikationslista och kvittobilder samt en CSV-fil för Excel."
      : "En PDF med momsrapport och verifikationslista (utan bilder) samt en CSV-fil för Excel.")
      + (!v.medEj && antal.ejGenomgångna ? " Kvitton i Att gå igenom tas inte med." : "")
      + (v.kategori ? " Bara kvitton där verksamhetens del har kategorin " + B.kategorinamn(v.kategori) + "." : "");
    släppExportfiler();
  }

  async function skapaExport() {
    if (exportfiler.arbetar) return;
    var v = exportval();
    var namn = B.exportnamn(v.år, v.månad, v.kategori);
    var rubrik = B.exportrubrik(v.år, v.månad, v.kategori);
    var valda = B.exportUrval(läge.kvitton.map(function (k) { return k.json; }), v.år, v.månad || null, v.medEj, v.kategori);
    $("eFel").hidden = true;
    exportfiler.arbetar = true;
    $("eSkapa").disabled = true;
    $("eStatus").textContent = "Skapar filerna …";
    try {
      var csv = BondeekonomiExport.csvFil(valda, namn);
      var pdf = await BondeekonomiExport.pdfFil(valda, { namn: namn, rubrik: rubrik, år: v.år, månad: v.månad, medBilder: v.medBilder, kategori: v.kategori },
        bilagehämtare(),
        function (klara, av) { $("eStatus").textContent = "Lägger in kvittobild " + klara + " av " + av + " …"; });
      exportfiler.filer = [pdf.fil, csv];
      var pdfAdress = URL.createObjectURL(pdf.fil), csvAdress = URL.createObjectURL(csv);
      exportfiler.adresser = [pdfAdress, csvAdress];
      $("ePdf").href = pdfAdress; $("ePdf").download = pdf.fil.name;
      $("eCsv").href = csvAdress; $("eCsv").download = csv.name;
      $("eDela").hidden = !(navigator.canShare && navigator.canShare({ files: exportfiler.filer }));
      $("eSkapaRad").hidden = true;
      $("eKlar").hidden = false;
      var text = (valda.length === 1 ? "1 kvitto" : valda.length + " kvitton") + " i filerna.";
      if (pdf.saknade.length) {
        text += " " + (pdf.saknade.length === 1 ? "1 kvittobild" : pdf.saknade.length + " kvittobilder")
          + " kunde inte läsas och saknas: " + pdf.saknade.join(", ") + ".";
      }
      $("eStatus").textContent = text;
    } catch (fel) {
      $("eStatus").textContent = "";
      $("eFel").textContent = fel instanceof BondeekonomiDrive.Utloggad ? fel.message
        : "Filerna kunde inte skapas. " + (fel && fel.message ? fel.message : "");
      $("eFel").hidden = false;
    } finally {
      exportfiler.arbetar = false;
      $("eSkapa").disabled = false;
    }
  }

  /** Ger bilagans bytes (Uint8Array) för PDF:en, från Drive eller exemplet. */
  function bilagehämtare() {
    var poster = {};
    läge.kvitton.forEach(function (k) { poster[k.json.id] = k; });
    return async function (json, bilaga) {
      var filID = poster[json.id] && poster[json.id].filer[bilaga.fileName];
      if (!filID) throw new Error("Filen saknas i Google Drive.");
      var adress = await läge.källa.fil(filID, bilaga.contentType);
      if (adress.indexOf("data:") === 0) {
        return new TextEncoder().encode(decodeURIComponent(adress.slice(adress.indexOf(",") + 1)));
      }
      return new Uint8Array(await (await fetch(adress)).arrayBuffer());
    };
  }

  // MARK: Dela med revisorn (revisorsmappen i Drive, samma som appen)

  var revisor = { arbetar: false, mapp: null };
  var REVISORSNAMN = "Bondeekonomi – kvitton till revisorn";

  function revisorFel(text) { $("rFel").textContent = text || ""; $("rFel").hidden = !text; }
  function revisorArbetar(på, text) {
    revisor.arbetar = på;
    ["rDela", "rUppdatera"].forEach(function (id) { $(id).disabled = på; });
    $("rStatus").textContent = text || "";
  }

  function ritaDelningar(lista) {
    var ul = $("rDelningar");
    ul.textContent = "";
    lista.forEach(function (d) {
      ul.appendChild(el("li", null, el("span", { text: d.namn ? d.namn + " (" + d.epost + ")" : d.epost }),
        el("button", { type: "button", class: "länkknapp", text: "Sluta dela", onclick: function () { slutaDelaMed(d); } })));
    });
  }

  async function öppnaRevisor() {
    if (!kanSkapaNya()) { öppnaKöp(); return; }
    revisorFel("");
    $("rEpost").value = "";
    $("revisor").showModal();
    revisorArbetar(true, "Läser …");
    try {
      var mapp = await läge.källa.befintligRevisorsmapp();
      revisor.mapp = mapp ? mapp.id : null;
      $("rMappnamn").value = mapp ? mapp.name : REVISORSNAMN;
      ritaDelningar(mapp ? await läge.källa.delningar(mapp.id) : []);
      revisorArbetar(false, "");
    } catch (e) {
      revisorArbetar(false, "");
      revisorFel(felText(e));
    }
  }

  /** Skapar PDF och CSV för varje år och laddar upp dem. */
  async function fyllRevisorsmapp() {
    var namn = $("rMappnamn").value.trim().slice(0, 100) || REVISORSNAMN;
    $("rMappnamn").value = namn;
    var mapp = await läge.källa.revisorsmapp(namn);
    revisor.mapp = mapp;
    var alla = läge.kvitton.map(function (k) { return k.json; });
    var åren = B.revisorsår(alla);
    var hämta = bilagehämtare();
    for (var i = 0; i < åren.length; i += 1) {
      var år = åren[i];
      $("rStatus").textContent = "Skapar och laddar upp " + år + " (" + (i + 1) + " av " + åren.length + ") …";
      var valda = B.exportUrval(alla, år, null, true);
      var filnamn = "Bondeekonomi " + år;
      var pdf = await BondeekonomiExport.pdfFil(valda, { namn: filnamn, rubrik: String(år), år: år, månad: 0, medBilder: true }, hämta);
      await läge.källa.laddaUppRevisorsfil(pdf.fil, filnamn + ".pdf", "application/pdf", mapp);
      await läge.källa.laddaUppRevisorsfil(BondeekonomiExport.csvFil(valda, filnamn), filnamn + ".csv", "text/csv", mapp);
    }
    var läsMig = new Blob([B.läsMig(åren, B.tidtext(new Date()))], { type: "text/plain" });
    await läge.källa.laddaUppRevisorsfil(läsMig, "Läs mig.txt", "text/plain", mapp);
    // År som inte längre har kvitton: deras gamla filer läggs i papperskorgen.
    var filer = await läge.källa.revisorsfiler(mapp);
    var gamla = B.föråldradeRevisorsfiler(filer.map(function (f) { return f.name; }), åren);
    for (var j = 0; j < filer.length; j += 1) {
      if (gamla.indexOf(filer[j].name) >= 0) await läge.källa.läggIPapperskorgen(filer[j].id);
    }
    return mapp;
  }

  async function uppdateraRevisorsmapp() {
    if (revisor.arbetar) return;
    revisorFel("");
    revisorArbetar(true, "Skapar filerna …");
    try {
      await fyllRevisorsmapp();
      revisorArbetar(false, "Mappen är uppdaterad.");
    } catch (e) {
      revisorArbetar(false, "");
      revisorFel("Revisorsmappen kunde inte uppdateras. " + felText(e));
    }
  }

  async function delaMedRevisor() {
    if (revisor.arbetar) return;
    var epost = $("rEpost").value.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(epost)) { revisorFel("Skriv revisorns e-postadress, t.ex. namn@byran.se."); return; }
    revisorFel("");
    revisorArbetar(true, "Skapar filerna …");
    try {
      var mapp = await fyllRevisorsmapp();
      $("rStatus").textContent = "Delar mappen …";
      await läge.källa.dela(mapp, epost,
        "Här är mina kvitton från Bondeekonomi, med PDF och CSV för varje år. Mappen uppdateras från min app.");
      ritaDelningar(await läge.källa.delningar(mapp));
      $("rEpost").value = "";
      revisorArbetar(false, "Delat. Revisorn får ett mejl från Google med en länk.");
    } catch (e) {
      revisorArbetar(false, "");
      revisorFel("Mappen kunde inte delas. " + felText(e));
    }
  }

  async function slutaDelaMed(d) {
    if (revisor.arbetar || !revisor.mapp) return;
    if (!window.confirm("Sluta dela med " + (d.epost || d.namn) + "? Personen kommer inte längre åt mappen.")) return;
    revisorArbetar(true, "Tar bort tillgången …");
    try {
      await läge.källa.slutaDela(revisor.mapp, d.id);
      ritaDelningar(await läge.källa.delningar(revisor.mapp));
      revisorArbetar(false, "");
    } catch (e) {
      revisorArbetar(false, "");
      revisorFel("Tillgången kunde inte tas bort. " + felText(e));
    }
  }

  async function delaExport() {
    try {
      await navigator.share({ files: exportfiler.filer, title: exportfiler.filer[0].name });
    } catch (fel) {
      if (fel && fel.name === "AbortError") return;
      $("eFel").textContent = "Det gick inte att dela. Ladda ned filerna i stället.";
      $("eFel").hidden = false;
    }
  }

  document.addEventListener("DOMContentLoaded", function () {
    $("exportera").addEventListener("click", öppnaExport);
    $("revisorKnapp").addEventListener("click", öppnaRevisor);
    $("stängRevisor").addEventListener("click", function () { if (!revisor.arbetar) $("revisor").close(); });
    $("revisor").addEventListener("cancel", function (e) { if (revisor.arbetar) e.preventDefault(); });
    $("rDela").addEventListener("click", delaMedRevisor);
    $("rUppdatera").addEventListener("click", uppdateraRevisorsmapp);
    $("stängExport").addEventListener("click", function () { if (!exportfiler.arbetar) $("export").close(); });
    $("export").addEventListener("cancel", function (e) { if (exportfiler.arbetar) e.preventDefault(); });
    $("export").addEventListener("close", släppExportfiler);
    ["eÅr", "eMånad", "eBilder", "eEjGenomgångna", "eKategori"].forEach(function (id) { $(id).addEventListener("change", visaExportval); });
    $("eSkapa").addEventListener("click", skapaExport);
    $("eDela").addEventListener("click", delaExport);
  });

  // "Lägg på hemskärmen": sidans egna filer sparas för att öppnas utan täckning
  // (sw.js). Inga kvitton sparas i webbläsaren.
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
    window.addEventListener("load", function () { navigator.serviceWorker.register("sw.js").catch(function () {}); });
  }

  document.addEventListener("DOMContentLoaded", function () {
    $("loggaIn").addEventListener("click", loggaIn);
    // Börja hämta Googles skript redan när man siktar på knappen, så att
    // inloggningsfönstret öppnas direkt vid klicket.
    ["pointerenter", "focus", "touchstart"].forEach(function (händelse) {
      $("loggaIn").addEventListener(händelse, function () {
        if (konfigureradKlient()) BondeekonomiDrive.laddaGoogle().catch(function () {});
      }, { passive: true });
    });
    $("loggaUt").addEventListener("click", loggaUt);
    $("flikKvitton").addEventListener("click", function () { väljFlik("kvitton"); });
    $("flikSummering").addEventListener("click", function () { väljFlik("summering"); });
    $("år").addEventListener("change", function (e) { läge.år = Number(e.target.value); rita(); });
    $("månad").addEventListener("change", function (e) { läge.månad = Number(e.target.value); rita(); });
    $("sök").addEventListener("input", function (e) { läge.sök = e.target.value; rita(); });
    $("visa").addEventListener("change", function (e) { läge.visa = e.target.value; rita(); });
    $("kategori").addEventListener("change", function (e) { läge.kategori = e.target.value; rita(); });
    $("sortering").addEventListener("change", function (e) { läge.sortering = e.target.value; rita(); });
    $("stängDetalj").addEventListener("click", function () { $("detalj").close(); });
    $("detalj").addEventListener("close", function () { sättAdress(null); });
    window.addEventListener("hashchange", öppnaFrånAdress);
    $("detalj").addEventListener("click", function (e) { if (e.target === $("detalj")) $("detalj").close(); });

    $("nyttKvitto").addEventListener("click", function () { if (kanSkapaNya()) öppnaNytt(); else öppnaKöp(); });
    $("stängNytt").addEventListener("click", function () { if (!nya.sparar) $("nytt").close(); });
    $("nytt").addEventListener("cancel", function (e) { if (nya.sparar) e.preventDefault(); });
    $("fota").addEventListener("change", function (e) { läggTillFiler(Array.from(e.target.files)); e.target.value = ""; });
    $("väljFil").addEventListener("change", function (e) { läggTillFiler(Array.from(e.target.files)); e.target.value = ""; });
    Array.prototype.forEach.call(document.querySelectorAll('input[name="riktning"]'), function (r) { r.addEventListener("change", bytRiktning); });
    $("fDelning").addEventListener("change", bytDelning);
    $("fTotal").addEventListener("input", räknaMoms);
    $("fSats").addEventListener("change", function () { nya.satsVald = true; räknaMoms(); });
    $("fMoms").addEventListener("input", function () { nya.momsFörHand = $("fMoms").value.trim() !== ""; });
    $("fKategori").addEventListener("change", väljKategori);
    $("fRaderTotal").addEventListener("input", visaRadsumma);
    $("läggTillDel").addEventListener("click", läggTillDel);
    $("nyttFormulär").addEventListener("submit", function (e) { e.preventDefault(); sparaNytt(true); });
    $("sparaSenare").addEventListener("click", function () { sparaNytt(false); });
    $("loggaInIgen").addEventListener("click", loggaInIgen);
    $("stängBilder").addEventListener("click", function () { if (!(bildläge && bildläge.sparar)) $("bilder").close(); });
    $("bAvbryt").addEventListener("click", function () { if (!(bildläge && bildläge.sparar)) $("bilder").close(); });
    $("bilder").addEventListener("cancel", function (e) { if (bildläge && bildläge.sparar) e.preventDefault(); });
    $("bilder").addEventListener("close", släppNyaBildfiler);
    $("bFota").addEventListener("change", function (e) { läggTillBildfiler(Array.from(e.target.files)); e.target.value = ""; });
    $("bVäljFil").addEventListener("change", function (e) { läggTillBildfiler(Array.from(e.target.files)); e.target.value = ""; });
    $("bSpara").addEventListener("click", sparaBilder);
    $("stängPolicynotis").addEventListener("click", function () { $("policynotis").hidden = true; });

    if (new URLSearchParams(location.search).has("demo")) {
      $("demoband").hidden = false;
      starta(new BondeekonomiDemo.DemoKalla());
    }
  });
})();
