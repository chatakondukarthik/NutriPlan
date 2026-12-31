"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  FONT_ROLE_IDS,
  FONT_ROLE_INFO,
  MAX_FONT_LIBRARY_BYTES,
  checkFontFile,
  createDefaultFontSelections,
  cssFontValue,
  fontDisplayNameFromFile,
  fontStorageErrorMessage,
  importedFontFamily,
  isValidFontId,
  newImportedFontId,
  normalizeFontSelection,
  parseFontSelection,
  rolesUsingImportedFont,
  sameFontSelection,
  sanitizeFileName,
  serializeFontSelection,
  validateFontFileMeta,
  type FontRole,
  type FontSelection,
  type FontSelections,
} from "@/lib/fonts";
import {
  deleteImportedFont,
  getImportedFontBytes,
  listImportedFonts,
  saveImportedFont,
  type ImportedFontMeta,
} from "@/lib/font-store";

export type FontLibraryState = "loading" | "ready" | "unavailable";

interface FontContextValue {
  selections: FontSelections;
  library: ImportedFontMeta[];
  libraryState: FontLibraryState;
  libraryError: string | null;
  notice: string | null;
  setRoleFont: (role: FontRole, selection: FontSelection) => void;
  setAllRoles: (selection: FontSelection) => void;
  resetFontRoles: () => void;
  importFont: (file: File) => Promise<ImportedFontMeta>;
  removeImportedFont: (id: string) => Promise<void>;
  ensureFontLoaded: (id: string) => Promise<boolean>;
  clearNotice: () => void;
}

const FontContext = createContext<FontContextValue | null>(null);

const LIBRARY_UNAVAILABLE =
  "This browser blocked its local font library, so imported fonts are unavailable. Bundled and installed fonts still work.";

function readStoredFontSelections(): FontSelections {
  const selections = createDefaultFontSelections();
  try {
    for (const role of FONT_ROLE_IDS) {
      const info = FONT_ROLE_INFO[role];
      selections[role] = parseFontSelection(window.localStorage.getItem(info.storageKey));
    }
  } catch {
    return createDefaultFontSelections();
  }
  return selections;
}

function applyFontSelections(selections: FontSelections): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  for (const role of FONT_ROLE_IDS) {
    const info = FONT_ROLE_INFO[role];
    const value = cssFontValue(role, selections[role]);
    if (value === null) root.style.removeProperty(info.cssVar);
    else root.style.setProperty(info.cssVar, value);
  }
}

function requestPersistentStorage(): void {
  try {
    if (
      typeof navigator === "undefined" ||
      !navigator.storage ||
      typeof navigator.storage.persist !== "function"
    ) {
      return;
    }
    void navigator.storage.persist().catch(() => {});
  } catch {
    // Persistence is a request, never a requirement.
  }
}

/**
 * Owns typography choices and the browser-local imported font library.
 *
 * The boot script applies saved choices before first paint. This provider
 * mirrors them into React, loads only the FontFaces the current roles need,
 * and exposes the import/delete flow to Settings. Every failure falls back to
 * the bundled face instead of leaving a blank or broken role.
 */
