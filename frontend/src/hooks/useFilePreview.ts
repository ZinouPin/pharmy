import { useEffect, useState } from "react";

/**
 * Object-URL preview for a locally-selected file (F3.16).
 *
 * Wraps URL.createObjectURL/revokeObjectURL so <img> previews of an in-memory
 * File never leak. The URL is created once when a non-null file arrives and
 * revoked on every change/unmount — no dangling blobs even if the component
 * re-renders rapidly while dragging new files in.
 *
 * Pass null to clear the preview.
 */
export function useFilePreview(file: Blob | File | null): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!file) {
      setUrl(null);
      return;
    }
    const created = URL.createObjectURL(file);
    setUrl(created);
    return () => {
      URL.revokeObjectURL(created);
    };
  }, [file]);

  return url;
}
