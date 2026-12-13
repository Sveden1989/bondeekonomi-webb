// Läser kvittona direkt från användarens Google Drive – ingen egen server.
// Samma mappar och filer som appen skapar (se docs/dataformat.md):
//   Bondeekonomi/ (appProperties bondeekonomi=rot) › Underlag/ › <UUID>/ › underlag.json + bilder
// Behörigheten drive.file: sidan ser bara filer som Bondeekonomi själv har skapat.
// Webben kan lägga till nya kvitton (skapaKvitto) och ändra befintliga
// (sparaÄndring). Ändringar kräver iPhone-appen 1.0.3 eller senare, som hämtar
// ändringar från Drive – därför slås de på med konfig.tillåtÄndringar.
"use strict";

var BondeekonomiDrive = (function () {
  var API = "https://www.googleapis.com/drive/v3";
  var UPPLADDNING = "https://www.googleapis.com/upload/drive/v3";
  /** Större filer än så laddas upp i en egen session (resumable). */
  var ENKEL_GRÄNS = 4 * 1024 * 1024;
  var MAPP = "application/vnd.google-apps.folder";
  var BEHÖRIGHET = "https://www.googleapis.com/auth/drive.file";
  /** Så många underlag.json läses samtidigt. */
  var SAMTIDIGA = 8;

  function Utloggad() { this.name = "Utloggad"; this.message = "Inloggningen har gått ut. Logga in igen."; }
  Utloggad.prototype = Object.create(Error.prototype);

  /** En källa som läser från Google Drive med en åtkomsttoken. */
  function DriveKalla(token) {
    this.token = token;
    this.bildcache = {};
  }

  /** Väntetid före försök nummer `försök` (1, 2, 3 …): 0,5, 1, 2 s … plus slump. */
  function väntetid(försök) {
    return 500 * Math.pow(2, försök - 1) + Math.random() * 250;
  }

  /** Fel som brukar gå över: för många anrop (429/403) eller fel hos Google (5xx). */
  function tillfälligt(status) {
    return status === 429 || status === 403 || status >= 500;
  }

  DriveKalla.prototype.vänta = function (ms) {
    return new Promise(function (klar) { setTimeout(klar, ms); });
  };

  /** Antal nya försök efter ett tillfälligt fel innan det ges upp. */
  DriveKalla.prototype.försök = 4;

  /**
   * `alternativ` som i fetch (method, headers, body). Nya försök görs bara när
   * anropet tål att göras om: läsning, eller skrivning som Google avvisade.
   * Försvinner nätet mitt i en skrivning görs den inte om, så att inga
   * dubbletter skapas – då får användaren spara igen.
   */
  DriveKalla.prototype.hämta = async function (url, alternativ) {
    var a = alternativ || {};
    var läser = !a.method || a.method === "GET";
    for (var försök = 0; ; försök += 1) {
      if (försök > 0) await this.vänta(väntetid(försök));
      var svar;
      try {
        var huvud = Object.assign({ Authorization: "Bearer " + this.token }, a.headers || {});
        svar = await fetch(url, { method: a.method || "GET", headers: huvud, body: a.body });
      } catch (e) {
        if (läser && försök < this.försök) continue;
        throw new Error("Ingen kontakt med Google Drive. Kontrollera internet och försök igen.");
      }
      if (svar.status === 401) throw new Utloggad();
      if (svar.ok) return svar;
      if (tillfälligt(svar.status) && försök < this.försök) continue;
      throw new Error("Google Drive svarade med fel " + svar.status + ".");
    }
  };

  DriveKalla.prototype.sök = async function (fråga, fält, ordning) {
    var träffar = [];
    var nästa = null;
    do {
      var p = new URLSearchParams({
        q: fråga, spaces: "drive", pageSize: "1000",
        fields: "nextPageToken,files(" + (fält || "id,name") + ")",
        orderBy: ordning || "createdTime",
      });
      if (nästa) p.set("pageToken", nästa);
      var sida = await (await this.hämta(API + "/files?" + p.toString())).json();
      träffar = träffar.concat(sida.files || []);
      nästa = sida.nextPageToken;
    } while (nästa);
    return träffar;
  };

  /** Kontots namn/e-post, för att visa vem som är inloggad. */
  DriveKalla.prototype.konto = async function () {
    try {
      var om = await (await this.hämta(API + "/about?fields=user(displayName,emailAddress,permissionId)")).json();
      // Kontots fasta ID hos Google Drive – samma som appen ser. Används som kund-ID för betalningen.
      this.kontoID = (om.user && om.user.permissionId) || null;
      this.epost = (om.user && om.user.emailAddress) || "";
      return (om.user && (om.user.emailAddress || om.user.displayName)) || "";
    } catch (e) {
      if (e instanceof Utloggad) throw e;
      return "";
    }
  };

  /** Egna kategorinamn. Går filen inte att läsa visas standardnamnen. */
  DriveKalla.prototype.läsKategorier = async function (rot) {
    Bondeekonomi.sättKategorier(null);
    var filer = await this.sök("'" + rot + "' in parents and name = 'kategorier.json' and trashed = false", null, "modifiedTime desc");
    if (filer.length === 0) return;
    try {
      Bondeekonomi.sättKategorier(JSON.parse(await (await this.hämta(API + "/files/" + filer[0].id + "?alt=media")).text()));
    } catch (fel) {
      if (fel instanceof Utloggad) throw fel;
    }
  };

  /**
   * Alla kvitton: [{ json, filer: { filnamn: filID } }]. `framsteg(antal, av)`
   * anropas medan underlag.json-filerna laddas ner. Saknas säkerhetskopian
   * returneras null.
   */
  DriveKalla.prototype.läsAlla = async function (framsteg) {
    // Allt som ändras efter den här tiden hämtas med läsÄndradeSedan.
    this.lästTid = new Date(Date.now() - 60000).toISOString();
    var rötter = await this.sök(
      "appProperties has { key = 'bondeekonomi' and value = 'rot' } and mimeType = '" + MAPP + "' and trashed = false"
    );
    if (rötter.length === 0) return null;
    await this.läsKategorier(rötter[0].id);
    var underlag = await this.sök(
      "'" + rötter[0].id + "' in parents and name = 'Underlag' and mimeType = '" + MAPP + "' and trashed = false"
    );
    if (underlag.length === 0) return [];
    var mappar = await this.sök("'" + underlag[0].id + "' in parents and mimeType = '" + MAPP + "' and trashed = false");
    if (mappar.length === 0) return [];
    var namnFörMapp = {};
    mappar.forEach(function (m) { namnFörMapp[m.id] = m.name; });

    // Alla filer appen har skapat – en sökning oavsett antal kvitton. Nyast först,
    // så att den senaste underlag.json väljs om det finns dubbletter.
    var filer = await this.sök("mimeType != '" + MAPP + "' and trashed = false", "id,name,parents,modifiedTime", "modifiedTime desc");
    var perMapp = {};
    filer.forEach(function (fil) {
      (fil.parents || []).forEach(function (förälder) {
        var namn = namnFörMapp[förälder];
        if (!namn) return;
        var mapp = perMapp[namn] || (perMapp[namn] = {});
        if (!mapp[fil.name]) mapp[fil.name] = fil.id; // den nyaste vinner
      });
    });

    var namnen = Object.keys(perMapp).filter(function (n) { return perMapp[n]["underlag.json"]; });
    // Mappar utan underlag.json (tomma eller med bara bilder) är kvitton som
    // telefonen inte har laddat upp färdigt – de räknas, men skiljs från fel.
    var uppladdas = mappar.filter(function (m) { return !(perMapp[m.name] && perMapp[m.name]["underlag.json"]); }).length;
    var olästa = 0;
    var ejHämtade = 0;
    var kvitton = [];
    var klara = 0;
    var nästaIndex = 0;
    var källa = this;
    // Varje fil läses för sig. Ett fel på en fil (efter nya försök) gör bara
    // att just det kvittot saknas – resten visas ändå. Utloggning avbryter allt.
    async function läsNästa() {
      while (nästaIndex < namnen.length) {
        var namn = namnen[nästaIndex++];
        try {
          var text = await (await källa.hämta(API + "/files/" + perMapp[namn]["underlag.json"] + "?alt=media")).text();
          var json = Bondeekonomi.tolka(text, namn);
          if (json) kvitton.push({ json: json, filer: perMapp[namn] });
          else olästa += 1;
        } catch (fel) {
          if (fel instanceof Utloggad) throw fel;
          ejHämtade += 1;
        }
        klara += 1;
        if (framsteg) framsteg(klara, namnen.length);
      }
    }
    // Några åt gången, så att Drive inte begränsar oss.
    var arbetare = [];
    for (var i = 0; i < Math.min(SAMTIDIGA, namnen.length); i += 1) arbetare.push(läsNästa());
    await Promise.all(arbetare);
    // Läses av sidan efter läsAlla. Webben ändrar aldrig något i Drive.
    this.ofullständigt = { olästa: olästa, uppladdas: uppladdas, ejHämtade: ejHämtade };
    return kvitton;
  };

  // MARK: Nya kvitton

  /** Bondeekonomi/Underlag i Drive. Skapas om den saknas (t.ex. utan iPhone). */
  DriveKalla.prototype.underlagsmapp = async function () {
    if (this.underlagsmappID) return this.underlagsmappID;
    var rötter = await this.sök(
      "appProperties has { key = 'bondeekonomi' and value = 'rot' } and mimeType = '" + MAPP + "' and trashed = false"
    );
    var rot = rötter.length ? rötter[0].id : await this.skapaMapp("Bondeekonomi", "root", { bondeekonomi: "rot" });
    var mappar = await this.sök("'" + rot + "' in parents and name = 'Underlag' and mimeType = '" + MAPP + "' and trashed = false");
    this.underlagsmappID = mappar.length ? mappar[0].id : await this.skapaMapp("Underlag", rot, null);
    return this.underlagsmappID;
  };

  DriveKalla.prototype.skapaMapp = async function (namn, förälder, egenskaper) {
    var metadata = { name: namn, mimeType: MAPP, parents: [förälder] };
    if (egenskaper) metadata.appProperties = egenskaper;
    var svar = await this.hämta(API + "/files?fields=id", {
      method: "POST", headers: { "Content-Type": "application/json; charset=UTF-8" }, body: JSON.stringify(metadata),
    });
    return (await svar.json()).id;
  };

  /** Laddar upp en ny fil och returnerar dess ID. */
  DriveKalla.prototype.laddaUppFil = async function (namn, förälder, data, typ) {
    var metadata = JSON.stringify({ name: namn, parents: [förälder], mimeType: typ });
    if (data.size <= ENKEL_GRÄNS) {
      var gräns = "bondeekonomi" + Math.random().toString(36).slice(2);
      var kropp = new Blob([
        "--" + gräns + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n", metadata,
        "\r\n--" + gräns + "\r\nContent-Type: " + typ + "\r\n\r\n", data, "\r\n--" + gräns + "--",
      ]);
      var svar = await this.hämta(UPPLADDNING + "/files?uploadType=multipart&fields=id", {
        method: "POST", headers: { "Content-Type": "multipart/related; boundary=" + gräns }, body: kropp,
      });
      return (await svar.json()).id;
    }
    var start = await this.hämta(UPPLADDNING + "/files?uploadType=resumable&fields=id", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": typ },
      body: metadata,
    });
    var adress = start.headers.get("Location");
    if (!adress) throw new Error("Google Drive tog inte emot filen. Försök igen.");
    var klar = await this.hämta(adress, { method: "PUT", headers: { "Content-Type": typ }, body: data });
    return (await klar.json()).id;
  };

  /**
   * Sparar ett nytt kvitto: först bilderna, sist underlag.json – samma ordning
   * som appen, så att en mapp med underlag.json alltid är komplett.
   * `filer` är [{ fileName, contentType, data (Blob) }]. Returnerar { json, filer }.
   */
  DriveKalla.prototype.skapaKvitto = async function (json, filer, framsteg) {
    // Ett nytt försök efter ett fel fortsätter i samma mapp och hoppar över
    // bilder som redan kom upp, så att inga dubbletter skapas.
    this.påbörjade = this.påbörjade || {};
    var påbörjat = this.påbörjade[json.id];
    if (!påbörjat) {
      påbörjat = { mapp: await this.skapaMapp(json.id, await this.underlagsmapp(), null), ids: {} };
      this.påbörjade[json.id] = påbörjat;
    }
    var mapp = påbörjat.mapp;
    var ids = påbörjat.ids;
    for (var i = 0; i < filer.length; i += 1) {
      if (framsteg) framsteg(i + 1, filer.length);
      if (ids[filer[i].fileName]) continue;
      ids[filer[i].fileName] = await this.laddaUppFil(filer[i].fileName, mapp, filer[i].data, filer[i].contentType);
      this.bildcache[ids[filer[i].fileName]] = URL.createObjectURL(new Blob([filer[i].data], { type: säkerTyp(filer[i].contentType) }));
    }
    var text = JSON.stringify(json, null, 2);
    ids["underlag.json"] = await this.laddaUppFil("underlag.json", mapp, new Blob([text], { type: "application/json" }), "application/json");
    delete this.påbörjade[json.id];
    var allaFiler = {};
    Object.keys(ids).forEach(function (namn) { allaFiler[namn] = ids[namn]; });
    return { json: json, filer: allaFiler };
  };

  /**
   * Kvitton som ändrats i Drive sedan `tid` (ISO), t.ex. från telefonen medan
   * sidan varit öppen. Används innan ett verifikationsnummer delas ut.
   */
  DriveKalla.prototype.läsÄndradeSedan = async function (tid) {
    var filer = await this.sök("name = 'underlag.json' and modifiedTime > '" + tid + "' and trashed = false", "id,parents,modifiedTime", "modifiedTime desc");
    var källa = this;
    var lästa = [];
    for (var i = 0; i < filer.length; i += 1) {
      var text = await (await källa.hämta(API + "/files/" + filer[i].id + "?alt=media")).text();
      var json = Bondeekonomi.tolka(text, null);
      if (json) lästa.push(json);
    }
    return lästa;
  };

  function Ändrat() { this.name = "Ändrat"; this.message = "Kvittot har ändrats på en annan enhet sedan sidan laddades. Ladda om sidan och gör ändringen igen."; }
  Ändrat.prototype = Object.create(Error.prototype);

  /**
   * Skriver en ny version av ett befintligt kvitto (`post` = { json, filer }).
   * Först läses filen i Drive: har den ändrats sedan sidan läste den (t.ex. på
   * telefonen) skrivs inget, så att ingen ändring skrivs över.
   */
  DriveKalla.prototype.sparaÄndring = async function (post, json, nyaFiler, framsteg) {
    var filID = post.filer["underlag.json"];
    var källa = this;
    async function kontrollera() {
      var text = await (await källa.hämta(API + "/files/" + filID + "?alt=media")).text();
      var imolnet = Bondeekonomi.tolka(text, post.json.id);
      if (!imolnet || imolnet.updatedAt !== post.json.updatedAt) throw new Ändrat();
    }
    await kontrollera();
    var filer = Object.assign({}, post.filer);
    if (nyaFiler && nyaFiler.length) {
      // Nya bilder laddas upp i kvittots mapp före underlag.json, som för nya
      // kvitton. Ett nytt försök hoppar över bilder som redan kom upp.
      var meta = await (await this.hämta(API + "/files/" + filID + "?fields=parents")).json();
      var mapp = (meta.parents || [])[0];
      if (!mapp) throw new Error("Kvittots mapp i Google Drive hittades inte.");
      this.uppladdade = this.uppladdade || {};
      for (var i = 0; i < nyaFiler.length; i += 1) {
        var f = nyaFiler[i];
        if (framsteg) framsteg(i + 1, nyaFiler.length);
        var nyckel = mapp + "/" + f.fileName;
        if (!this.uppladdade[nyckel]) this.uppladdade[nyckel] = await this.laddaUppFil(f.fileName, mapp, f.data, f.contentType);
        filer[f.fileName] = this.uppladdade[nyckel];
        this.bildcache[filer[f.fileName]] = URL.createObjectURL(new Blob([f.data], { type: säkerTyp(f.contentType) }));
      }
      // Uppladdningen kan ta tid: kontrollera igen innan underlag.json skrivs.
      await kontrollera();
    }
    await this.hämta(UPPLADDNING + "/files/" + filID + "?uploadType=media&fields=id", {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(json, null, 2),
    });
    return { json: json, filer: filer };
  };

  // MARK: Revisorsmappen (samma mapp som appens Mer › Dela med revisorn)

  var REVISORSFRÅGA = "appProperties has { key = 'bondeekonomi' and value = 'revisor' } and mimeType = '" + MAPP + "' and trashed = false";

  DriveKalla.prototype.befintligRevisorsmapp = async function () {
    var träffar = await this.sök(REVISORSFRÅGA);
    return träffar.length ? träffar[0] : null;
  };

  /** Mappens ID; skapas i Bondeekonomi om den saknas, byter namn om namnet ändrats. */
  DriveKalla.prototype.revisorsmapp = async function (namn) {
    var mapp = await this.befintligRevisorsmapp();
    if (mapp) {
      if (mapp.name !== namn) {
        await this.hämta(API + "/files/" + mapp.id + "?fields=id", {
          method: "PATCH", headers: { "Content-Type": "application/json; charset=UTF-8" }, body: JSON.stringify({ name: namn }),
        });
      }
      return mapp.id;
    }
    await this.underlagsmapp(); // ser till att rotmappen finns
    var rötter = await this.sök("appProperties has { key = 'bondeekonomi' and value = 'rot' } and mimeType = '" + MAPP + "' and trashed = false");
    return this.skapaMapp(namn, rötter[0].id, { bondeekonomi: "revisor" });
  };

  /** Skriver filen i mappen; finns en fil med samma namn ersätts innehållet. */
  DriveKalla.prototype.laddaUppRevisorsfil = async function (data, namn, typ, mapp) {
    var namnISök = namn.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    var befintliga = await this.sök("'" + mapp + "' in parents and name = '" + namnISök + "' and mimeType != '" + MAPP + "' and trashed = false", null, "modifiedTime desc");
    if (befintliga.length) {
      await this.hämta(UPPLADDNING + "/files/" + befintliga[0].id + "?uploadType=media&fields=id", {
        method: "PATCH", headers: { "Content-Type": typ }, body: data,
      });
      return befintliga[0].id;
    }
    return this.laddaUppFil(namn, mapp, data, typ);
  };

  /** Filerna i mappen: [{ id, name }] (inte undermappar, inte papperskorgen). */
  DriveKalla.prototype.revisorsfiler = function (mapp) {
    return this.sök("'" + mapp + "' in parents and mimeType != '" + MAPP + "' and trashed = false");
  };

  /** Lägger filen i papperskorgen i kundens Drive (går att ta tillbaka där). */
  DriveKalla.prototype.läggIPapperskorgen = async function (id) {
    await this.hämta(API + "/files/" + id + "?fields=id", {
      method: "PATCH", headers: { "Content-Type": "application/json; charset=UTF-8" }, body: JSON.stringify({ trashed: true }),
    });
  };

  DriveKalla.prototype.delningar = async function (mapp) {
    var svar = await (await this.hämta(API + "/files/" + mapp + "/permissions?fields=" +
      encodeURIComponent("permissions(id,type,role,emailAddress,displayName)"))).json();
    return (svar.permissions || []).filter(function (p) { return p.role !== "owner" && (p.type === "user" || p.type === "group"); })
      .map(function (p) { return { id: p.id, epost: p.emailAddress || "", namn: p.displayName || "" }; });
  };

  /** Ger läsrätt. Google mejlar personen en länk med `meddelande`. */
  DriveKalla.prototype.dela = async function (mapp, epost, meddelande) {
    var p = new URLSearchParams({ sendNotificationEmail: "true", emailMessage: meddelande, fields: "id" });
    await this.hämta(API + "/files/" + mapp + "/permissions?" + p.toString(), {
      method: "POST", headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify({ type: "user", role: "reader", emailAddress: epost }),
    });
  };

  DriveKalla.prototype.slutaDela = async function (mapp, id) {
    await this.hämta(API + "/files/" + mapp + "/permissions/" + encodeURIComponent(id), { method: "DELETE" });
  };

  /** Filtyper som får visas. Allt annat öppnas som en vanlig nedladdning. */
  var TILLÅTNA_TYPER = ["image/jpeg", "image/png", "application/pdf"];

  function säkerTyp(typ) {
    return TILLÅTNA_TYPER.indexOf(typ) >= 0 ? typ : "application/octet-stream";
  }

  /**
   * En bild eller PDF som blob-adress (laddas ner först när den visas).
   * Filtypen tas från kvittots egna uppgifter och begränsas till JPEG, PNG och
   * PDF – aldrig den typ Drive råkar uppge.
   */
  DriveKalla.prototype.fil = async function (filID, typ) {
    if (this.bildcache[filID]) return this.bildcache[filID];
    var data = await (await this.hämta(API + "/files/" + filID + "?alt=media")).blob();
    var adress = URL.createObjectURL(new Blob([data], { type: säkerTyp(typ) }));
    this.bildcache[filID] = adress;
    return adress;
  };

  /** Släpper bilderna ur minnet, t.ex. vid utloggning. */
  DriveKalla.prototype.glöm = function () {
    Object.keys(this.bildcache).forEach(function (id) { URL.revokeObjectURL(this.bildcache[id]); }, this);
    this.bildcache = {};
    this.token = null;
  };

  // MARK: Inloggning (Google Identity Services)

  var GOOGLE_SKRIPT = "https://accounts.google.com/gsi/client";
  var googleLaddas = null;

  /**
   * Laddar Googles inloggningsskript först när det behövs – inte för alla som
   * bara tittar på sidan. Anropas när man pekar på eller trycker Logga in.
   */
  function laddaGoogle() {
    if (window.google && google.accounts && google.accounts.oauth2) return Promise.resolve();
    if (googleLaddas) return googleLaddas;
    googleLaddas = new Promise(function (lös, avvisa) {
      var skript = document.createElement("script");
      skript.src = GOOGLE_SKRIPT;
      skript.async = true;
      skript.onload = function () { lös(); };
      skript.onerror = function () {
        googleLaddas = null;
        skript.remove();
        avvisa(new Error("Googles inloggning kunde inte laddas. Kontrollera internet eller tillägg som blockerar."));
      };
      document.head.appendChild(skript);
    });
    return googleLaddas;
  }

  /**
   * Ber Google om en åtkomsttoken i ett eget fönster. Löser ut med token-texten.
   * Inget sparas i webbläsaren; laddas sidan om får man logga in igen.
   */
  async function loggaIn(klientID) {
    await laddaGoogle();
    return new Promise(function (lös, avvisa) {
      if (!window.google || !google.accounts || !google.accounts.oauth2) {
        avvisa(new Error("Googles inloggning kunde inte laddas. Kontrollera internet eller tillägg som blockerar."));
        return;
      }
      var klient = google.accounts.oauth2.initTokenClient({
        client_id: klientID,
        scope: BEHÖRIGHET,
        callback: function (svar) {
          if (svar.error) { avvisa(new Error("Inloggningen avbröts.")); return; }
          if (!google.accounts.oauth2.hasGrantedAllScopes(svar, BEHÖRIGHET)) {
            avvisa(new Error("Sidan behöver få läsa Bondeekonomis filer i din Google Drive. Logga in igen och godkänn det."));
            return;
          }
          lös(svar.access_token);
        },
        error_callback: function () { avvisa(new Error("Inloggningsfönstret stängdes.")); },
      });
      klient.requestAccessToken();
    });
  }

  // Utloggning återkallar inte Googles godkännande: det kan gälla hela
  // Bondeekonomi och stoppa appens säkerhetskopia. Sidan glömmer bara sin
  // token, som ändå slutar gälla inom en timme.

  return { DriveKalla: DriveKalla, Utloggad: Utloggad, Ändrat: Ändrat, loggaIn: loggaIn, laddaGoogle: laddaGoogle, säkerTyp: säkerTyp };
})();
