import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RiCheckLine, RiArrowRightLine, RiFileCopyLine, RiExternalLinkLine } from "react-icons/ri";
import { fundsFor, type Submission } from "../../services/ibc/client";
import { amountText, chains, other, type Network } from "../../services/ibc/route";
import { trackTransfer } from "../../services/ibc/track";

export function NetworkMark({ network }: { network: Network }) {
  return network === "tat" ? (
    <span className="grid size-10 shrink-0 place-items-center rounded-full bg-cyan-300 text-xl font-bold text-slate-950">T</span>
  ) : (
    <span className="grid size-10 shrink-0 place-items-center rounded-full bg-gradient-to-tr from-indigo-600 via-violet-500 to-fuchsia-300">
      <svg viewBox="0 0 32 32" aria-hidden className="size-7 fill-none stroke-white" strokeWidth="1.8" strokeLinejoin="round">
        <path d="M13 4h6v5a10 10 0 1 1-6 0ZM10 4h12M6 18c7 4 12-5 20-1" />
        <circle cx="13" cy="22" r="1.1" /><circle cx="19" cy="20" r=".65" />
      </svg>
    </span>
  );
}

export function Account({ network, address }: { network: Network; address: string }) {
  const [copied, setCopied] = useState("");
  const name = chains[network].name;
  const balance = useQuery({
    queryKey: ["ibc-funds", network, address],
    queryFn: () => fundsFor(network, address), retry: 1, refetchInterval: 30_000,
  });
  const funds = balance.isError ? undefined : balance.data;
  async function copy() {
    try { await navigator.clipboard.writeText(address); setCopied("Copied"); }
    catch { setCopied("Select the address to copy it."); }
  }
  return (
    <section className="space-y-3 py-5">
      <div className="flex items-center gap-3">
        <NetworkMark network={network} />
        <div className="min-w-0 grow">
          <h3 className="text-sm text-slate-400">{name}</h3>
          <p className="break-words text-lg font-semibold tabular-nums text-white">
            {funds ? amountText(funds.tat) + " TAT" : balance.isError ? "Unavailable" : "Loading…"}
          </p>
        </div>
        <button type="button" className="rounded-xl border border-white/10 p-2.5 text-slate-300 hover:text-cyan-300"
          onClick={copy} aria-label={"Copy " + name + " address"}>
          {copied === "Copied" ? <RiCheckLine /> : <RiFileCopyLine />}
        </button>
      </div>
      <div className="select-all break-all font-mono text-xs leading-5 text-slate-400">{address}</div>
      {copied && <p role="status" className="text-xs text-cyan-200">{copied}</p>}
      {balance.isError && <button className="text-cyan-300" onClick={() => void balance.refetch()}>Retry balance</button>}
      {network === "osmo" && funds && (
        <div className="flex flex-wrap justify-between gap-2 text-sm text-slate-400">
          Network fees <span className={funds.gas ? "text-slate-200" : "text-amber-300"}>{amountText(funds.gas)} OSMO available</span>
        </div>
      )}
    </section>
  );
}

export function RouteLine({ source }: { source: Network }) {
  return <div className="flex flex-wrap items-center gap-2 text-sm text-slate-300">
    {chains[source].name} <RiArrowRightLine className="text-cyan-300" /> {chains[other(source)].name}
  </div>;
}

export function Row({ label, value }: { label: string; value: string }) {
  return <div className="grid gap-1 text-sm sm:grid-cols-[7rem_minmax(0,1fr)] sm:gap-3">
    <dt className="text-slate-400">{label}</dt><dd className="break-all text-white sm:text-right">{value}</dd>
  </div>;
}

const stages = {
  submitted: "Waiting for source confirmation",
  relaying: "Sent · waiting for IBC acknowledgement",
  delivered: "Delivered · acknowledgement verified",
  refunded: "Destination rejected the transfer · refunded",
  timeout: "Packet timed out · refunded",
  failed: "Source transaction failed",
};

export function Tracker({ transfer, unknown, onClose }: {
  transfer: Submission; unknown: boolean; onClose: () => void;
}) {
  const cache = useQueryClient();
  const query = useQuery({
    queryKey: ["ibc-tracking", transfer.hash],
    queryFn: () => trackTransfer(transfer), retry: false,
    refetchInterval: q => {
      const stage = q.state.data?.stage;
      if (stage && stage !== "submitted" && stage !== "relaying") return false;
      return Date.now() > transfer.timeoutMs || q.state.error ? 30_000 : 7_000;
    },
  });
  const { stage = "submitted", sequence, proofHash } = query.data ?? {};
  const pending = stage === "submitted" || stage === "relaying";
  const explorer = chains[transfer.source].explorer;
  useEffect(() => {
    if (stage !== "submitted") {
      void cache.invalidateQueries({ queryKey: ["ibc-funds"] });
      void cache.invalidateQueries({ queryKey: ["tat-balance"] });
    }
  }, [stage, cache]);
  return <section className="space-y-5">
    <RouteLine source={transfer.source} />
    <div>
      <h2 className="text-3xl font-semibold text-white">{amountText(transfer.amount)} TAT</h2>
      <p role="status" className={"mt-2 " + (stage === "delivered" ? "text-emerald-300" : "text-amber-200")}>
        {stages[stage]}
      </p>
    </div>
    <dl className="space-y-3">
      <Row label="Recipient" value={transfer.receiver} />
      {sequence && <Row label="IBC packet" value={chains[transfer.source].channel + " · #" + sequence} />}
    </dl>
    <a target="_blank" rel="noreferrer" href={explorer + transfer.hash} className="block rounded-xl bg-black/20 p-4">
      <span className="flex items-center gap-2 text-sm text-cyan-300">Source transaction <RiExternalLinkLine /></span>
      <span className="mt-2 block break-all font-mono text-xs leading-5">{transfer.hash}</span>
    </a>
    {proofHash && <a target="_blank" rel="noreferrer" href={explorer + proofHash}>
      <span className="flex items-center gap-2 text-sm text-cyan-300">View {stage === "timeout" ? "timeout" : "acknowledgement"} <RiExternalLinkLine /></span>
    </a>}
    {pending ? <>
      <p className="text-sm leading-6 text-slate-300">
        {query.isError ? "Status is unavailable. " : unknown && stage === "submitted" ? "Broadcast result unknown. " : ""}
        Do not resend. Keep the hash and check the explorer. A timeout alone does not confirm a refund.
      </p>
      <button disabled={query.isFetching} className="text-cyan-300" onClick={() => void query.refetch()}>
        {query.isFetching ? "Checking…" : "Check status"}
      </button>
      {Date.now() > transfer.timeoutMs && <button className="block text-slate-400" onClick={() => {
        if (window.confirm("This will stop tracking without cancelling the transfer. Have you verified the result separately?")) onClose();
      }}>Stop tracking</button>}
    </> : <button className="rounded-xl border border-white/15 px-5 py-3" onClick={onClose}>Done</button>}
  </section>;
}
