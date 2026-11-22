// Export till redovisningshjälpen: PDF (momsrapport, verifikationslista,
// kvittorna och kvittobilderna) och CSV för Excel. Samma innehåll som appens
// export (Export.swift). PDF:en ritas med pdf-lib (vendor/, MIT-licens), som
// laddas först när någon exporterar. Allt görs i webbläsaren – inget skickas
// någonstans. Originalfilerna i Drive ändras inte.
"use strict";

var BondeekonomiExport = (function () {
  var B = Bondeekonomi;
  var SIDA = { bredd: 595, höjd: 842 }; // A4
  var MARGINAL = 40;

  // pdf-lib ligger bredvid export.js (app/vendor), även när revisorssidan använder filen.
  var BAS = document.currentScript && document.currentScript.src ? new URL(".", document.currentScript.src).href : "";
  var pdfLibLaddas = null;
  function laddaPdfLib() {
    if (window.PDFLib) return Promise.resolve(window.PDFLib);
    if (pdfLibLaddas) return pdfLibLaddas;
    pdfLibLaddas = new Promise(function (lös, avvisa) {
      var skript = document.createElement("script");
      skript.src = BAS + "vendor/pdf-lib.min.js";
      skript.onload = function () { lös(window.PDFLib); };
      skript.onerror = function () { pdfLibLaddas = null; avvisa(new Error("PDF-verktyget kunde inte laddas. Kontrollera nätet och försök igen.")); };
      document.head.appendChild(skript);
    });
    return pdfLibLaddas;
  }

  /** CSV med BOM, så att å, ä och ö blir rätt i svenska Excel. */
  function csvFil(underlag, namn) {
    return new File(["﻿" + B.csv(underlag)], namn + ".csv", { type: "text/csv;charset=utf-8" });
  }

  /** Reserv när createImageBitmap inte klarar formatet (t.ex. SVG). */
  async function bildelement(blob) {
    var adress = URL.createObjectURL(blob);
    try {
      var img = new Image();
      img.src = adress;
      await img.decode();
      return img;
    } finally {
      URL.revokeObjectURL(adress);
    }
  }

  /** Bilden nedskalad (högst 1600 px, JPEG 0,7) som i appens PDF, rätt vänd. */
  async function nedskalad(bytes, typ) {
    // Exempelläget har ritade (SVG) kvitton i stället för foton.
    if (bytes[0] === 0x3C) typ = "image/svg+xml";
    var bild;
    try {
      bild = await createImageBitmap(new Blob([bytes], { type: typ }), { imageOrientation: "from-image" });
    } catch (e) {
      bild = await bildelement(new Blob([bytes], { type: typ }));
    }
    var w = bild.naturalWidth || bild.width, h = bild.naturalHeight || bild.height;
    if (!w || !h) throw new Error("Tom bild.");
    var skala = Math.min(1, 1600 / Math.max(w, h));
    var duk = document.createElement("canvas");
    duk.width = Math.max(1, Math.round(w * skala));
    duk.height = Math.max(1, Math.round(h * skala));
    var ctx = duk.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, duk.width, duk.height);
    ctx.drawImage(bild, 0, 0, duk.width, duk.height);
    if (bild.close) bild.close();
    var blob = await new Promise(function (lös) { duk.toBlob(lös, "image/jpeg", 0.7); });
    if (!blob) throw new Error("Bilden kunde inte göras om.");
    return new Uint8Array(await blob.arrayBuffer());
  }

  /**
   * Skapar PDF:en. `hämta(json, bilaga)` ger filens bytes (Uint8Array) eller
   * kastar. Returnerar { fil, saknade } där `saknade` är bilder som inte gick
   * att läsa – de får en tydlig ruta i PDF:en i stället för att tyst saknas.
   */
  async function pdfFil(underlag, val, hämta, framsteg) {
    var L = await laddaPdfLib();
    var dok = await L.PDFDocument.create();
    dok.setTitle("Bondeekonomi – underlag " + val.rubrik);
    dok.setCreator("Bondeekonomi");
    dok.setProducer("Bondeekonomi");
    var f = {
      vanlig: await dok.embedFont(L.StandardFonts.Helvetica),
      fet: await dok.embedFont(L.StandardFonts.HelveticaBold),
      kursiv: await dok.embedFont(L.StandardFonts.HelveticaOblique),
      mono: await dok.embedFont(L.StandardFonts.Courier),
      monofet: await dok.embedFont(L.StandardFonts.CourierBold),
    };
    var STIL = {
      rubrik: [f.fet, 18], fet: [f.fet, 11], vanlig: [f.vanlig, 10], liten: [f.vanlig, 9],
      kursiv: [f.kursiv, 10], litenkursiv: [f.kursiv, 9], mono: [f.vanlig, 10], monofet: [f.fet, 10],
      monoliten: [f.mono, 8.5], monolitenfet: [f.monofet, 8.5], stor: [f.fet, 20],
    };
    var FÄRG = {
      svart: L.rgb(0, 0, 0), grå: L.rgb(0.33, 0.33, 0.33),
      orange: L.rgb(1, 0.58, 0), röd: L.rgb(1, 0.23, 0.19),
    };

    // Standardtypsnitten klarar svenska tecken men inte allt (t.ex. emoji):
    // sådant byts mot "?" i stället för att exporten misslyckas.
    function säker(text, font) {
      try { font.widthOfTextAtSize(text, 10); return text; } catch (e) { /* tecken för tecken nedan */ }
      return Array.from(text).map(function (tecken) {
        try { font.widthOfTextAtSize(tecken, 10); return tecken; } catch (e) { return "?"; }
      }).join("");
    }

    var bredd = SIDA.bredd - 2 * MARGINAL;
    var nederkant = SIDA.höjd - MARGINAL;
    var sida = null, y = 0;
    function nyttBlad() { sida = dok.addPage([SIDA.bredd, SIDA.höjd]); y = MARGINAL; }

    /** Delar text i rader som ryms i bredden (helst vid mellanslag, annars mitt i ord). */
    function rader(text, font, storlek) {
      var ut = [];
      String(text).split(/\r\n|\r|\n/).forEach(function (stycke) {
        var ord = stycke.match(/ *[^ ]+ */g) || [""];
        var rad = "";
        ord.forEach(function (o) {
          if (font.widthOfTextAtSize(rad + o, storlek) <= bredd) { rad += o; return; }
          if (rad) { ut.push(rad.replace(/ +$/, "")); rad = ""; }
          while (font.widthOfTextAtSize(o, storlek) > bredd) {
            var n = o.length;
            while (n > 1 && font.widthOfTextAtSize(o.slice(0, n), storlek) > bredd) n -= 1;
            ut.push(o.slice(0, n));
            o = o.slice(n);
          }
          rad = o;
        });
        ut.push(rad.replace(/ +$/, ""));
      });
      return ut;
    }

    function skriv(text, stilnamn, färgnamn) {
      var stil = STIL[stilnamn] || STIL.vanlig;
      var font = stil[0], storlek = stil[1];
      var radhöjd = Math.ceil(storlek * 1.2);
      rader(säker(text, font), font, storlek).forEach(function (rad) {
        if (y + radhöjd > nederkant) nyttBlad();
        sida.drawText(rad, { x: MARGINAL, y: SIDA.höjd - y - storlek, size: storlek, font: font, color: FÄRG[färgnamn] || FÄRG.svart });
        y += radhöjd + 2;
      });
    }

    nyttBlad();
    var skapad = new Date().toLocaleDateString("sv-SE", { day: "numeric", month: "short", year: "numeric" });
    B.pdfBlock(underlag, val.rubrik, val.år, val.månad || null, skapad, val.kategori || null).forEach(function (blk) {
      if (blk.typ === "text") skriv(blk.text, blk.stil, blk.färg);
      else if (blk.typ === "luft") y += blk.höjd;
      else if (blk.typ === "reservera" && y + blk.höjd > nederkant) nyttBlad();
    });

    var saknade = [];
    if (val.medBilder) {
      var allaBilagor = [];
      underlag.forEach(function (json) {
        (json.attachments || []).slice().sort(function (a, b) { return a.order - b.order; })
          .forEach(function (bilaga) { allaBilagor.push({ json: json, bilaga: bilaga }); });
      });
      for (var i = 0; i < allaBilagor.length; i += 1) {
        var json = allaBilagor[i].json, bilaga = allaBilagor[i].bilaga;
        if (framsteg) framsteg(i + 1, allaBilagor.length);
        var antal = (json.attachments || []).length;

        function bildrubrik(sidtext) {
          nyttBlad();
          skriv(B.märkning(json), "stor", "röd");
          skriv(B.rubrikrad(json) + " – bild " + bilaga.order + " av " + antal + sidtext, "fet");
          B.bildsidetext(json).forEach(function (rad) { skriv(rad, "kursiv", "grå"); });
          return { x: MARGINAL, överkant: y + 6, bredd: bredd, höjd: SIDA.höjd - y - 6 - MARGINAL };
        }
        function saknas(sidnr, avSidor) {
          saknade.push(B.bildnamn(json, bilaga, sidnr, avSidor));
          y += 12;
          skriv("Bilden kunde inte läsas och saknas i den här exporten. Kontrollera kvittot i appen.", "fet", "röd");
        }
        function ritaIn(yta, b, h, rita) {
          var skala = Math.min(yta.bredd / b, yta.höjd / h);
          rita({ x: yta.x, y: SIDA.höjd - yta.överkant - h * skala, width: b * skala, height: h * skala });
        }

        var bytes = null;
        try { bytes = await hämta(json, bilaga); } catch (e) { bytes = null; }

        if (bilaga.contentType === "application/pdf") {
          var sidor = null;
          try {
            var källa = await L.PDFDocument.load(bytes, { ignoreEncryption: true });
            sidor = await dok.embedPdf(bytes, källa.getPageIndices());
          } catch (e) { sidor = null; }
          if (!sidor || !sidor.length) { bildrubrik(""); saknas(1, 1); continue; }
          sidor.forEach(function (s, nr) {
            var yta = bildrubrik(sidor.length > 1 ? ", PDF-sida " + (nr + 1) + " av " + sidor.length : "");
            ritaIn(yta, s.width, s.height, function (r) { sida.drawPage(s, r); });
          });
          continue;
        }

        var yta = bildrubrik("");
        try {
          var bild = await dok.embedJpg(await nedskalad(bytes, bilaga.contentType || "image/jpeg"));
          ritaIn(yta, bild.width, bild.height, function (r) { sida.drawImage(bild, r); });
        } catch (e) {
          saknas(1, 1);
        }
      }
    }

    var data = await dok.save();
    return { fil: new File([data], val.namn + ".pdf", { type: "application/pdf" }), saknade: saknade };
  }

  return { csvFil: csvFil, pdfFil: pdfFil, laddaPdfLib: laddaPdfLib };
})();
