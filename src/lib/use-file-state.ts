"use client";

import { useSyncExternalStore } from "react";
import {
  getFileState,
  initialFileState,
  subscribeFileState,
  type FileState,
} from "@/lib/browser-file";

/** Subscribe a component to the one open database file. */
export function useFileState(): FileState {
  return useSyncExternalStore(subscribeFileState, getFileState, () => initialFileState);
}
