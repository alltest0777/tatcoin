import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { RiArrowLeftLine, RiArrowLeftRightLine, RiLockLine, RiShieldCheckLine } from "react-icons/ri";
import { useWalletStore } from "../../stores/wallet-store";
import { confirmTransfer, prepareTransfer, type Review, type Submission } from "../../services/ibc/client";
import { amountText, chains, other, validAddress, walletAddresses, type Network } from "../../services/ibc/route";
import { loadSubmission } from "../../services/ibc/track";
import { Account, NetworkMark, RouteLine, Row, Tracker } from "./details";

const button = "w-full rounded-2xl bg-cyan-300 px-4 py-4 font-semibold! text-slate-950 transition hover:bg-cyan-200 disabled:cursor-not-allowed disabled:opacity-50";
const muted = "text-sm leading-6 text-slate-400";

export default function Transfer() {
  const tat = useWalletStore(s => s.address);
  const session = useWalletStore(s => s.sessionRevision);
  return <div className="mx-auto max-w-5xl">
    <Link to="/" className="inline-block lg:hidden"><span className="flex items-center gap-2 text-sm text-slate-400 hover:text-cyan-300">
      <RiArrowLeftLine /> Dashboard
    </span></Link>
    <h1 className="mb-6 mt-4 text-3xl lg:mt-0 font-semibold tracking-tight text-white">Cross-chain send</h1>
    {tat && validAddress("tat", tat)
      ? <Workspace key={tat + ":" + session} tat={tat} />
      : <Link to="/wallet"><span className="text-cyan-300">Open your TatCoin wallet to get started →</span></Link>}
  </div>;
}

function Workspace({ tat }: { tat: string }) {
  const signer = useWalletStore(s => s.signer);
  const addresses = walletAddresses(tat);
  const [pending, setPending] = useState<Submission | null>(() => loadSubmission(tat));
  const [source, setSource] = useState<Network>(pending?.source ?? "tat");
  const [amount, setAmount] = useState("");
  const [custom, setCustom] = useState(false);
  const [recipient, setRecipient] = useState("");
  const [review, setReview] = useState<Review | null>(null);
  const [busy, setBusy] = useState(false);
  const [unknown, setUnknown] = useState(false);
  const [error, setError] = useState("");
  const mounted = useRef(true);
  const inProgress = useRef(false);
  const destination = other(source);
  const from = chains[source], to = chains[destination];
  const receiver = custom ? recipient.trim() : addresses[destination];
  const storageKey = "tatcoin.ibc." + tat;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  function reset() {
    setAmount(""); setRecipient(""); setCustom(false); setReview(null); setError(""); setUnknown(false);
  }

  function forget() {
    sessionStorage.removeItem(storageKey);
    setPending(null);
    reset();
  }

  async function perform(action: "estimate" | "send") {
    if (!signer || inProgress.current || pending) return;
    const active = () => mounted.current && useWalletStore.getState().signer === signer;
    inProgress.current = true;
    setBusy(true);
    setError("");
    try {
      if (action === "estimate") {
        const next = await prepareTransfer(signer, tat, source, receiver, amount);
        if (active()) setReview(next);
      } else if (review) {
        const result = await confirmTransfer(signer, tat, review, active, data => {
          try { sessionStorage.setItem(storageKey, JSON.stringify(data)); }
          catch { throw new Error("Session storage is required to track the transfer. Nothing was sent."); }
          setPending(data);
        });
        if (result === "rejected") {
          forget();
          setError("The source network rejected the transaction. Check your funds and the fee.");
        } else {
          setUnknown(result === "unknown");
          setReview(null);
        }
      }
    } catch (e) {
      setReview(null);
      setError(e instanceof Error && e.message.length < 180 ? e.message :
        "Could not verify the networks or simulate the fee. Nothing was sent.");
    } finally {
      inProgress.current = false;
      setBusy(false);
    }
  }

  return <div className="grid items-start gap-5 min-[1150px]:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
    <div className="min-w-0 rounded-3xl border border-white/10 bg-gradient-to-br from-[#111f32] via-[#0e1727] to-[#0d1322] p-5 sm:p-7">
      {pending ? <Tracker transfer={pending} unknown={unknown} onClose={forget} />
        : review ? <ReviewPanel review={review} busy={busy} back={() => setReview(null)} confirm={() => void perform("send")} />
        : <form className="space-y-6" onSubmit={e => { e.preventDefault(); void perform("estimate"); }}>
          <fieldset disabled={busy} className="space-y-5">
            <legend className="sr-only">Transfer direction</legend>
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1 sm:gap-3">
              {([source, destination] as const).map((network, i) => <div key={network}
                className={"flex min-w-0 flex-col items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.035] px-1 py-4 sm:px-3 " +
                  (i ? "col-start-3 row-start-1" : "col-start-1 row-start-1")}>
                <span className="text-xs font-medium uppercase tracking-widest text-slate-400">{i ? "To" : "From"}</span>
                <NetworkMark network={network} />
                <div className="text-center">
                  <div className="font-semibold text-white">{chains[network].name}</div>
                  <div className="mt-1 text-xs text-slate-400">{chains[network].id}</div>
                </div>
              </div>)}
              <button type="button" aria-label="Reverse direction" onClick={() => { reset(); setSource(destination); }}
                className="col-start-2 row-start-1 rounded-full border border-cyan-300/25 bg-cyan-300/10 p-2.5 text-cyan-300 hover:bg-cyan-300/20">
                <RiArrowLeftRightLine className="size-5" />
              </button>
            </div>
            <label className="block">
              <span className="text-sm text-slate-300">Amount</span>
              <span className="mt-2 flex items-center gap-4 rounded-2xl border border-white/10 bg-black/20 px-4 py-3 focus-within:border-cyan-300">
                <span className="min-w-0 grow text-3xl font-semibold text-white">
                  <input aria-label="Amount in TAT" inputMode="decimal" autoComplete="off" placeholder="0.00" maxLength={31}
                    className="w-full bg-transparent outline-none placeholder:text-slate-500" value={amount}
                    onChange={e => { setError(""); setAmount(e.target.value.replace(",", ".")); }} />
                </span>
                <span className="font-semibold text-cyan-200">TAT</span>
              </span>
            </label>
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-300">
                <label htmlFor="ibc-receiver">{to.name} recipient</label>
                <button type="button" onClick={() => { setCustom(!custom); setRecipient(""); setError(""); }} className="text-cyan-300">
                  {custom ? "Use my address" : "Change address"}
                </button>
              </div>
              <textarea id="ibc-receiver" rows={2} className="mt-2 block w-full resize-none break-all rounded-xl border border-white/10 bg-black/20 px-3 py-2 font-mono! text-sm! leading-5! text-white focus:border-cyan-300 focus:outline-none"
                readOnly={!custom} autoComplete="off" spellCheck={false} value={custom ? recipient : receiver}
                placeholder={destination + "1…"} onChange={e => { setError(""); setRecipient(e.target.value); }} />
            </div>
            <p className={muted}>{custom ? "Use a personal wallet that supports this IBC route. This transfer has no memo." :
              "This address belongs to your current wallet. Your Keplr address may be different."}</p>
          </fieldset>
          <div className="space-y-2 border-t border-white/10 pt-4">
            <div className="flex justify-between gap-3 text-sm"><span className="text-slate-400">Network fee</span>
              <span>Paid in {from.feeSymbol}</span></div>
            <div className="flex flex-wrap justify-between gap-2 text-sm"><span className="text-slate-400">IBC route</span>
              <span>{from.channel} → {to.channel}</span></div>
          </div>
          {signer ? <button disabled={!amount || !receiver || busy} type="submit" className={button}>
            {busy ? "Checking route and fee…" : "Review transfer"}
          </button> : <Link to="/wallet" className="block"><span className={button + " flex items-center justify-center gap-2"}>
            <RiLockLine /> Unlock wallet to send
          </span></Link>}
        </form>}
      {error && <p role="alert" className="mt-4 break-words text-sm text-amber-200">{error}</p>}
    </div>
    <aside className="min-w-0 rounded-3xl border border-white/10 bg-white/[0.03] p-5 sm:p-6">
      <h2 className="text-lg font-semibold text-white">Your spendable balances</h2>
      <div className="divide-y divide-white/10">
        <Account network="tat" address={addresses.tat} />
        <Account network="osmo" address={addresses.osmo} />
      </div>
      <div className="flex gap-3 rounded-xl bg-cyan-300/[0.055] p-4 text-sm leading-6 text-slate-300">
        <RiShieldCheckLine className="mt-1 size-5 shrink-0 text-cyan-300" />
        Only TAT on the channel-111108 route is shown on Osmosis. Sending it back requires native OSMO.
      </div>
    </aside>
  </div>;
}

