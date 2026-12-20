import { http } from "@/api/client";

export interface ExchangeExpirationPayload { quantity: number; expiration_date: string }
export interface ExchangeLinePayload {
  medication_code?: string | null;
  medication_name?: string | null;
  quantity: number;
  price_per_box?: number | null;
  total_price?: number | null;
  lot_number?: string | null;
  expiration_date?: string | null;
}
export interface ExchangeCreatePayload {
  intent: "GIVE" | "NEED";
  medication_code?: string | null;
  medication_name?: string | null;
  quantity: number;
  price_per_box?: number | null;
  total_price?: number | null;
  lot_number?: string | null;
  valid_until: string;
  description?: string | null;
  wilaya_codes?: string[];
  expirations?: ExchangeExpirationPayload[];
  lines?: ExchangeLinePayload[];
}
export interface ExchangeOfferPayload {
  quantity?: number | null;
  price_per_box?: number | null;
  total_price?: number | null;
  medication_code?: string | null;
  medication_name?: string | null;
  message?: string | null;
  valid_until?: string | null;
  parent_offer_id?: string | null;
}

export const exchangeApi = {
  searchMeds: (q: string, limit=20) => http<{code:string;name:string;dci:string;form:string;dosage:string}[]>({ url: "/exchanges/medications/search", method:"GET", params:{ q, limit }}),
  create: (p: ExchangeCreatePayload) => http<any>({ url:"/exchanges", method:"POST", data:p }),
  marketplace: (params: Record<string,any>) => http<any>({ url:"/exchanges/marketplace", method:"GET", params }),
  my: (params: Record<string,any>) => http<any>({ url:"/exchanges/my", method:"GET", params }),
  received: (params: Record<string,any>) => http<any>({ url:"/exchanges/received", method:"GET", params }),
  history: (params: Record<string,any>) => http<any>({ url:"/exchanges/history", method:"GET", params }),
  get: (id:string) => http<any>({ url:`/exchanges/${id}`, method:"GET"}),
  cancel: (id:string) => http<any>({ url:`/exchanges/${id}/cancel`, method:"POST"}),
  listOffers: (id:string) => http<any[]>({ url:`/exchanges/${id}/offers`, method:"GET"}),
  createOffer: (id:string, p: ExchangeOfferPayload) => http<any>({ url:`/exchanges/${id}/offers`, method:"POST", data:p }),
  acceptOffer: (offerId:string) => http<any>({ url:`/exchanges/offers/${offerId}/accept`, method:"POST"}),
  rejectOffer: (offerId:string) => http<any>({ url:`/exchanges/offers/${offerId}/reject`, method:"POST"}),
  cancelOffer: (offerId:string) => http<any>({ url:`/exchanges/offers/${offerId}/cancel`, method:"POST"}),
};
