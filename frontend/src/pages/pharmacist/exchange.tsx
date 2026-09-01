import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { exchangeApi } from "@/api/exchange";
import { keys } from "@/api/keys";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { useI18n } from "@/i18n";
import { Link } from "react-router-dom";

export function PharmacistExchangePage() {
  const { t } = useI18n();
  const [tab, setTab] = useState<"marketplace"|"my"|"history">("marketplace");
  const [showCreate, setShowCreate] = useState(false);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("exchange.title")} description={t("exchange.subtitle")} />
      <div className="flex gap-2">
        <Button variant={tab==="marketplace"?"default":"outline"} onClick={()=>setTab("marketplace")}>{t("exchange.marketplace")}</Button>
        <Button variant={tab==="my"?"default":"outline"} onClick={()=>setTab("my")}>{t("exchange.myExchanges")}</Button>
        <Button variant={tab==="history"?"default":"outline"} onClick={()=>setTab("history")}>{t("exchange.history")}</Button>
        <Button onClick={()=>setShowCreate(!showCreate)}>{t("exchange.create")}</Button>
      </div>
      {showCreate && <CreateForm onDone={()=>setShowCreate(false)} />}
      {tab==="marketplace" && <Marketplace />}
      {tab==="my" && <MyExchanges />}
      {tab==="history" && <History />}
    </div>
  );
}

function Marketplace() {
  const { data, isLoading } = useQuery({ queryKey: keys.exchange.marketplace({}), queryFn: ()=>exchangeApi.marketplace({ limit:20, offset:0 }) });
  const items = (data as any)?.items ?? [];
  if (isLoading) return <div>Loading...</div>;
  if (!items.length) return <div>No exchanges</div>;
  return <div className="flex flex-col gap-3">{items.map((ex:any)=><ExchangeCard key={ex.id} ex={ex} />)}</div>;
}
function MyExchanges() {
  const { data, isLoading } = useQuery({ queryKey: keys.exchange.my({}), queryFn: ()=>exchangeApi.my({ limit:20, offset:0 }) });
  const items = (data as any)?.items ?? [];
  if (isLoading) return <div>Loading...</div>;
  if (!items.length) return <div>No exchanges</div>;
  return <div className="flex flex-col gap-3">{items.map((ex:any)=><ExchangeCard key={ex.id} ex={ex} showCancel />)}</div>;
}
function History() {
  const { data, isLoading } = useQuery({ queryKey: ["exchange","history"], queryFn: ()=>exchangeApi.history({ limit:20, offset:0 }) });
  const items = (data as any)?.items ?? [];
  if (isLoading) return <div>Loading...</div>;
  if (!items.length) return <div>No history</div>;
  return <div className="flex flex-col gap-3">{items.map((ex:any)=><ExchangeCard key={ex.id} ex={ex} />)}</div>;
}

function ExchangeCard({ ex, showCancel }: { ex:any; showCancel?:boolean }) {
  const qc = useQueryClient();
  const cancel = useMutation({ mutationFn: ()=>exchangeApi.cancel(ex.id), onSuccess: ()=>qc.invalidateQueries({ queryKey: keys.exchange.all })});
  return (
    <div className="rounded-lg border bg-card p-4">
      <div className="flex items-center gap-2">
        <Badge tone={ex.intent==="GIVE"?"success":"primary"}>{ex.intent}</Badge>
        <span className="font-medium">{ex.medication_name}</span>
        <Badge tone="neutral">{ex.status}</Badge>
      </div>
      <div className="text-sm text-muted-foreground">Qty: {ex.quantity} • {ex.price_per_box ?? "-"} DZD/box • Total: {ex.total_price ?? "-"} DZD</div>
      {ex.expirations?.length ? <div className="text-xs">Expirations: {ex.expirations.map((e:any)=>`${e.quantity}→${new Date(e.expiration_date).toLocaleDateString()}`).join(", ")}</div> : null}
      <div className="text-xs">Valid until: {new Date(ex.valid_until).toLocaleString()} • {ex.pharmacy_name} {ex.pharmacy_address}</div>
      <div className="flex gap-2 mt-2">
        <Link to={`/pharmacist/exchange/${ex.id}`} className="text-sm text-primary underline">View</Link>
        {showCancel && ex.status==="active" && <Button size="sm" variant="outline" onClick={()=>cancel.mutate()} disabled={cancel.isPending}>Cancel</Button>}
      </div>
    </div>
  );
}

