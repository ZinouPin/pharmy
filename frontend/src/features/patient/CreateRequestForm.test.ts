import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { createRequestSchema, PROCESSING_MESSAGES, CreateRequestForm } from "@/features/patient/CreateRequestForm";
import { MAX_IMAGE_BYTES } from "@/lib/imageValidation";
import { I18nProvider } from "@/i18n";
import { dictionary as en } from "@/i18n/locales/en";

function png(name = "rx.png", size = 1024): File {
  return new File([new Uint8Array(size)], name, { type: "image/png" });
}

// ---------- CreateRequestForm component test mocks ----------

const mockNavigate = vi.fn();
vi.mock("react-router-dom", () => ({
  useNavigate: () => mockNavigate,
}));

const mockMutateAsync = vi.fn().mockResolvedValue({ id: "new-req-1" });
const mockCancel = vi.fn();
vi.mock("@/hooks/usePatientRequests", () => ({
  useCreateRequest: () => ({
    mutateAsync: mockMutateAsync,
    cancel: mockCancel,
  }),
}));

const mockRedact = vi.fn();
const mockReset = vi.fn();
const mockSetZones = vi.fn();
const mockConfirm = vi.fn();
vi.mock("@/hooks/useRedactPrescription", () => ({
  useRedactPrescription: () => ({
    status: "idle",
    progress: 0,
    originalUrl: null,
    imgW: 0,
    imgH: 0,
    zones: [],
    error: null,
    redact: mockRedact,
    setZones: mockSetZones,
    confirm: mockConfirm,
    reset: mockReset,
  }),
}));

vi.mock("@/auth", () => ({
  useAuth: () => ({ role: "patient", status: "approved" }),
}));

vi.mock("@/hooks/useProfile", () => ({
  usePatientProfile: () => ({ data: null }),
}));

vi.mock("@/components/ui/wilaya-multi-select", () => ({
  WilayaMultiSelect: () => React.createElement("div", { "data-testid": "wilaya-multi-select" }),
}));

// ---------- Helpers ----------

function makeWrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return React.createElement(
      QueryClientProvider,
      { client: qc },
      React.createElement(I18nProvider, null, children),
    );
  };
}

function t(key: string): string {
  const parts = key.split(".");
  let value: unknown = en;
  for (const part of parts) {
    value = (value as Record<string, unknown>)[part];
  }
  return value as string;
}

// ---------- Schema tests (original) ----------

describe("createRequestSchema (F3.2 validation)", () => {
  it("fails when the image is missing", () => {
    const res = createRequestSchema.safeParse({ description: "Aspirin", image: null });
    expect(res.success).toBe(false);
  });

  it("fails when the image is empty (0 bytes)", () => {
    const res = createRequestSchema.safeParse({ description: "x", image: png("a.png", 0) });
    expect(res.success).toBe(false);
  });

  it("fails when the image exceeds the size cap", () => {
    const res = createRequestSchema.safeParse({
      description: "x",
      image: png("big.png", MAX_IMAGE_BYTES + 1),
    });
    expect(res.success).toBe(false);
  });

  it("passes with a valid image and no description", () => {
    const res = createRequestSchema.safeParse({ description: "", image: png(), with_chifa: "with", wilaya_codes: ["19"] });
    expect(res.success).toBe(true);
  });

  it("passes with a valid image and a short description", () => {
    const res = createRequestSchema.safeParse({ description: "Amoxicillin 500mg", image: png(), with_chifa: "with", wilaya_codes: ["19"] });
    expect(res.success).toBe(true);
  });

  it("fails when no wilaya is selected", () => {
    const res = createRequestSchema.safeParse({ description: "x", image: png(), with_chifa: "with", wilaya_codes: [] });
    expect(res.success).toBe(false);
  });

  it("rejects a description over 1000 characters", () => {
    const res = createRequestSchema.safeParse({
      description: "x".repeat(1001),
      image: png(),
    });
    expect(res.success).toBe(false);
  });

  it("passes with full prescription mode and no description", () => {
    const res = createRequestSchema.safeParse({
      prescription_mode: "full",
      description: "",
      image: png(),
      with_chifa: "with",
      wilaya_codes: ["19"],
    });
    expect(res.success).toBe(true);
  });

  it("fails with specific mode and empty description", () => {
    const res = createRequestSchema.safeParse({
      prescription_mode: "specific",
      description: "",
      image: png(),
      with_chifa: "with",
      wilaya_codes: ["19"],
    });
    expect(res.success).toBe(false);
  });

  it("fails with specific mode and whitespace-only description", () => {
    const res = createRequestSchema.safeParse({
      prescription_mode: "specific",
      description: "   \n\t  ",
      image: png(),
      with_chifa: "with",
      wilaya_codes: ["19"],
    });
    expect(res.success).toBe(false);
  });
});

