import test from "node:test";
import assert from "node:assert/strict";
import { Secp256k1, Secp256k1Signature, sha256 } from "@cosmjs/crypto";
import { fromBech32, toBech32, toHex, toUtf8 } from "@cosmjs/encoding";
import { DirectSecp256k1HdWallet, makeSignBytes, makeSignDoc } from "@cosmjs/proto-signing";
import { SigningStargateClient, calculateFee } from "@cosmjs/stargate";
import type { comet38 } from "@cosmjs/tendermint-rpc";
import { TxBody, TxRaw, AuthInfo } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { MsgAcknowledgement } from "cosmjs-types/ibc/core/channel/v1/tx";
import { MsgTransfer } from "cosmjs-types/ibc/applications/transfer/v1/tx";
import { confirmTransfer, fundsFor, type Submission } from "../src/services/ibc/client";
import { acknowledgement, sentSequence } from "../src/services/ibc/track";
import {
  amountText, chains, checkFunds, networkSigner, other, parseTat, tatVoucher, transferMessage,
  validAddress, walletAddresses, type Network,
} from "../src/services/ibc/route";

const sample = walletAddresses(toBech32("tat", new Uint8Array(20).fill(3)));
const transfer: Submission = {
  source: "tat", amount: "1000000", sender: sample.tat, receiver: sample.osmo,
  timeoutMs: 1_900_000_000_000, hash: "A".repeat(64),
};

test("6 decimals stay exact even above Number.MAX_SAFE_INTEGER", () => {
  assert.equal(parseTat("0.000001"), 1n);
  assert.equal(parseTat("9007199254.740993"), 9007199254740993n);
  assert.equal(amountText(100000000n), "100");
  assert.equal(amountText(0n), "0");
  for (const input of ["", "0", "0.000000", "01", "-1", "1e2", "1.0000001", " 2", "1."]) {
    assert.throws(() => parseTat(input));
  }
});

test("the address checksum, prefix and wallet account length must match", () => {
  assert.deepEqual(fromBech32(sample.osmo, 90).data, fromBech32(sample.tat, 90).data);
  assert.equal(validAddress("osmo", sample.tat), false);
  assert.equal(validAddress("tat", toBech32("tat", new Uint8Array(32))), false);
  assert.equal(validAddress("tat", sample.tat.slice(0, -1) + "i"), false);
  assert.throws(() => transferMessage({ ...transfer, receiver: sample.tat }, transfer.timeoutMs));
});

test("the exact channel determines the Osmosis voucher", () => {
  assert.equal(tatVoucher, "ibc/0E1F0FFD55805843C7467B50EC390822F815484E0F3F06D6D92750DDF6DF5074");
  assert.equal(chains.tat.channel, "channel-1");
  assert.equal(chains.osmo.channel, "channel-111108");
});

test("an outbound transfer needs TAT for the fee, the reverse needs native OSMO", () => {
  const funds = { tat: 1000000n, gas: 1500n };
  checkFunds("osmo", funds, 1000000n, 1500n);
  assert.throws(() => checkFunds("osmo", funds, 1000000n, 1501n), /native OSMO/);
  assert.throws(() => checkFunds("osmo", funds, 1000001n, 1n), /Insufficient/);
  assert.throws(() => checkFunds("tat", funds, 1000000n, 1n), /fee/);
  checkFunds("tat", funds, 999999n, 1n);
});

test("reject an old-channel voucher, an HTML response and an HTTP error", async t => {
  const mock = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ balance: { amount: "1", denom: "ibc/OTHER" } }));
  await assert.rejects(fundsFor("osmo", sample.osmo), /Invalid balance/);
  assert.ok(String(mock.mock.calls[0].arguments[0]).includes(encodeURIComponent(tatVoucher)));
  mock.mock.mockImplementation(async () => new Response("<html>unavailable</html>"));
  await assert.rejects(fundsFor("tat", sample.tat));
  mock.mock.mockImplementation(async () => new Response(null, { status: 502 }));
  await assert.rejects(fundsFor("tat", sample.tat), /502/);
});