function ReviewPanel({ review, busy, back, confirm }: { review: Review; busy: boolean; back: () => void; confirm: () => void }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const { sender, receiver, source, amount } = review.input;
  const from = chains[source], to = chains[other(source)];
  const fee = review.fee.amount[0].amount;
  const seconds = Math.max(0, Math.ceil((review.validUntil - now) / 1000));
  return <section className="space-y-5">
    <h2 className="text-xl font-semibold text-white">Review transfer</h2>
    <RouteLine source={source} />
    <div className="break-words text-3xl font-semibold text-white">{amountText(amount)} TAT</div>
    <dl className="space-y-4 rounded-2xl border border-white/10 bg-black/15 p-4">
      <Row label="Network" value={from.id + " → " + to.id} />
      <Row label="Route" value={from.channel + " → " + to.channel} />
      <Row label="Sender" value={sender} />
      <Row label="Recipient" value={receiver} />
      <Row label="Source denom" value={from.denom} />
      <Row label="Network fee" value={amountText(fee) + " " + from.feeSymbol} />
      <Row label="Total debit" value={source === "tat" ? amountText(BigInt(amount) + BigInt(fee)) + " TAT" :
        amountText(amount) + " TAT + " + amountText(fee) + " OSMO"} />
      <Row label="IBC timeout" value={new Date(review.timeoutMs).toLocaleString()} />
    </dl>
    <p className={muted}>Check both addresses. No memo will be sent. You cannot cancel a signed and submitted transfer.</p>
    <p className="text-sm text-cyan-200">{seconds ? "Review expires in " + seconds + "s" : "Review expired. Go back to refresh the quote."}</p>
    <div className="flex gap-3">
      <button disabled={busy} onClick={back} className="rounded-2xl border border-white/15 px-5 py-3">Back</button>
      <button disabled={busy || !seconds} onClick={confirm} className={button}>{busy ? "Checking and signing…" : "Confirm and send"}</button>
    </div>
  </section>;
}