describe("PROCESSING_MESSAGES (server AI phase UX)", () => {
  it("has exactly 3 stages in the right order", () => {
    expect(PROCESSING_MESSAGES).toHaveLength(3);
    expect(PROCESSING_MESSAGES[0]).toBe("patient.newRequest.processing.aiAnalyzing");
    expect(PROCESSING_MESSAGES[1]).toBe("patient.newRequest.processing.aiVerifying");
    expect(PROCESSING_MESSAGES[2]).toBe("patient.newRequest.processing.aiFinalizing");
  });

  it("every processing key exists in the English locale", () => {
    for (const key of PROCESSING_MESSAGES) {
      const parts = key.split(".");
      let value: unknown = en;
      for (const part of parts) {
        value = (value as Record<string, unknown>)[part];
      }
      expect(value).toBeTypeOf("string");
      expect((value as string).length).toBeGreaterThan(0);
    }
  });

  it("processing hint exists in the English locale", () => {
    const hint = (en.patient as Record<string, unknown>).newRequest as Record<string, unknown>;
    const processing = hint.processing as Record<string, unknown>;
    expect(processing.hint).toBeTypeOf("string");
    expect((processing.hint as string).length).toBeGreaterThan(0);
  });
});

// ---------- Card picker component tests ----------

describe("CreateRequestForm — card picker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders two choice cards with no form fields", () => {
    render(React.createElement(CreateRequestForm), { wrapper: makeWrapper() });

    expect(screen.getByText(t("patient.newRequest.cardPrescriptionTitle"))).toBeInTheDocument();
    expect(screen.getByText(t("patient.newRequest.cardMedicationTitle"))).toBeInTheDocument();
    expect(screen.getByText(t("patient.newRequest.chooseTypeTitle"))).toBeInTheDocument();

    expect(screen.queryByText(t("patient.newRequest.wilayaLabel"))).not.toBeInTheDocument();
    expect(screen.queryByText(t("patient.newRequest.submit"))).not.toBeInTheDocument();
  });

  it("clicking Prescription card reveals the prescription form", async () => {
    const user = userEvent.setup();
    render(React.createElement(CreateRequestForm), { wrapper: makeWrapper() });

    await user.click(screen.getByText(t("patient.newRequest.cardPrescriptionTitle")));

    expect(screen.getByText(t("patient.newRequest.chifaLabel"))).toBeInTheDocument();
    expect(screen.getByText(t("patient.newRequest.modeLabel"))).toBeInTheDocument();
    expect(screen.getByText(t("patient.newRequest.submit"))).toBeInTheDocument();

    expect(screen.queryByText(t("patient.newRequest.medicationDescriptionLabel"))).not.toBeInTheDocument();
  });

  it("clicking Medication card reveals the medication form", async () => {
    const user = userEvent.setup();
    render(React.createElement(CreateRequestForm), { wrapper: makeWrapper() });

    await user.click(screen.getByText(t("patient.newRequest.cardMedicationTitle")));

    expect(screen.getByText(t("patient.newRequest.medicationDescriptionLabel"))).toBeInTheDocument();
    expect(screen.queryByText(t("patient.newRequest.chifaLabel"))).not.toBeInTheDocument();
    expect(screen.getByText(t("patient.newRequest.submit"))).toBeInTheDocument();
  });

  it("Change type button returns to the card picker", async () => {
    const user = userEvent.setup();
    render(React.createElement(CreateRequestForm), { wrapper: makeWrapper() });

    await user.click(screen.getByText(t("patient.newRequest.cardMedicationTitle")));
    expect(screen.getByText(t("patient.newRequest.changeType"))).toBeInTheDocument();

    await user.click(screen.getByText(t("patient.newRequest.changeType")));

    expect(screen.getByText(t("patient.newRequest.cardPrescriptionTitle"))).toBeInTheDocument();
    expect(screen.getByText(t("patient.newRequest.cardMedicationTitle"))).toBeInTheDocument();
    expect(screen.queryByText(t("patient.newRequest.submit"))).not.toBeInTheDocument();
  });
});
