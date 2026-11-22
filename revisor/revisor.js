// Revisorssidan (Bondeekonomi Plus): logga in med e-postlänk, svara på inbjudningar, välja
// kund, gå igenom kundens kvitton (filter, kategori, sök), se bilder, skriva kommentarer och
// exportera PDF och CSV. Samma regler och texter som appen (logik.js, export.js).
// Avstängd tills `plus` fylls i konfig.js; ?demo visar påhittade kunder.
"use strict";

(function () {
  var B = Bondeekonomi;
  var MÅNADER = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
  var läge = { källa: null, kund: null, kvitton: [], kommentarer: [], år: new Date().getFullYear() };

  function $(id) { return document.getElementById(id); }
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
  function visa(vy) { ["inloggning", "kunder", "kund"].forEach(function (id) { $(id).hidden = id !== vy; }); }
  function visaFel(text) { $("fel").textContent = text || ""; $("fel").hidden = !text; }
  function datumtext(t) { var d = String(t || "").split("-"); return d.length === 3 ? Number(d[2]) + " " + MÅNADER[d[1] - 1] + " " + d[0] : t; }
  function feltext(e) {
    if (e && e.status === 401) { setTimeout(loggaUt, 0); return "Inloggningen har gått ut. Logga in igen."; }
    return (e && e.message) || "Något gick fel. Försök igen.";
  }

  // MARK: Inloggning

  function konfig() { var k = window.BONDEEKONOMI_KONFIG || {}; return k.plus && k.plus.supabaseUrl ? k.plus : null; }

  async function starta() {
    var demo = new URLSearchParams(location.search).has("demo");
    if (demo) {
      $("demoband").hidden = false;
      return inloggad(new BondeekonomiPlus.DemoRevisor());
    }
    var k = konfig();
    if (!k) { $("stängt").hidden = false; return; }
    $("länkform").hidden = false;
    var källa = new BondeekonomiPlus.PlusKalla(k);
    if (källa.taEmotLänk(location.hash)) {
      history.replaceState(null, "", location.pathname); // token ur adressfältet direkt
      return inloggad(källa);
    }
  }

  async function skickaLänk(e) {
    e.preventDefault();
    var epost = $("epost").value.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(epost)) { $("länkstatus").textContent = "Skriv din e-postadress."; return; }
    $("skickaLänk").disabled = true;
    try {
      await new BondeekonomiPlus.PlusKalla(konfig()).skickaLänk(epost, location.origin + location.pathname);
      $("länkstatus").textContent = "Klart. Öppna länken i mejlet på den här datorn.";
    } catch (fel) {
      $("länkstatus").textContent = feltext(fel);
    } finally {
      $("skickaLänk").disabled = false;
    }
  }

  async function inloggad(källa) {
    läge.källa = källa;
    try {
      $("kontonamn").textContent = await källa.konto();
      $("konto").hidden = false;
      await visaKunder();
    } catch (fel) {
      läge.källa = null;
      visa("inloggning");
      visaFel(feltext(fel));
    }
  }

  async function loggaUt() {
    if (läge.källa) { await läge.källa.loggaUt(); läge.källa.glöm(); }
    läge = { källa: null, kund: null, kvitton: [], kommentarer: [], år: new Date().getFullYear() };
    $("konto").hidden = true;
    if ($("detalj").open) $("detalj").close();
    visa("inloggning");
  }

  // MARK: Kunder

  async function visaKunder() {
    visaFel("");
    var [inbjudningar, kunder] = await Promise.all([läge.källa.inbjudningar(), läge.källa.kunder()]);
    var ruta = $("inbjudningar");
    ruta.textContent = "";
    (inbjudningar || []).forEach(function (i) {
      ruta.appendChild(el("div", { class: "kort inbjudan" },
        el("p", null, el("strong", { text: i.business_name }), " bjuder in dig att se sina kvitton."),
        el("div", { class: "knapprad" },
          el("button", { type: "button", class: "knapp liten-knapp", text: "Gå med", onclick: function () { svara(i.id, true); } }),
          el("button", { type: "button", class: "knapp sekundär liten-knapp", text: "Avböj", onclick: function () { svara(i.id, false); } }))));
    });
    var lista = $("kundlista");
    lista.textContent = "";
    if (!kunder.length) {
      lista.appendChild(el("p", { class: "tomt", text: "Inga kunder än. När en kund bjuder in dig syns inbjudan här." }));
    }
    kunder.forEach(function (k) {
      lista.appendChild(el("button", { type: "button", class: "kvitto kund", onclick: function () { öppnaKund(k); } },
        el("span", { class: "titel", text: k.name }),
        el("span", { class: "under", text: k.owner_id && k.owner_id === läge.källa.användarID ? "Din egen verksamhet" : "Kund" })));
    });
    visa("kunder");
  }

  async function svara(id, ja) {
    try {
      await läge.källa.svara(id, ja);
      await visaKunder();
    } catch (fel) { visaFel(feltext(fel)); }
  }

  async function öppnaKund(kund) {
    visaFel("");
    try {
      var [kvitton, kommentarer] = await Promise.all([läge.källa.kvitton(kund.id), läge.källa.kommentarer(kund.id)]);
      läge.kund = kund;
      läge.kvitton = kvitton;
      läge.kommentarer = kommentarer;
      $("kundnamn").textContent = kund.name;
      var åren = B.år(kvitton.map(function (k) { return k.json; }), new Date().getFullYear());
      läge.år = åren[0];
      $("år").textContent = "";
      åren.forEach(function (å) { $("år").appendChild(el("option", { value: å, text: String(å) })); });
      $("år").value = läge.år;
      fyllKategorier();
      $("exportstatus").textContent = "";
      rita();
      visa("kund");
    } catch (fel) { visaFel(feltext(fel)); }
  }

  function fyllKategorier() {
    var val = $("kategori"), vald = val.value;
    val.textContent = "";
    val.appendChild(el("option", { value: "", text: "Alla kategorier" }));
    B.användaKategorier(läge.kvitton.map(function (k) { return k.json; })).forEach(function (k) {
      val.appendChild(el("option", { value: k.kategori, text: k.namn }));
    });
    val.value = vald && Array.prototype.some.call(val.options, function (o) { return o.value === vald; }) ? vald : "";
  }

  // MARK: Kvitton

  function kommentarerFör(id) {
    var nyckel = String(id).toUpperCase();
    return läge.kommentarer.filter(function (k) { return String(k.receipt_id).toUpperCase() === nyckel; });
  }

  function urval() {
    var visaVal = $("visa").value, kategori = $("kategori").value, sök = $("sök").value;
    var alla = läge.kvitton.map(function (k) { return k.json; });
    return B.sorterade(alla, false)
      .filter(function (j) { return B.iPeriod(B.datum(j), läge.år, null); })
      .filter(function (j) { return visaVal === "kommenterade" ? kommentarerFör(j.id).length > 0 : B.passarFilter(j, { visa: visaVal, kategori: kategori }); })
      .filter(function (j) { return !(visaVal === "kommenterade" && kategori) || B.passarFilter(j, { kategori: kategori }); })
      .filter(function (j) { return B.matchar(j, sök); });
  }

  function rita() {
    var poster = {};
    läge.kvitton.forEach(function (k) { poster[k.json.id] = k; });
    var synliga = urval();
    var kategori = $("kategori").value;
    // Verksamhetens del av de genomgångna, utgifter och inkomster var för sig (i vald kategori).
    var summor = { expense: [0, 0], income: [0, 0] };
    synliga.forEach(function (j) {
      if (j.status !== "done") return;
      var sida = summor[(j.details || {}).direction === "income" ? "income" : "expense"];
      B.verksamhetsrader(j).forEach(function (r) {
        if (kategori && B.kategori(r.category) !== kategori) return;
        sida[0] += r.amountMinor; sida[1] += r.vatMinor;
      });
    });
    var delar = [synliga.length === 1 ? "1 kvitto" : synliga.length + " kvitton"];
    if (summor.expense[0]) delar.push("utgifter " + B.beloppMedValuta(summor.expense[0]) + " (moms " + B.beloppMedValuta(summor.expense[1]) + ")");
    if (summor.income[0]) delar.push("inkomster " + B.beloppMedValuta(summor.income[0]) + " (moms " + B.beloppMedValuta(summor.income[1]) + ")");
    $("summa").textContent = "";
    $("summa").appendChild(el("p", { class: "antal", role: "status" },
      delar.join(" · ") + (kategori ? " – " + B.kategorinamn(kategori) : "") + ". Belopp inkl. moms, verksamhetens del."));
    var lista = el("div", { class: "lista" });
    synliga.forEach(function (json) {
      var d = json.details || {};
      var ver = B.verifikation(json);
      var antal = kommentarerFör(json.id).length;
      var kategorier = B.verksamhetsrader(json).map(function (r) { return B.kategorinamn(r.category); })
        .filter(function (n, i, a) { return a.indexOf(n) === i; });
      lista.appendChild(el("button", { type: "button", class: "kvitto", onclick: function () { visaDetalj(poster[json.id]); } },
        el("span", { class: "datum" }, ver ? el("span", { class: "ver", text: "Ver " + ver }) : null, datumtext(B.datum(json))),
        el("span", null,
          el("span", { class: "titel" }, d.counterparty || d.description || "Kvitto",
            json.status === "toReview" ? el("span", { class: "märke orange", text: "Att gå igenom" }) : null,
            antal ? el("span", { class: "märke grön", text: antal === 1 ? "1 kommentar" : antal + " kommentarer" }) : null),
          el("span", { class: "under", text: kategorier.join(" · ") })),
        el("span", { class: "belopp" + (d.direction === "income" ? " inkomst" : ""),
          text: d.lines && d.lines.length ? B.beloppMedValuta(B.summa(json)) : "" })));
    });
    $("kvittolista").textContent = "";
    $("kvittolista").appendChild(synliga.length ? lista : el("p", { class: "tomt", text: "Inga kvitton matchar." }));
  }

  // MARK: Detalj med kommentarer

  function visaDetalj(post) {
    var json = post.json, d = json.details || {};
    var inn = $("detaljinnehåll");
    inn.textContent = "";
    var ver = B.verifikation(json);
    if (ver) inn.appendChild(el("p", { class: "detalj-ver", text: "Ver " + ver }));
    inn.appendChild(el("h2", { id: "detaljrubrik", text: d.counterparty || d.description || "Kvitto" }));
    var dl = el("dl", { class: "uppgifter" });
    function rad(e, v) { if (v) dl.append(el("dt", { text: e }), el("dd", { text: v })); }
    rad("Status", json.status === "done" ? "Genomgånget" : "Att gå igenom");
    rad("Datum", datumtext(B.datum(json)));
    rad("Typ", d.lines && d.lines.length ? (d.direction === "income" ? "Inkomst" : "Utgift") : "");
    rad("Avser", d.description);
    if (d.totalMinor != null) rad("Kvittots totalbelopp", B.beloppMedValuta(d.totalMinor));
    rad("Anteckning", d.note);
    inn.appendChild(dl);
    if (d.lines && d.lines.length) {
      inn.appendChild(el.apply(null, ["ul", { class: "rader" }].concat(d.lines.map(function (r) {
        return el("li", { class: r.business ? "" : "privat" },
          el("span", { class: "radtitel", text: r.text || B.kategorinamn(r.category) }),
          el("span", { class: "radbelopp", text: B.beloppMedValuta(r.amountMinor) }),
          el("span", { class: "radinfo", text: (r.text ? B.kategorinamn(r.category) + " · " : "") + "moms " + r.vatRate + " %: " + B.beloppMedValuta(r.vatMinor) }),
          !r.business ? el("span", { class: "märke grå", text: "Privat – räknas inte" }) : null,
          r.uncertain ? el("span", { class: "märke orange", text: "Fråga revisorn" }) : null);
      }))));
    }
    B.rättelserader(json).forEach(function (t) { inn.appendChild(el("p", { class: "liten", text: t })); });

    // Kommentarer
    inn.appendChild(el("h3", { text: "Kommentarer" }));
    var lista = el("ul", { class: "kommentarer" });
    kommentarerFör(json.id).forEach(function (k) {
      var när = new Date(k.created_at).toLocaleString("sv-SE", { dateStyle: "medium", timeStyle: "short" });
      lista.appendChild(el("li", null,
        el("p", { class: "liten" }, el("strong", { text: k.author_name }), " · " + när),
        el("p", { text: k.body }),
        k.author_id && k.author_id === läge.källa.användarID
          ? el("button", { type: "button", class: "länkknapp", text: "Ta bort", onclick: function () { taBort(k, post); } }) : null));
    });
    inn.appendChild(lista);
    var fält = el("textarea", { rows: "3", maxlength: "2000", "aria-label": "Ny kommentar", placeholder: "T.ex. Är hundgodiset borttaget?" });
    var status = el("p", { class: "liten", role: "status" });
    inn.appendChild(el("div", { class: "formulär" }, fält,
      el("button", { type: "button", class: "knapp liten-knapp", text: "Skicka kommentar", onclick: function () { kommentera(post, fält, status); } }),
      status));
    inn.appendChild(el("p", { class: "liten", text: "Kunden ser kommentaren i Bondeekonomi. Kvittot ändras inte." }));

    var bilder = el("div", { class: "bilder" });
    (json.attachments || []).slice().sort(function (a, b) { return a.order - b.order; }).forEach(function (bilaga) {
      var plats = el("div", { class: "bildplats", text: "Laddar bild …" });
      bilder.appendChild(plats);
      var id = post.filer[bilaga.fileName];
      if (!id) { plats.textContent = "Bilden finns inte."; return; }
      läge.källa.fil(id, bilaga.contentType).then(function (adress) {
        plats.replaceWith(el("a", { href: adress, target: "_blank", rel: "noopener" },
          bilaga.contentType === "application/pdf" ? el("span", { class: "bildplats", text: "Öppna PDF (bild " + bilaga.order + ")" })
            : el("img", { src: adress, alt: "Kvittobild " + bilaga.order, loading: "lazy" })));
      }).catch(function () { plats.textContent = "Bilden kunde inte laddas."; });
    });
    inn.appendChild(bilder);
    inn.appendChild(el("p", { class: "liten", text: "Underlags-ID " + json.id }));
    if (!$("detalj").open) $("detalj").showModal();
  }

  async function kommentera(post, fält, status) {
    var text = fält.value.trim();
    if (!text) { status.textContent = "Skriv en kommentar."; return; }
    status.textContent = "Skickar …";
    try {
      await läge.källa.kommentera(läge.kund.id, post.json.id, text);
      läge.kommentarer = await läge.källa.kommentarer(läge.kund.id);
      rita();
      visaDetalj(post);
    } catch (fel) { status.textContent = feltext(fel); }
  }

  async function taBort(kommentar, post) {
    if (!window.confirm("Ta bort din kommentar?")) return;
    try {
      await läge.källa.taBortKommentar(kommentar.id);
      läge.kommentarer = await läge.källa.kommentarer(läge.kund.id);
      rita();
      visaDetalj(post);
    } catch (fel) { visaFel(feltext(fel)); }
  }

  // MARK: Export (samma PDF och CSV som appen)

  async function exportera() {
    var kategori = $("kategori").value || null;
    var alla = läge.kvitton.map(function (k) { return k.json; });
    var valda = B.exportUrval(alla, läge.år, null, true, kategori);
    var namn = läge.kund.name.replace(/[\/\\:*?"<>|]/g, "-") + " – " + B.exportnamn(läge.år, 0, kategori);
    var poster = {};
    läge.kvitton.forEach(function (k) { poster[k.json.id] = k; });
    $("exportera").disabled = true;
    $("exportstatus").textContent = "Skapar filerna …";
    try {
      var pdf = await BondeekonomiExport.pdfFil(valda, { namn: namn, rubrik: läge.kund.name + " " + B.exportrubrik(läge.år, 0, kategori),
        år: läge.år, månad: 0, medBilder: true, kategori: kategori }, async function (json, bilaga) {
        var id = poster[json.id] && poster[json.id].filer[bilaga.fileName];
        if (!id) throw new Error("Bilden saknas.");
        var adress = await läge.källa.fil(id, bilaga.contentType);
        if (adress.indexOf("data:") === 0) return new TextEncoder().encode(decodeURIComponent(adress.slice(adress.indexOf(",") + 1)));
        return new Uint8Array(await (await fetch(adress)).arrayBuffer());
      });
      [pdf.fil, BondeekonomiExport.csvFil(valda, namn)].forEach(function (fil) {
        var a = el("a", { href: URL.createObjectURL(fil), download: fil.name });
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000);
      });
      $("exportstatus").textContent = (valda.length === 1 ? "1 kvitto" : valda.length + " kvitton") + " i filerna."
        + (pdf.saknade.length ? " Saknas: " + pdf.saknade.join(", ") + "." : "");
    } catch (fel) {
      $("exportstatus").textContent = "Filerna kunde inte skapas. " + feltext(fel);
    } finally {
      $("exportera").disabled = false;
    }
  }

  document.addEventListener("DOMContentLoaded", function () {
    $("länkform").addEventListener("submit", skickaLänk);
    $("loggaUt").addEventListener("click", loggaUt);
    $("tillbaka").addEventListener("click", function () { visaKunder().catch(function (e) { visaFel(feltext(e)); }); });
    $("år").addEventListener("change", function (e) { läge.år = Number(e.target.value); rita(); });
    ["visa", "kategori"].forEach(function (id) { $(id).addEventListener("change", rita); });
    $("sök").addEventListener("input", rita);
    $("exportera").addEventListener("click", exportera);
    $("stängDetalj").addEventListener("click", function () { $("detalj").close(); });
    $("detalj").addEventListener("click", function (e) { if (e.target === $("detalj")) $("detalj").close(); });
    starta();
  });
})();
