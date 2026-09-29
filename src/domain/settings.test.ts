import { describe, expect, it } from "vitest";
import {
  defaultAppSettings,
  defaultTranslationTypography,
  normalizeAppSettings,
  normalizeTranslationTypography,
} from "./settings";

describe("normalizeAppSettings", () => {
  it("uses safe defaults for missing or invalid values", () => {
    expect(normalizeAppSettings(null)).toEqual(defaultAppSettings);
    expect(
      normalizeAppSettings({
        defaultZoom: 99,
        automaticTranslation: true,
        processingLocation: "remote",
      }),
    ).toEqual(defaultAppSettings);
  });

  it("keeps supported reader and future pipeline preferences", () => {
    expect(
      normalizeAppSettings({
        defaultZoom: 1.25,
        sidebarOpenByDefault: false,
        targetLanguage: "pt",
        ocrPolicy: "never",
        reviewLevel: "strict",
        translationModel: "gemma3:4b",
        reviewModel: "qwen2.5:7b-instruct",
        librarySort: "modified-desc",
        translationTypography: {
          fontSize: 20,
          fontFamily: "sans-serif",
          lineHeight: 1.8,
          textAlign: "justify",
        },
        recentProjects: [
          {
            projectId: "project-1",
            name: "Tesis",
            root: "C:/Research/Tesis",
            lastOpenedAt: "2026-09-17T12:00:00.000Z",
          },
        ],
        projectLocations: ["C:/Research"],
      }),
    ).toMatchObject({
      defaultZoom: 1.25,
      sidebarOpenByDefault: false,
      targetLanguage: "pt",
      ocrPolicy: "never",
      reviewLevel: "strict",
      automaticTranslation: false,
      processingLocation: "local-only",
      translationModel: "gemma3:4b",
      reviewModel: "qwen2.5:7b-instruct",
      librarySort: "modified-desc",
      translationTypography: {
        fontSize: 20,
        fontFamily: "sans-serif",
        lineHeight: 1.8,
        textAlign: "justify",
      },
      recentProjects: [
        {
          projectId: "project-1",
          name: "Tesis",
          root: "C:/Research/Tesis",
          lastOpenedAt: "2026-09-17T12:00:00.000Z",
        },
      ],
      projectLocations: ["C:/Research"],
    });
  });

  it("normalizes translation typography without losing safe defaults", () => {
    expect(
      normalizeTranslationTypography({
        fontSize: 99,
        fontFamily: "comic-sans",
        lineHeight: 2.5,
        textAlign: "center",
      }),
    ).toEqual(defaultTranslationTypography);

    expect(
      normalizeTranslationTypography({
        fontSize: 14,
        fontFamily: "system",
        lineHeight: 1.4,
        textAlign: "justify",
      }),
    ).toEqual({
      fontSize: 14,
      fontFamily: "system",
      lineHeight: 1.4,
      textAlign: "justify",
    });
  });

  it("migrates the former shared model into its appropriate role", () => {
    expect(normalizeAppSettings({ ollamaModel: "qwen2.5:0.5b" })).toMatchObject(
      {
        translationModel: "translategemma:12b",
        reviewModel: "qwen2.5:0.5b",
      },
    );
    expect(
      normalizeAppSettings({ ollamaModel: "translategemma:4b" }),
    ).toMatchObject({
      translationModel: "translategemma:12b",
      reviewModel: "qwen2.5:7b-instruct",
    });
  });
});
