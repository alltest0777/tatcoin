import { sha256 } from "@cosmjs/crypto";
import { toHex } from "@cosmjs/encoding";
import type { OfflineDirectSigner } from "@cosmjs/proto-signing";
import { BroadcastTxError, SigningStargateClient, calculateFee } from "@cosmjs/stargate";
import { Comet38Client, HttpClient } from "@cosmjs/tendermint-rpc";
import { TxRaw } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { z } from "zod";
import {
  chains, checkFunds, networkSigner, other, parseTat, transferMessage,
  validAddress, walletAddresses, type Funds, type Network, type Transfer,
} from "./route";

export function rpcFor(network: Network) {
  return Comet38Client.create(new HttpClient(new URL(chains[network].rpc, window.location.origin).href, 15_000));
}

async function rest(network: Network, path: string) {
  const response = await fetch(chains[network].rest + path, {
    signal: AbortSignal.timeout(15_000), cache: "no-store", redirect: "error",
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error(chains[network].name + " API unavailable (HTTP " + response.status + ").");
  return response.json() as Promise<unknown>;
}

async function spendable(network: Network, address: string, denom: string) {
  const path = "/cosmos/bank/v1beta1/spendable_balances/" + address + "/by_denom?denom=";
  const data = await rest(network, path + encodeURIComponent(denom));
  const schema = z.object({
    balance: z.object({ denom: z.literal(denom), amount: z.string().regex(/^\d+$/) }).nullable(),
  });
  const result = schema.safeParse(data);
  if (!result.success) throw new Error("Invalid balance returned by " + chains[network].name + ".");
  return BigInt(result.data.balance?.amount ?? 0);
}

export async function fundsFor(network: Network, address: string): Promise<Funds> {
  if (!validAddress(network, address)) throw new Error("Invalid address.");
  const [tat, osmo] = await Promise.all([
    spendable(network, address, chains[network].denom),
    network === "osmo" ? spendable(network, address, "uosmo") : undefined,
  ]);
  return { tat, gas: osmo ?? tat };
}

async function verifyEndpoint(network: Network, rpc: Comet38Client) {
  const chain = chains[network];
  const [status, channel, client] = await Promise.all([
    rpc.status(),
    rest(network, "/ibc/core/channel/v1/channels/" + chain.channel + "/ports/transfer"),
    rest(network, "/ibc/core/client/v1/client_status/" + chain.client),
  ]);
  const { syncInfo, nodeInfo } = status;
  const time = syncInfo.latestBlockTime.getTime();
  if (nodeInfo.network !== chain.id || syncInfo.catchingUp || syncInfo.latestBlockHeight < 1 ||
      !Number.isFinite(time) || Math.abs(Date.now() - time) > 120_000) {
    throw new Error("Check your clock and the " + chain.name + " RPC. Network or latest block is invalid.");
  }
  const expected = z.object({
    channel: z.object({
      state: z.literal("STATE_OPEN"), ordering: z.literal("ORDER_UNORDERED"), version: z.literal("ics20-1"),
      connection_hops: z.tuple([z.literal(chain.connection)]),
      counterparty: z.object({ port_id: z.literal("transfer"), channel_id: z.literal(chains[other(network)].channel) }),
    }),
  });
  if (!expected.safeParse(channel).success || !z.object({ status: z.literal("Active") }).safeParse(client).success) {
    throw new Error("The expected IBC route is unavailable on " + chain.name + ".");
  }
  return { time, height: syncInfo.latestBlockHeight };
}

async function withRoute<T>(
  signer: OfflineDirectSigner, tat: string, input: Transfer,
  run: (client: SigningStargateClient, funds: Funds, destinationTime: number, height: number) => Promise<T>,
) {
  const { source, sender } = input;
  if (walletAddresses(tat)[source] !== sender) throw new Error("Wallet changed.");
  const from = rpcFor(source);
  const to = rpcFor(other(source));
  const client = SigningStargateClient.createWithSigner(from, networkSigner(signer, tat, source));
  try {
    const [origin, destination, funds] = await Promise.all([
      verifyEndpoint(source, from), verifyEndpoint(other(source), to), fundsFor(source, sender),
    ]);
    return await run(client, funds, destination.time, origin.height);
  } finally {
    client.disconnect();
    to.disconnect();
  }
}

export async function prepareTransfer(
  signer: OfflineDirectSigner, tat: string, source: Network, receiver: string, text: string,
) {
  const amount = parseTat(text);
  const input = { source, sender: walletAddresses(tat)[source], receiver, amount: amount.toString() };
  if (!validAddress(other(source), receiver)) throw new Error("Check the destination address.");
  return withRoute(signer, tat, input, async (client, funds, destinationTime, height) => {
    checkFunds(source, funds, amount, 1n);
    const timeoutMs = destinationTime + 10 * 60_000;
    const message = transferMessage(input, timeoutMs);
    const gas = await client.simulate(input.sender, [message], "");
    if (!Number.isSafeInteger(gas) || gas <= 0 || gas > 1_000_000) {
      throw new Error("Unexpected gas estimate. Review the route before trying again.");
    }
    const fee = calculateFee(Math.ceil(gas * 1.4), chains[source].gasPrice);
    checkFunds(source, funds, amount, BigInt(fee.amount[0].amount));
    const sequence = await client.getSequence(input.sender);
    const validUntil = Date.now() + 90_000;
    const txLimit = height + (source === "tat" ? 48 : 300);
    return { input, fee, timeoutMs, validUntil, sequence, txLimit };
  });
}

export type Review = Awaited<ReturnType<typeof prepareTransfer>>;
export type Submission = Transfer & { hash: string; timeoutMs: number };

export async function confirmTransfer(
  signer: OfflineDirectSigner, tat: string, review: Review,
  stillActive: () => boolean, remember: (submission: Submission) => void,
) {
  const { input, fee, sequence, timeoutMs, validUntil, txLimit } = review;
  function assertReady() {
    if (!stillActive() || Date.now() >= validUntil) throw new Error("Review expired. Prepare the transfer again.");
  }
  assertReady();
  return withRoute(signer, tat, input, async (client, funds, destinationTime, height) => {
    checkFunds(input.source, funds, BigInt(input.amount), BigInt(fee.amount[0].amount));
    const current = await client.getSequence(input.sender);
    if (current.sequence !== sequence.sequence || current.accountNumber !== sequence.accountNumber ||
        destinationTime >= timeoutMs - 60_000 || height >= txLimit) {
      throw new Error("Account or network changed. Prepare a new review.");
    }
    assertReady();
    const raw = await client.sign(input.sender, [transferMessage(input, timeoutMs)], fee, "",
      { ...sequence, chainId: chains[input.source].id }, BigInt(txLimit));
    assertReady();
    const bytes = TxRaw.encode(raw).finish();
    const hash = toHex(sha256(bytes)).toUpperCase();
    // Persist the public hash first. A transport failure can occur after acceptance.
    remember({ ...input, hash, timeoutMs });
    try {
      const returned = await client.broadcastTxSync(bytes);
      return returned === hash ? "submitted" : "unknown";
    } catch (error) {
      return error instanceof BroadcastTxError ? "rejected" : "unknown";
    }
  });
}
