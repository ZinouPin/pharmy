/** Exchange list-item shapes (mirror backend ExchangeRead; no logic change). */

export interface ExchangeExpiration {
  quantity: number;
  expiration_date: string;
}

export interface ExchangeLine {
  id: string;
  medication_code?: string | null;
  medication_name: string;
  medication_dci?: string | null;
  quantity: number;
  price_per_box?: number | null;
  total_price?: number | null;
  lot_number?: string | null;
  expiration_date?: string | null;
}

export interface ExchangeListItem {
  id: string;
  intent: "GIVE" | "NEED";
  medication_code?: string | null;
  medication_name: string;
  medication_dci?: string | null;
  quantity: number;
  price_per_box?: number | null;
  total_price?: number | null;
  lot_number?: string | null;
  valid_until: string;
  status: string;
  description?: string | null;
  expirations?: ExchangeExpiration[];
  lines?: ExchangeLine[];
  pharmacy_name?: string | null;
  pharmacy_address?: string | null;
  wilaya_display?: string | null;
  offers_count?: number;
}

export interface ExchangeListResponse {
  items: ExchangeListItem[];
  total: number;
  limit: number;
  offset: number;
}

export interface MedicationOption {
  code: string;
  name: string;
  dci: string;
  form: string;
  dosage: string;
}