export function FontProvider({ children }: { children: ReactNode }) {
  const [selections, setSelections] = useState<FontSelections>(createDefaultFontSelections);
  const [library, setLibrary] = useState<ImportedFontMeta[]>([]);
  const [libraryState, setLibraryState] = useState<FontLibraryState>("loading");
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const selectionsRef = useRef(selections);
  const libraryRef = useRef<ImportedFontMeta[]>([]);
  const libraryStateRef = useRef<FontLibraryState>("loading");
  const loadedFaces = useRef<Map<string, FontFace>>(new Map());
  const loadPromises = useRef<Map<string, Promise<boolean>>>(new Map());

  const saveSelections = useCallback((next: FontSelections) => {
    selectionsRef.current = next;
    setSelections(next);
    applyFontSelections(next);
    if (typeof window === "undefined") return;
    for (const role of FONT_ROLE_IDS) {
      const info = FONT_ROLE_INFO[role];
      const encoded = serializeFontSelection(next[role]);
      try {
        if (encoded === null) window.localStorage.removeItem(info.storageKey);
        else window.localStorage.setItem(info.storageKey, encoded);
      } catch {
        // Private-mode storage failures only lose the preference for next time.
      }
    }
  }, []);

  const registerLoadedFace = useCallback((id: string, face: FontFace) => {
    try {
      if (
        typeof document !== "undefined" &&
        document.fonts &&
        typeof document.fonts.add === "function"
      ) {
        document.fonts.add(face);
      }
    } catch {
      // A browser without a FontFaceSet still resolves the family by CSS.
    }
    loadedFaces.current.set(id, face);
    loadPromises.current.set(id, Promise.resolve(true));
  }, []);

  const ensureFontLoaded = useCallback(
    (id: string): Promise<boolean> => {
      if (!isValidFontId(id)) return Promise.resolve(false);
      if (loadedFaces.current.has(id)) return Promise.resolve(true);
      const pending = loadPromises.current.get(id);
      if (pending) return pending;
      const load = (async () => {
        try {
          if (typeof FontFace === "undefined") return false;
          const bytes = await getImportedFontBytes(id);
          if (!bytes) return false;
          const face = new FontFace(importedFontFamily(id), bytes, { display: "swap" });
          await face.load();
          registerLoadedFace(id, face);
          return true;
        } catch {
          return false;
        }
      })();
      loadPromises.current.set(id, load);
      void load.then((ok) => {
        if (!ok && loadPromises.current.get(id) === load) loadPromises.current.delete(id);
      });
      return load;
    },
    [registerLoadedFace],
  );

  const ensureImportedSelection = useCallback(
    (id: string) => {
      void ensureFontLoaded(id).then((ok) => {
        if (ok) return;
        const current = selectionsRef.current;
        const affected = rolesUsingImportedFont(current, id);
        if (affected.length === 0) return;
        const next = { ...current };
        for (const role of affected) next[role] = { kind: "bundled" };
        saveSelections(next);
        setNotice(
          `The selected imported font could not be loaded, so ${affected
            .map((role) => FONT_ROLE_INFO[role].label)
            .join(" and ")} returned to the bundled default.`,
        );
      });
    },
    [ensureFontLoaded, saveSelections],
  );

  useEffect(() => {
    const stored = readStoredFontSelections();
    selectionsRef.current = stored;
    setSelections(stored);
    applyFontSelections(stored);

    const referenced = Array.from(
      new Set(
        FONT_ROLE_IDS.map((role) => stored[role])
          .filter(
            (selection): selection is { kind: "imported"; id: string } =>
              selection.kind === "imported",
          )
          .map((selection) => selection.id),
      ),
    );

    function resetFailedRoles(failed: Set<string>): void {
      const current = selectionsRef.current;
      const next = { ...current };
      const labels: string[] = [];
      for (const role of FONT_ROLE_IDS) {
        const selection = current[role];
        if (selection.kind === "imported" && failed.has(selection.id)) {
          next[role] = { kind: "bundled" };
          labels.push(FONT_ROLE_INFO[role].label);
        }
      }
      if (labels.length === 0) return;
      saveSelections(next);
      setNotice(
        `${labels.join(" and ")} returned to the bundled default because the selected imported font could not be loaded.`,
      );
    }

    if (typeof indexedDB === "undefined") {
      libraryStateRef.current = "unavailable";
      setLibraryState("unavailable");
      setLibraryError(LIBRARY_UNAVAILABLE);
      if (referenced.length > 0) resetFailedRoles(new Set(referenced));
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const items = await listImportedFonts();
        if (cancelled) return;
        libraryRef.current = items;
        setLibrary(items);
        libraryStateRef.current = "ready";
        setLibraryState("ready");
      } catch {
        if (cancelled) return;
        libraryStateRef.current = "unavailable";
        setLibraryState("unavailable");
        setLibraryError(LIBRARY_UNAVAILABLE);
      }

      if (referenced.length === 0) return;

      const results = await Promise.all(
        referenced.map(async (id) => ({ id, ok: await ensureFontLoaded(id) })),
      );
      if (cancelled) return;
      const failed = new Set(results.filter((result) => !result.ok).map((result) => result.id));
      if (failed.size > 0) resetFailedRoles(failed);
    })();

    return () => {
      cancelled = true;
    };
  }, [ensureFontLoaded, saveSelections]);

  useEffect(() => {
    const faces = loadedFaces.current;
    const promises = loadPromises.current;
    return () => {
      faces.forEach((face) => {
        try {
          if (
            typeof document !== "undefined" &&
            document.fonts &&
            typeof document.fonts.delete === "function"
          ) {
            document.fonts.delete(face);
          }
        } catch {
          // The document may already be gone during teardown.
        }
      });
      faces.clear();
      promises.clear();
    };
  }, []);

  const setRoleFont = useCallback(
    (role: FontRole, selection: FontSelection) => {
      const normalized = normalizeFontSelection(selection);
      const current = selectionsRef.current;
      if (!sameFontSelection(current[role], normalized)) {
        saveSelections({ ...current, [role]: normalized });
      }
      if (normalized.kind === "imported") ensureImportedSelection(normalized.id);
    },
    [ensureImportedSelection, saveSelections],
  );

  const setAllRoles = useCallback(
    (selection: FontSelection) => {
      const normalized = normalizeFontSelection(selection);
      const next = createDefaultFontSelections();
      for (const role of FONT_ROLE_IDS) {
        next[role] =
          normalized.kind === "bundled" && normalized.role === role
            ? { kind: "bundled" }
            : normalized;
      }
      saveSelections(next);
      if (normalized.kind === "imported") ensureImportedSelection(normalized.id);
    },
    [ensureImportedSelection, saveSelections],
  );

  const resetFontRoles = useCallback(() => {
    saveSelections(createDefaultFontSelections());
  }, [saveSelections]);

  const importFont = useCallback(
    async (file: File): Promise<ImportedFontMeta> => {
      const metaError = validateFontFileMeta(file.name, file.size);
      if (metaError) throw new Error(metaError);
      if (libraryStateRef.current === "loading") {
        throw new Error("The font library is still loading. Try again in a moment.");
      }
      if (libraryStateRef.current === "unavailable") throw new Error(LIBRARY_UNAVAILABLE);

      const total = libraryRef.current.reduce((sum, font) => sum + font.size, 0);
      if (total + file.size > MAX_FONT_LIBRARY_BYTES) {
        throw new Error(
          "The imported font library has a 100 MB limit. Delete a font before importing another.",
        );
      }

      let buffer: ArrayBuffer;
      try {
        buffer = await file.arrayBuffer();
      } catch {
        throw new Error("That file could not be read. Try choosing it again.");
      }
      const bytes = new Uint8Array(buffer);
      const check = checkFontFile(file.name, bytes);
      if (!check.ok) throw new Error(check.error);
      if (total + buffer.byteLength > MAX_FONT_LIBRARY_BYTES) {
        throw new Error(
          "The imported font library has a 100 MB limit. Delete a font before importing another.",
        );
      }
      if (typeof FontFace === "undefined") {
        throw new Error("This browser cannot load imported fonts.");
      }

      const id = newImportedFontId();
      let face: FontFace;
      try {
        face = new FontFace(importedFontFamily(id), buffer.slice(0), { display: "swap" });
        await face.load();
      } catch {
        throw new Error(
          "This file could not be loaded as a font. Try another weight or re-download the font.",
        );
      }

      const meta: ImportedFontMeta = {
        id,
        name: fontDisplayNameFromFile(file.name),
        fileName: sanitizeFileName(file.name),
        format: check.format,
        size: buffer.byteLength,
        importedAt: new Date().toISOString(),
      };
      try {
        await saveImportedFont(meta, buffer);
      } catch (error) {
        throw new Error(fontStorageErrorMessage(error));
      }

      registerLoadedFace(id, face);
      const wasEmpty = libraryRef.current.length === 0;
      const nextLibrary = [meta, ...libraryRef.current.filter((item) => item.id !== id)];
      libraryRef.current = nextLibrary;
      setLibrary(nextLibrary);
      if (wasEmpty) requestPersistentStorage();
      return meta;
    },
    [registerLoadedFace],
  );

  const removeImportedFont = useCallback(
    async (id: string) => {
      if (!isValidFontId(id)) return;
      try {
        await deleteImportedFont(id);
      } catch (error) {
        throw new Error(fontStorageErrorMessage(error));
      }
      const face = loadedFaces.current.get(id);
      if (face) {
        try {
          if (
            typeof document !== "undefined" &&
            document.fonts &&
            typeof document.fonts.delete === "function"
          ) {
            document.fonts.delete(face);
          }
        } catch {
          // The face is gone from the registry either way.
        }
        loadedFaces.current.delete(id);
      }
      loadPromises.current.delete(id);

      const nextLibrary = libraryRef.current.filter((item) => item.id !== id);
      libraryRef.current = nextLibrary;
      setLibrary(nextLibrary);

      const current = selectionsRef.current;
      const affected = rolesUsingImportedFont(current, id);
      if (affected.length === 0) return;
      const next = { ...current };
      for (const role of affected) next[role] = { kind: "bundled" };
      saveSelections(next);
      setNotice(
        `${affected
          .map((role) => FONT_ROLE_INFO[role].label)
          .join(" and ")} returned to the bundled default because the imported font was deleted.`,
      );
    },
    [saveSelections],
  );

  const clearNotice = useCallback(() => setNotice(null), []);

  const value = useMemo<FontContextValue>(
    () => ({
      selections,
      library,
      libraryState,
      libraryError,
      notice,
      setRoleFont,
      setAllRoles,
      resetFontRoles,
      importFont,
      removeImportedFont,
      ensureFontLoaded,
      clearNotice,
    }),
    [
      selections,
      library,
      libraryState,
      libraryError,
      notice,
      setRoleFont,
      setAllRoles,
      resetFontRoles,
      importFont,
      removeImportedFont,
      ensureFontLoaded,
      clearNotice,
    ],
  );

  return <FontContext.Provider value={value}>{children}</FontContext.Provider>;
}

export function useFonts(): FontContextValue {
  const value = useContext(FontContext);
  if (!value) throw new Error("useFonts must be used inside FontProvider.");
  return value;
}
