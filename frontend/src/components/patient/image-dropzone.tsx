import {
  forwardRef,
  useCallback,
  useId,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Camera, ImagePlus, UploadCloud, X } from "lucide-react";

import { cn } from "@/lib/cn";
import { useFilePreview } from "@/hooks/useFilePreview";
import { useI18n } from "@/i18n";

export interface ImageDropzoneProps {
  /** Controlled selected file. */
  file: File | null;
  /** Called when a valid file is chosen (validation handled by the parent form). */
  onFileChange: (file: File | null) => void;
  /** Optional accessible label text (rendered above the dropzone). */
  label?: string;
  /** Hint shown below the dropzone. */
  hint?: string;
  /** Error message; renders with role=alert and aria-invalid on the control. */
  error?: string;
  /** i18n alt text for the preview image. */
  previewAlt: string;
  className?: string;
  /**
   * When provided, replaces the plain image preview with custom content
   * (used by the redaction flow to show the redacted preview + status).
   * The dropzone still owns the label/hint/error and the picker inputs.
   */
  redactionSlot?: ReactNode;
}

/**
 * Accessible image picker (F3.2 / F3.13 / F3.14).
 *
 * - Drag & drop area (desktop) + Browse button (keyboard/pointer).
 * - "Take photo" button opens the device camera on mobile (capture="environment").
 * - Live object-URL preview that is revoked on change/unmount (useFilePreview).
 * - Fully keyboard operable: the dropzone is a button (Enter/Space opens the
 *   picker), and a separate remove button clears the selection.
 * - Drag state + invalid drop are announced via aria-live.
 */
export const ImageDropzone = forwardRef<HTMLButtonElement, ImageDropzoneProps>(
  function ImageDropzone({ file, onFileChange, label, hint, error, previewAlt, className, redactionSlot }, ref) {
    const { t } = useI18n();
    const browseInputId = useId();
    const cameraInputId = useId();
    const browseInputRef = useRef<HTMLInputElement>(null);
    const [dragging, setDragging] = useState(false);
    const [dropError, setDropError] = useState<string | null>(null);
    const previewUrl = useFilePreview(file);

    const pickFromEvent = useCallback(
      (files: FileList | null | undefined) => {
        setDropError(null);
        const first = files?.[0];
        if (first) onFileChange(first);
      },
      [onFileChange],
    );

    const onDrop = useCallback(
      (e: DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        setDragging(false);
        const items = Array.from(e.dataTransfer.items ?? []);
        const imageItems = items.filter((i) => i.kind === "file" && i.type.startsWith("image/"));
        if (imageItems.length === 0) {
          setDropError("Drop an image file.");
          return;
        }
        pickFromEvent(e.dataTransfer.files);
      },
      [pickFromEvent],
    );

    const openPicker = useCallback(() => {
      browseInputRef.current?.click();
    }, []);

    const onKeyDown = useCallback(
      (e: KeyboardEvent<HTMLDivElement>) => {
        // Treat the dropzone like a button: Enter/Space triggers the picker.
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openPicker();
        }
      },
      [openPicker],
    );

    const clearFile = useCallback(
      (e: KeyboardEvent | React.MouseEvent) => {
        e.stopPropagation();
        onFileChange(null);
        // Reset the native input so re-selecting the same file fires change.
        if (browseInputRef.current) browseInputRef.current.value = "";
      },
      [onFileChange],
    );

    return (
      <div className={cn("flex flex-col gap-1.5", className)}>
        {label ? (
          <span className="text-sm font-medium text-foreground">
            {label}
            <span className="ml-0.5 text-danger" aria-hidden>
              *
            </span>
          </span>
        ) : null}

        {file ? (
          redactionSlot ? (
            // Redaction flow owns its own preview + Retake affordance.
            <div className="flex flex-col gap-3">{redactionSlot}</div>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="relative overflow-hidden rounded-lg border border-border bg-muted/30">
                {/* eslint-disable-next-line jsx-a11y/img-redundant-alt -- previewAlt is descriptive */}
                <img
                  src={previewUrl ?? undefined}
                  alt={previewAlt}
                  className="max-h-80 w-full object-contain"
                />
                <button
                  type="button"
                  onClick={clearFile}
                  className="absolute right-2 top-2 inline-flex h-9 w-9 items-center justify-center rounded-full bg-card/90 text-foreground shadow transition-colors hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={t("patient.newRequest.removePhoto")}
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  ref={ref}
                  type="button"
                  onClick={openPicker}
                  className="inline-flex h-10 items-center gap-2 rounded-md border border-border bg-card px-4 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                >
                  <ImagePlus className="h-4 w-4" aria-hidden />
                  {t("patient.newRequest.changePhoto")}
                </button>
              </div>
            </div>
          )
        ) : (
          <div
            role="button"
            tabIndex={0}
            aria-haspopup="dialog"
            aria-label={
              error
                ? `${t("patient.newRequest.dropHere")}. ${error}`
                : t("patient.newRequest.dropHere")
            }
            onClick={openPicker}
            onKeyDown={onKeyDown}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              setDragging(false);
            }}
            onDrop={onDrop}
            className={cn(
              "flex cursor-pointer flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed px-6 py-10 text-center transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
              dragging
                ? "border-primary bg-primary-50/50 text-primary"
                : "border-border bg-card/40 text-muted-foreground hover:border-primary/50 hover:bg-muted/40",
              (error || dropError) && "border-danger/60 bg-danger/5",
            )}
          >
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary-50 text-primary">
              <UploadCloud className="h-6 w-6" aria-hidden />
            </span>
            <span className="flex flex-col gap-1">
              <span className="text-sm font-medium text-foreground">
                {t("patient.newRequest.dropHere")}
              </span>
              <span className="flex flex-wrap items-center justify-center gap-1.5 text-xs">
                <span
                  className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 font-medium text-primary-foreground"
                >
                  {t("patient.newRequest.browse")}
                </span>
                <span aria-hidden>{t("patient.newRequest.or")}</span>
              </span>
            </span>
          </div>
        )}

        {/* Camera capture — a second, visually-subtle affordance for mobile. */}
        {!file ? (
          <button
            type="button"
            onClick={() => document.getElementById(cameraInputId)?.click()}
            className="inline-flex h-10 items-center justify-center gap-2 self-start rounded-md text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          >
            <Camera className="h-4 w-4" aria-hidden />
            {t("patient.newRequest.takePhoto")}
          </button>
        ) : null}

        {/* Hidden file inputs (browse + camera). */}
        <input
          ref={browseInputRef}
          id={browseInputId}
          type="file"
          // P1-1 fix: include image/jfif. The backend, the magic-byte
          // detector, and imageValidation.ts all accept .jfif; without
          // this attribute, native file pickers grey out the .jfif
          // files that Windows + web-saved image downloads produce.
          // The three allowlists (backend MIME, backend ext, frontend
          // accept) must stay in sync — see AGENTS.md "Medication-image
          // file format support".
          accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/jfif"
          className="sr-only"
          tabIndex={-1}
          onChange={(e) => pickFromEvent(e.target.files)}
          aria-hidden
        />
        <input
          id={cameraInputId}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/jfif"
          capture="environment"
          className="sr-only"
          tabIndex={-1}
          onChange={(e) => pickFromEvent(e.target.files)}
          aria-hidden
        />

        {/* Status/error text region (announced). */}
        <div aria-live="polite">
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : dropError ? (
            <p role="alert" className="text-sm text-danger">
              {dropError}
            </p>
          ) : hint ? (
            <p className="text-sm text-muted-foreground">{hint}</p>
          ) : null}
        </div>
      </div>
    );
  },
);