for (const source of ["tat", "osmo"] as Network[]) {
  test("offline signature uses the exact route, network and fee for " + source, async () => {
    const wallet = await DirectSecp256k1HdWallet.generate(12, { prefix: "tat" });
    const [account] = await wallet.getAccounts();
    const pair = walletAddresses(account.address);
    const signer = networkSigner(wallet, account.address, source);
    const client = await SigningStargateClient.offline(signer);
    const sender = pair[source], receiver = pair[other(source)];
    const input = { source, sender, receiver, amount: "1000000" };
    const { id, channel, gasPrice, denom } = chains[source];
    const fee = calculateFee(150000, gasPrice);
    const message = transferMessage(input, transfer.timeoutMs);
    const raw = await client.sign(sender, [message], fee, "", { accountNumber: 37n, sequence: 0, chainId: id }, 12345n);
    const body = TxBody.decode(raw.bodyBytes);
    assert.equal(body.messages.length, 1);
    assert.equal(body.messages[0].typeUrl, MsgTransfer.typeUrl);
    assert.equal(body.timeoutHeight, 12345n);
    const msg = MsgTransfer.decode(body.messages[0].value);
    assert.equal(msg.sender, sender);
    assert.equal(msg.receiver, receiver);
    assert.equal(msg.sourcePort, "transfer");
    assert.equal(msg.sourceChannel, channel);
    assert.equal(msg.timeoutTimestamp, BigInt(transfer.timeoutMs) * 1_000_000n);
    assert.deepEqual(msg.token, { denom, amount: input.amount });
    assert.deepEqual(AuthInfo.decode(raw.authInfoBytes).fee?.amount, fee.amount);
    const doc = makeSignDoc(raw.bodyBytes, raw.authInfoBytes, id, 37n);
    const signature = Secp256k1Signature.fromFixedLength(raw.signatures[0]);
    assert.equal(Secp256k1.verifySignature(signature, sha256(makeSignBytes(doc)), account.pubkey), true);
    await assert.rejects(signer.signDirect(receiver, doc), /Unexpected/);
    await assert.rejects(signer.signDirect(sender, { ...doc, chainId: chains[other(source)].id }), /Unexpected/);
    await assert.rejects(networkSigner(wallet, sample.tat, source).getAccounts(), /account/);
    client.disconnect();
  });
}

test("stale review and revoked wallet cannot sign or begin network work", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected network call"); });
  const wallet = await DirectSecp256k1HdWallet.generate(12, { prefix: "tat" });
  const review = {
    input: transfer, validUntil: 0, txLimit: 5, timeoutMs: transfer.timeoutMs,
    fee: calculateFee(150000, chains.tat.gasPrice), sequence: { accountNumber: 3n, sequence: 0 },
  };
  await assert.rejects(confirmTransfer(wallet, sample.tat, review, () => true, assert.fail), /expired/);
  await assert.rejects(confirmTransfer(wallet, sample.tat, { ...review, validUntil: Date.now() + 5000 },
    () => false, assert.fail), /expired/);
  assert.equal(fetch.mock.callCount(), 0);
});

const data = toUtf8(JSON.stringify({ denom: "utat", amount: transfer.amount, sender: transfer.sender, receiver: transfer.receiver }));
function fakeTx(events: comet38.Event[], tx = new Uint8Array()): comet38.TxResponse {
  return { result: { events, code: 0, gasWanted: 1n, gasUsed: 1n }, hash: sha256(tx), tx, height: 10, index: 0 };
}
test("match a hex-only send event and fail closed on mismatched or ambiguous packets", () => {
  const fields = {
    packet_src_port: "transfer", packet_dst_port: "transfer", packet_src_channel: "channel-1",
    packet_dst_channel: "channel-111108", packet_data_hex: toHex(data), packet_sequence: "5",
  };
  const event = { type: "send_packet", attributes: Object.entries(fields).map(([key, value]) => ({ key, value })) };
  assert.equal(sentSequence(fakeTx([event]), transfer), "5");
  assert.throws(() => sentSequence(fakeTx([event]), { ...transfer, amount: "2" }));
  assert.throws(() => sentSequence(fakeTx([event, event]), transfer));
  assert.throws(() => sentSequence(fakeTx([event]), { ...transfer, source: "osmo" }));
});

test("match the precise acknowledgement in a batch, distinguish errors from success", () => {
  function ack(sequence: bigint, answer: object) {
    const message = MsgAcknowledgement.fromPartial({
      packet: { sequence, sourcePort: "transfer", destinationPort: "transfer",
        sourceChannel: "channel-1", destinationChannel: "channel-111108", data },
      acknowledgement: toUtf8(JSON.stringify(answer)),
    });
    return { typeUrl: MsgAcknowledgement.typeUrl, value: MsgAcknowledgement.encode(message).finish() };
  }
  const messages = [ack(5n, { error: "rejected" }), ack(6n, { result: "AQ==" }), ack(7n, { result: "unknown" })];
  const bodyBytes = TxBody.encode(TxBody.fromPartial({ messages })).finish();
  const tx = fakeTx([], TxRaw.encode(TxRaw.fromPartial({ bodyBytes })).finish());
  assert.equal(acknowledgement(tx, transfer, "6"), "delivered");
  assert.equal(acknowledgement(tx, transfer, "5"), "refunded");
  assert.throws(() => acknowledgement(tx, transfer, "7"));
  assert.throws(() => acknowledgement(tx, transfer, "8"));
});
