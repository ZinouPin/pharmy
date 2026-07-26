import { useMemo } from "react";

export function useWebGLAvailable(): boolean {
  return useMemo(() => {
    try {
      const canvas = document.createElement("canvas");
      return !!(
        window.WebGLRenderingContext &&
        (canvas.getContext("webgl") ||
          canvas.getContext("experimental-webgl"))
      );
    } catch {
      return false;
    }
  }, []);
}
