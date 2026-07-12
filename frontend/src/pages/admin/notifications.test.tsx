import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { AdminNotificationsPage } from "@/pages/admin/notifications";
import { I18nProvider } from "@/i18n";
import type { NotificationRead } from "@/types/domain";

vi.mock("@/hooks/useNotifications", () => ({
  useUnreadCount: () => ({ data: { unread_count: 2 } }),
  useNotifications: vi.fn(),
  useMarkRead: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

import { useNotifications, useMarkRead } from "@/hooks/useNotifications";
import { toast } from "sonner";

// Loose-typed helpers so the mocked hooks can return partial shapes without
// tripping the strict UseQueryResult/UseMutationResult structural checks.
function notifResult(data: NotificationRead[] | undefined, isLoading: boolean, isError: boolean) {
  return { data, isLoading, isError } as unknown as ReturnType<typeof useNotifications>;
}
function markReadResult(overrides: Partial<{ mutate: ReturnType<typeof vi.fn>; mutateAsync: ReturnType<typeof vi.fn>; isPending: boolean }> = {}) {
  return {
    mutate: vi.fn(),
    mutateAsync: vi.fn().mockResolvedValue(undefined),
    isPending: false,
    ...overrides,
  } as unknown as ReturnType<typeof useMarkRead>;
}

function renderPage(client?: QueryClient) {
  const c = client ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={c}>
      <I18nProvider>
        <MemoryRouter>
          <AdminNotificationsPage />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

function notification(overrides: Partial<NotificationRead> = {}): NotificationRead {
  return {
    id: "n-1",
    type: "response_received",
    title: "New response",
    message: "A pharmacy responded to your request",
    is_read: false,
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

/**
 * Admin notifications page tests (F5.14).
 */
describe("AdminNotificationsPage", () => {
  beforeEach(() => {
    vi.mocked(useNotifications).mockReturnValue(notifResult([], false, false));
    vi.mocked(useMarkRead).mockReturnValue(markReadResult());
    vi.mocked(toast.info).mockClear();
    vi.mocked(toast.success).mockClear();
  });

  it("renders the unread badge count", () => {
    renderPage();
    expect(screen.getByText(/2 unread/i)).toBeInTheDocument();
  });

  it("renders loading state", () => {
    vi.mocked(useNotifications).mockReturnValue(notifResult(undefined, true, false));
    renderPage();
    // The spinner region
    expect(document.querySelector(".animate-spin")).toBeInTheDocument();
  });

  it("renders notifications on success", () => {
    vi.mocked(useNotifications).mockReturnValue(
      notifResult(
        [
          notification({ title: "First notification" }),
          notification({ id: "n-2", title: "Second notification" }),
        ],
        false,
        false,
      ),
    );
    renderPage();
    expect(screen.getByText("First notification")).toBeInTheDocument();
    expect(screen.getByText("Second notification")).toBeInTheDocument();
  });

  it("renders empty state when no notifications", () => {
    vi.mocked(useNotifications).mockReturnValue(notifResult([], false, false));
    renderPage();
    expect(screen.getByText(/no notifications/i)).toBeInTheDocument();
  });

  it("renders error state on failure", () => {
    vi.mocked(useNotifications).mockReturnValue(notifResult(undefined, false, true));
    renderPage();
    expect(screen.getByText(/couldn.t load notifications/i)).toBeInTheDocument();
  });

  it("filters to unread only", () => {
    vi.mocked(useNotifications).mockReturnValue(
      notifResult(
        [
          notification({ id: "n-1", title: "Unread one", is_read: false }),
          notification({ id: "n-2", title: "Read one", is_read: true }),
        ],
        false,
        false,
      ),
    );
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /^unread$/i }));
    expect(screen.getByText("Unread one")).toBeInTheDocument();
    expect(screen.queryByText("Read one")).not.toBeInTheDocument();
  });

  it("filters to read only", () => {
    vi.mocked(useNotifications).mockReturnValue(
      notifResult(
        [
          notification({ id: "n-1", title: "Unread one", is_read: false }),
          notification({ id: "n-2", title: "Read one", is_read: true }),
        ],
        false,
        false,
      ),
    );
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /^read$/i }));
    expect(screen.getByText("Read one")).toBeInTheDocument();
    expect(screen.queryByText("Unread one")).not.toBeInTheDocument();
  });

  it("selects a notification via checkbox", () => {
    vi.mocked(useNotifications).mockReturnValue(
      notifResult([notification({ id: "n-1", title: "Test notif" })], false, false),
    );
    renderPage();
    const checkbox = screen.getByLabelText(/select notification: test notif/i);
    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();
    expect(screen.getByText(/1 selected/i)).toBeInTheDocument();
  });

  it("marks single notification read via button", () => {
    const mockMutate = vi.fn();
    vi.mocked(useMarkRead).mockReturnValue(markReadResult({ mutate: mockMutate }));
    vi.mocked(useNotifications).mockReturnValue(
      notifResult([notification({ id: "n-1", is_read: false })], false, false),
    );
    renderPage();
    const markReadBtn = screen.getByLabelText(/mark as read/i);
    fireEvent.click(markReadBtn);
    expect(mockMutate).toHaveBeenCalledWith("n-1");
  });

  it("shows select all button", () => {
    vi.mocked(useNotifications).mockReturnValue(
      notifResult([notification({ id: "n-1" })], false, false),
    );
    renderPage();
    expect(screen.getByRole("button", { name: /select all/i })).toBeInTheDocument();
  });

  it("shows bulk mark read button when items are selected", () => {
    vi.mocked(useNotifications).mockReturnValue(
      notifResult([notification({ id: "n-1", title: "Test" })], false, false),
    );
    renderPage();
    const checkbox = screen.getByLabelText(/select notification: test/i);
    fireEvent.click(checkbox);
    expect(screen.getByRole("button", { name: /mark selected as read/i })).toBeInTheDocument();
  });

  it("selects all and marks read in bulk", async () => {
    const mockMutateAsync = vi.fn().mockResolvedValue(undefined);
    vi.mocked(useMarkRead).mockReturnValue(markReadResult({ mutateAsync: mockMutateAsync }));
    vi.mocked(useNotifications).mockReturnValue(
      notifResult(
        [
          notification({ id: "n-1", is_read: false }),
          notification({ id: "n-2", is_read: false }),
        ],
        false,
        false,
      ),
    );
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /select all/i }));
    const markBtn = screen.getByRole("button", { name: /mark selected as read/i });
    fireEvent.click(markBtn);
    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledTimes(2);
    });
  });
});