function CreateForm({ onDone }: { onDone:()=>void }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [intent, setIntent] = useState<"GIVE"|"NEED">("GIVE");
  const [medCode, setMedCode] = useState("");
  const [medName, setMedName] = useState("");
  const [qty, setQty] = useState(10);
  const [ppb, setPpb] = useState("");
  const [tp, setTp] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [exps, setExps] = useState<{quantity:number; expiration_date:string}[]>([]);
  const [search, setSearch] = useState("");
  const medsQuery = useQuery({ queryKey: ["meds", search], queryFn: ()=>exchangeApi.searchMeds(search), enabled: search.length>=1 });
  const mut = useMutation({ mutationFn: (payload:any)=>exchangeApi.create(payload), onSuccess: ()=>{ qc.invalidateQueries({queryKey: keys.exchange.all}); onDone(); }});

  return (
    <div className="rounded-lg border bg-card p-4 flex flex-col gap-3">
      <div className="flex gap-2">
        <Button variant={intent==="GIVE"?"default":"outline"} onClick={()=>setIntent("GIVE")}>{t("exchange.give")}</Button>
        <Button variant={intent==="NEED"?"default":"outline"} onClick={()=>setIntent("NEED")}>{t("exchange.need")}</Button>
      </div>
      <Input placeholder={t("exchange.searchMedication")} value={search} onChange={e=>setSearch(e.target.value)} />
      {medsQuery.data && (medsQuery.data as any).length ? <div className="border rounded max-h-40 overflow-auto">{(medsQuery.data as any).map((m:any)=><button key={m.code} className="block w-full text-left p-2 hover:bg-muted text-sm" onClick={()=>{ setMedCode(m.code); setMedName(m.name); setSearch(m.name);}}>{m.name} ({m.dci})</button>)}</div> : null}
      <div className="text-sm">Selected: {medName || medCode || "none"}</div>
      <Input type="number" placeholder={t("exchange.quantity")} value={qty} onChange={e=>setQty(Number(e.target.value))} />
      <Input type="number" placeholder={t("exchange.pricePerBox")} value={ppb} onChange={e=>setPpb(e.target.value)} />
      <Input type="number" placeholder={t("exchange.totalPrice")} value={tp} onChange={e=>setTp(e.target.value)} />
      <Input type="datetime-local" value={validUntil} onChange={e=>setValidUntil(e.target.value)} />
      <div>
        <div className="text-sm font-medium">{t("exchange.expirations")}</div>
        {exps.map((e,i)=><div key={i} className="text-xs">{e.quantity} → {e.expiration_date} <button onClick={()=>setExps(exps.filter((_,j)=>j!==i))}>x</button></div>)}
        <AddExp onAdd={(q,d)=>setExps([...exps, {quantity:q, expiration_date:d}])} />
      </div>
      <Button onClick={()=>{
        const payload:any = { intent, quantity: qty, valid_until: validUntil ? new Date(validUntil).toISOString() : new Date(Date.now()+ 86400000).toISOString(), medication_code: medCode || undefined, medication_name: medName || undefined, price_per_box: ppb ? Number(ppb): undefined, total_price: tp ? Number(tp): undefined, expirations: exps.map(e=>({ quantity:e.quantity, expiration_date: new Date(e.expiration_date).toISOString()})) };
        mut.mutate(payload);
      }} disabled={mut.isPending}>Create</Button>
      {mut.isError && <div className="text-sm text-danger">{(mut.error as any)?.message}</div>}
    </div>
  );
}
function AddExp({ onAdd }: { onAdd:(q:number,d:string)=>void }) {
  const [q,setQ]=useState(10);
  const [d,setD]=useState("");
  return <div className="flex gap-2"><Input type="number" value={q} onChange={e=>setQ(Number(e.target.value))} className="w-24"/><Input type="date" value={d} onChange={e=>setD(e.target.value)} /><Button size="sm" onClick={()=>{ if(d) onAdd(q,d); setD("");}}>Add</Button></div>;
}
