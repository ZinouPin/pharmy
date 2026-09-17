import { useState } from "react";
import { useParams } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { exchangeApi } from "@/api/exchange";
import { keys } from "@/api/keys";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ExchangeListItem } from "@/features/exchange/types";

export function PharmacistExchangeDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { data: ex } = useQuery({ queryKey: keys.exchange.detail(id!), queryFn: ()=>exchangeApi.get(id!), enabled: !!id });
  const { data: offers } = useQuery({ queryKey: keys.exchange.offers(id!), queryFn: ()=>exchangeApi.listOffers(id!), enabled: !!id });
  const [qty,setQty]=useState("");
  const [ppb,setPpb]=useState("");
  const [msg,setMsg]=useState("");
  const createOffer = useMutation({ mutationFn: (p:any)=>exchangeApi.createOffer(id!, p), onSuccess: ()=>qc.invalidateQueries({ queryKey: keys.exchange.offers(id!)})});
  const accept = useMutation({ mutationFn: (oid:string)=>exchangeApi.acceptOffer(oid), onSuccess: ()=>qc.invalidateQueries({ queryKey: keys.exchange.offers(id!)})});
  const reject = useMutation({ mutationFn: (oid:string)=>exchangeApi.rejectOffer(oid), onSuccess: ()=>qc.invalidateQueries({ queryKey: keys.exchange.offers(id!)})});
  if (!ex) return <div>Loading...</div>;
  const e = ex as unknown as ExchangeListItem;
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">{e.medication_name} ({e.intent})</h1>
      <div>Qty {e.quantity} • {e.price_per_box} DZD/box • Total {e.total_price}{e.lot_number ? ` • Lot ${e.lot_number}` : ""}</div>
      <div>Status {e.status} • Valid until {new Date(e.valid_until).toLocaleString()}</div>
      <div>{e.pharmacy_name} - {e.pharmacy_address}</div>
      {(e.lines?.length ?? 0) > 0 ? (
        <div className="border rounded p-3">
          <h3 className="font-medium">Medications ({e.lines!.length})</h3>
          {e.lines!.map((l) => (
            <div key={l.id} className="border-t py-1 text-sm">
              <div>{l.medication_name} • Qty {l.quantity}{l.price_per_box != null ? ` • ${l.price_per_box} DZD/box` : ""}{l.total_price != null ? ` • Total ${l.total_price} DZD` : ""}</div>
              {(l.lot_number || l.expiration_date) && (
                <div className="text-xs text-muted-foreground">{l.lot_number ? `Lot ${l.lot_number}` : ""}{l.lot_number && l.expiration_date ? " • " : ""}{l.expiration_date ? `Expires ${new Date(l.expiration_date).toLocaleDateString()}` : ""}</div>
              )}
            </div>
          ))}
          {e.total_price != null && <div className="border-t pt-1 text-sm font-medium">Grand total {e.total_price} DZD</div>}
        </div>
      ) : null}
      {e.description ? <div className="text-sm">Notes: {e.description}</div> : null}
      <div className="border rounded p-3">
        <h3 className="font-medium">Offers / Counter-offers</h3>
        {(offers as any)?.map((o:any)=><div key={o.id} className="border-t py-2 flex justify-between">
          <div><div>{o.pharmacy_name} qty {o.quantity ?? "-"} price {o.price_per_box ?? "-"} status {o.status}</div><div className="text-xs">{o.message}</div></div>
          {o.status==="pending" && e.creator_id !== o.creator_id ? <div className="flex gap-1"><Button size="sm" onClick={()=>accept.mutate(o.id)}>Accept</Button><Button size="sm" variant="outline" onClick={()=>reject.mutate(o.id)}>Reject</Button></div> : <span className="text-xs">{o.status}</span>}
        </div>)}
      </div>
      <div className="border rounded p-3 flex flex-col gap-2">
        <h3 className="font-medium">Send Counter-offer</h3>
        <Input placeholder="quantity" value={qty} onChange={e=>setQty(e.target.value)} />
        <Input placeholder="price per box" value={ppb} onChange={e=>setPpb(e.target.value)} />
        <Input placeholder="message" value={msg} onChange={e=>setMsg(e.target.value)} />
        <Button onClick={()=>createOffer.mutate({ quantity: qty?Number(qty):undefined, price_per_box: ppb?Number(ppb):undefined, message: msg || undefined })}>Send</Button>
      </div>
    </div>
  );
}
