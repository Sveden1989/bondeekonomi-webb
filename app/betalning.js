// Fullversionen på webben: samma tillgång som i appen, samlad i RevenueCat.
// Köp med kort görs på RevenueCats betalsida (Stripe); årsfaktura via Visma
// läggs in av ägaren i RevenueCat (Grant entitlement). Webben läser bara om
// kunden har tillgång – med den publika webbnyckeln, inga hemligheter.
// Utan inställning (konfig.betalning) är allt öppet, som tidigare.
"use strict";

var BondeekonomiBetalning = (function () {
  var B = Bondeekonomi;
  var API = "https://api.revenuecat.com/v1/subscribers/";

  function inställning() {
    var k = window.BONDEEKONOMI_KONFIG || {};
    var b = k.betalning;
    return b && typeof b.revenueCatNyckel === "string" && b.revenueCatNyckel.indexOf("rcb_") === 0 ? b : null;
  }

  /**
   * { aktiv, slutar } eller null om det inte gick att ta reda på (t.ex. utan
   * nät). Som i appen spärras inget medan tillgången är okänd.
   */
  async function tillgång(kundID) {
    var b = inställning();
    if (!b || !kundID) return null;
    try {
      var svar = await fetch(API + encodeURIComponent(kundID), {
        headers: { Authorization: "Bearer " + b.revenueCatNyckel },
        cache: "no-store",
      });
      if (!svar.ok) return null;
      return B.tillgångFrånRevenueCat(await svar.json(), b.tillgång || "fullversion", new Date());
    } catch (e) {
      return null;
    }
  }

  /** RevenueCats betalsida för just den här kunden (kort via Stripe). */
  function köplänk(kundID, epost) {
    var b = inställning();
    if (!b || !b.köplänk || !kundID) return null;
    var bas = b.köplänk.replace(/\/+$/, "") + "/" + encodeURIComponent(kundID);
    return epost ? bas + "?email=" + encodeURIComponent(epost) : bas;
  }

  /** Mejl till ägaren om årsfaktura, med kund-ID så att tillgången kan läggas in. */
  function fakturalänk(kundID, epost) {
    var b = inställning();
    if (!b || !b.fakturaEpost || !kundID) return null;
    var text = "Hej!\n\nJag vill ha Bondeekonomi med årsfaktura (499 kr inkl. moms per år).\n\n"
      + "Namn / företag:\nOrganisations- eller personnummer:\nFakturaadress:\n\n"
      + "Kund-ID (fyll inte i): " + kundID + "\nGoogle-konto: " + (epost || "") + "\n";
    return "mailto:" + encodeURIComponent(b.fakturaEpost) + "?subject=" + encodeURIComponent("Årsfaktura Bondeekonomi")
      + "&body=" + encodeURIComponent(text);
  }

  return { inställning: inställning, tillgång: tillgång, köplänk: köplänk, fakturalänk: fakturalänk };
})();
