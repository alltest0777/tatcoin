import { sha256 } from "@cosmjs/crypto";
import { fromHex, fromUtf8, toHex } from "@cosmjs/encoding";
import type { comet38 } from "@cosmjs/tendermint-rpc";
import { TxBody, TxRaw } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { MsgAcknowledgement } from "cosmjs-types/ibc/core/channel/v1/tx";
import { rpcFor, type Submission } from "./client";
import { chains, other, tatTrace, validAddress, walletAddresses } from "./route";

function attributes(event: comet38.Event) {
  const fields = new Map<string, string>();
  for (const { key, value } of event.attributes) {
    if (fields.has(key)) throw new Error("Ambiguous IBC event.");
    fields.set(key, value);
  }
  return fields;
}

function packetEvents(tx: comet38.TxResponse, type: string, transfer: Submission) {
  return tx.result.events.filter(e => e.type === type).map(attributes).filter(a =>
    a.get("packet_src_channel") === chains[transfer.source].channel &&
    a.get("packet_dst_channel") === chains[other(transfer.source)].channel &&
    a.get("packet_src_port") === "transfer" && a.get("packet_dst_port") === "transfer");
}

function matchesData(bytes: Uint8Array, transfer: Submission) {
  const data = JSON.parse(fromUtf8(bytes));
  return data.sender === transfer.sender && data.receiver === transfer.receiver &&
    data.amount === transfer.amount && data.denom === (transfer.source === "tat" ? "utat" : tatTrace);
}

export function sentSequence(tx: comet38.TxResponse, transfer: Submission) {
  const events = packetEvents(tx, "send_packet", transfer);
  const seq = events[0]?.get("packet_sequence");
  const data = events[0]?.get("packet_data_hex");
  if (events.length !== 1 || !seq || !/^[1-9]\d*$/.test(seq) || !data || !matchesData(fromHex(data), transfer)) {
    throw new Error("Cannot match the IBC packet to this transfer.");
  }
  return seq;
}

// The ACK event identifies the packet but may omit its result. Read the exact
// MsgAcknowledgement, including in batches that acknowledge several transfers.
export function acknowledgement(tx: comet38.TxResponse, transfer: Submission, sequence: string) {
  const body = TxBody.decode(TxRaw.decode(tx.tx).bodyBytes);
  const matches = body.messages.filter(m => m.typeUrl === MsgAcknowledgement.typeUrl)
    .map(m => MsgAcknowledgement.decode(m.value))
    .filter(({ packet: p }) => p.sequence.toString() === sequence &&
      p.sourcePort === "transfer" && p.destinationPort === "transfer" &&
      p.sourceChannel === chains[transfer.source].channel &&
      p.destinationChannel === chains[other(transfer.source)].channel && matchesData(p.data, transfer));
  if (matches.length === 1) {
    const ack = JSON.parse(fromUtf8(matches[0].acknowledgement));
    if (ack.result === "AQ==" && !("error" in ack)) return "delivered";
    if (typeof ack.error === "string" && ack.error && !("result" in ack)) return "refunded";
  }
  throw new Error("Unable to verify acknowledgement.");
}

export type Progress = {
  stage: "submitted" | "relaying" | "delivered" | "refunded" | "timeout" | "failed";
  sequence?: string;
  proofHash?: string;
};

export async function trackTransfer(transfer: Submission): Promise<Progress> {
  if (!/^[A-F0-9]{64}$/.test(transfer.hash)) throw new Error("Invalid transaction hash.");
  const rpc = rpcFor(transfer.source);
  try {
    const sent = await rpc.txSearch({ query: `tx.hash='${transfer.hash}'`, per_page: 1 });
    if (!sent.totalCount) return { stage: "submitted" };
    const tx = sent.txs[0];
    if (toHex(sha256(tx.tx)).toUpperCase() !== transfer.hash) throw new Error("Transaction hash mismatch.");
    if (tx.result.code !== 0) return { stage: "failed" };
    const sequence = sentSequence(tx, transfer);
    for (const type of ["acknowledge_packet", "timeout_packet"]) {
      const channel = chains[transfer.source].channel;
      const query = `${type}.packet_src_channel='${channel}' AND ${type}.packet_sequence='${sequence}'`;
      const result = await rpc.txSearch({ query, order_by: "desc", per_page: 25 });
      for (const candidate of result.txs) {
        if (candidate.result.code !== 0 || candidate.height < tx.height) continue;
        if (!packetEvents(candidate, type, transfer).some(e => e.get("packet_sequence") === sequence)) continue;
        const stage = type === "timeout_packet" ? "timeout" : acknowledgement(candidate, transfer, sequence);
        return { stage, sequence, proofHash: toHex(candidate.hash).toUpperCase() };
      }
    }
    return { stage: "relaying", sequence };
  } finally {
    rpc.disconnect();
  }
}

// Public data only. Never restore a signable review, a signature or signed bytes.
export function loadSubmission(tat: string): Submission | null {
  try {
    const raw = sessionStorage.getItem("tatcoin.ibc." + tat);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    if ((saved.source === "tat" || saved.source === "osmo") &&
        saved.sender === walletAddresses(tat)[saved.source as "tat" | "osmo"] &&
        validAddress(other(saved.source), saved.receiver) && typeof saved.amount === "string" &&
        /^[1-9]\d{0,29}$/.test(saved.amount) && /^[A-F0-9]{64}$/.test(saved.hash) &&
        Number.isSafeInteger(saved.timeoutMs)) return saved;
  } catch { /* Missing session storage does not grant signing privileges. */ }
  return null;
}
