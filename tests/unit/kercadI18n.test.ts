import { describe, expect, it } from "vitest";
import { APP_LOCALE_INITIAL_SCRIPT, kercadTranslate, normalizeKercadLocale, resolveSystemLocale } from "../../apps/web/src/lib/kercadI18n";

describe("kerCAD translations", () => {
  it("matches system preferences in order, including regional variants", () => {
    expect(resolveSystemLocale(["xx", "es-MX", "de"])).toBe("es");
    expect(resolveSystemLocale(["pt-PT"])).toBe("pt-BR");
    expect(resolveSystemLocale(["fr-CA", "en"])).toBe("fr");
    expect(resolveSystemLocale(["xx"])).toBe("en");
  });

  it("initializes the page before hydration with system or explicit preferences", () => {
    const initialize = (stored: string | null, search = "") => {
      const document = { documentElement: { lang: "", dir: "" } };
      new Function("document", "navigator", "localStorage", "location", APP_LOCALE_INITIAL_SCRIPT)(
        document, { languages: ["xx", "pt-PT"] }, { getItem: () => stored }, { search },
      );
      return document.documentElement.lang;
    };
    expect(initialize(null)).toBe("pt-BR");
    expect(initialize("de")).toBe("de");
    expect(initialize(null, "?lang=fr")).toBe("fr");
    expect(initialize("system", "?lang=en")).toBe("pt-BR");
  });
  it("ships matching Spanish and English keys", () => {
    expect(kercadTranslate("es", "toolbar.createSketch")).toBe("Crear boceto");
    expect(kercadTranslate("en", "toolbar.createSketch")).toBe("Create sketch");
  });

  it("uses English when no supported locale has been persisted", () => {
    expect(normalizeKercadLocale("en")).toBe("en");
    expect(normalizeKercadLocale("es")).toBe("es");
    expect(normalizeKercadLocale("xx-unknown")).toBe("en");
    expect(normalizeKercadLocale(null)).toBe("en");
  });
});
