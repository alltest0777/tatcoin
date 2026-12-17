import { fromBech32, toBech32, toHex, toUtf8 } from "@cosmjs/encoding";
import { sha256 } from "@cosmjs/crypto";
import type { OfflineDirectSigner } from "@cosmjs/proto-signing";
import { MsgTransfer } from "cosmjs-types/ibc/applications/transfer/v1/tx";
import { formatTatBalance } from "../bank";

export const amountText = (micro: bigint | string) => formatTatBalance(String(micro)).replace(/\.?0+$/, "");

// The voucher on Osmosis is defined by the receiving channel, not the ticker.
export const tatTrace = "transfer/channel-111108/utat";
export const tatVoucher = "ibc/" + toHex(sha256(toUtf8(tatTrace))).toUpperCase();
export const chains = {
  tat: {
    name: "TatCoin", id: "tat-1", channel: "channel-1", connection: "connection-1",
    client: "07-tendermint-1", denom: "utat", gasPrice: "0.04utat", feeSymbol: "TAT",
    rpc: "/rpc/", rest: "", explorer: "https://tat-coin.duckdns.org/explorer?tx=",
  },
  osmo: {
    name: "Osmosis", id: "osmosis-1", channel: "channel-111108", connection: "connection-11107",
    client: "07-tendermint-3775", denom: tatVoucher, gasPrice: "0.05uosmo", feeSymbol: "OSMO",
    rpc: "https://rpc.osmosis.zone/", rest: "https://lcd.osmosis.zone",
    explorer: "https://www.mintscan.io/osmosis/tx/",
  },
} as const;
export type Network = keyof typeof chains;
export const other = (network: Network) => network === "tat" ? "osmo" : "tat";

export function validAddress(network: Network, address: string) {
  try {
    // Pass an explicit Bech32 limit. The pinned decoder rejects Infinity.
    const { prefix, data } = fromBech32(address, 90);
    return prefix === network && data.length === 20 && toBech32(prefix, data) === address;
  } catch {
    return false;
  }
}

export function walletAddresses(tat: string) {
  if (!validAddress("tat", tat)) throw new Error("Invalid TatCoin wallet address.");
  return { tat, osmo: toBech32("osmo", fromBech32(tat, 90).data) };
}

// Both networks use the wallet's existing Cosmos key. Keep lock/revocation checks
// inside the session signer. Only the address used for key lookup changes.
export function networkSigner(signer: OfflineDirectSigner, tat: string, source: Network): OfflineDirectSigner {
  const address = walletAddresses(tat)[source];
  return {
    async getAccounts() {
      const accounts = await signer.getAccounts();
      const account = accounts.find(a => a.address === tat && a.algo === "secp256k1");
      if (!account) throw new Error("The unlocked account does not match this wallet.");
      return [{ ...account, address }];
    },
    async signDirect(requested, doc) {
      if (requested !== address || doc.chainId !== chains[source].id) {
        throw new Error("Unexpected signing account or network.");
      }
      return signer.signDirect(tat, doc);
    },
  };
}

export function parseTat(text: string) {
  if (!/^(0|[1-9]\d{0,23})(\.\d{1,6})?$/.test(text)) {
    throw new Error("Enter a TAT amount with up to 6 decimal places.");
  }
  const [whole, fraction = ""] = text.split(".");
  const amount = BigInt(whole + fraction.padEnd(6, "0"));
  if (amount === 0n) throw new Error("Enter an amount greater than zero.");
  return amount;
}

export interface Transfer {
  source: Network;
  sender: string;
  receiver: string;
  amount: string; // micro TAT
}

export function transferMessage(transfer: Transfer, timeoutMs: number) {
  const { source, sender, receiver, amount } = transfer;
  if (!validAddress(source, sender) || !validAddress(other(source), receiver) ||
      !/^[1-9]\d{0,29}$/.test(amount) || !Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw new Error("Invalid IBC transfer.");
  }
  return {
    typeUrl: "/ibc.applications.transfer.v1.MsgTransfer",
    value: MsgTransfer.fromPartial({
      sourcePort: "transfer", sourceChannel: chains[source].channel,
      sender, receiver, token: { denom: chains[source].denom, amount },
      timeoutTimestamp: BigInt(timeoutMs) * 1_000_000n,
    }),
  };
}

export interface Funds { tat: bigint; gas: bigint }

export function checkFunds(source: Network, funds: Funds, amount: bigint, fee: bigint) {
  if (amount <= 0n || fee <= 0n) throw new Error("Invalid amount or fee.");
  if (funds.tat < amount) throw new Error("Insufficient spendable TAT on " + chains[source].name + ".");
  if (source === "tat" && funds.tat < amount + fee) {
    throw new Error("Leave enough TAT for the network fee.");
  }
  if (source === "osmo" && funds.gas < fee) {
    throw new Error("You need native OSMO on Osmosis for the network fee.");
  }
}
