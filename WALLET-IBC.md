# Cross-chain send

Open **Cross-chain send** from the dashboard, or visit `/transfer`. This page moves TAT over ICS-20. It does not exchange tokens. A locked wallet can show public addresses, spendable balances and the current tab's pending transfer. Unlocking is required for fee simulation and signing.

| Origin | Destination | TAT on origin | Fee asset | Gas price used for review |
| --- | --- | --- | --- | --- |
| tat-1 · transfer/channel-1 | osmosis-1 · transfer/channel-111108 | utat | TAT | 0.04 utat |
| osmosis-1 · transfer/channel-111108 | tat-1 · transfer/channel-1 | ibc/0E1F0FFD55805843C7467B50EC390822F815484E0F3F06D6D92750DDF6DF5074 | OSMO | 0.05 uosmo |

The default receiver uses the same 20 account bytes as the local TatCoin Cosmos account, encoded with the destination prefix. Another wallet may use a different key. Changing the recipient transfers funds to the entered address, without changing the accounts controlled by this wallet. No exchange memo, forwarding, channel selection or third-party signing is supported. The balance on Osmosis excludes the old channel. Native OSMO is needed on Osmosis for the return trip.

## Network setup

- Serve the app over HTTPS with SPA fallback for `/transfer`. Forward `/cosmos/` and `/ibc/` to TatCoin REST, and `/rpc/` to CometBFT, stripping the RPC prefix. RPC must accept JSON-RPC POST. The local Vite development proxy assumes REST on 1317 and RPC on 26657.
- The browser contacts `https://lcd.osmosis.zone` and `https://rpc.osmosis.zone`. These providers can see public addresses, requests and the browser IP. If a Content Security Policy is used it must allow those endpoints. Both RPCs must index transactions for tracking. Results rely on public RPC/REST data, without a local light client.
- Before review and signing the wallet checks network IDs, block age, synchronization, channel pair, connection IDs, IBC client status and spendable funds. The gas limit uses 1.4 times simulated gas. Prices are wallet defaults, not dynamic quotes. Broadcast can fail if a network's minimum price changes. A review expires in 90 seconds. The packet uses a timestamp ten minutes after the destination block. The transaction also has a source height limit.
- The user must explicitly confirm. Only the public transfer parameters and hash are saved in session storage before broadcast. Save the hash before closing the tab. The wallet does not retry a broadcast. An ambiguous result must be checked on chain before starting another transfer.
- Tracking distinguishes initial submission, source execution failure, a sent packet, a successful or error acknowledgement and a confirmed timeout. The tracker uses the channel, port, sequence and packet contents. It reads the matching acknowledgement message even when the relayer batches messages. A passed deadline or a missing index entry cannot prove a refund. Fees may still be charged. If the tracker is unavailable, check the source hash, packet events, and both balances before resending.

## Local verification

Use an isolated checkout based on `2fd312aada23ee1872b8313259186cf35f1b9f46` with Node 24. From the repository root, validate the patch with `git apply --check /path/to/tatcoin-wallet-ibc.patch` before applying it. For an unapplied change, no rollback is needed. To reverse the exact patch in an otherwise unchanged test checkout, verify with `git apply --reverse --check /path/to/tatcoin-wallet-ibc.patch` first, then use `git apply --reverse` on that file.

```sh
npm ci --ignore-scripts --no-audit --no-fund
node --import tsx --test scripts/test-ibc-transfer.ts scripts/test-wallet-session.ts scripts/test-wallet-vault.ts
npm run lint
npm run build
```

The tests use disposable signing keys and mocked responses. For a separate read-only smoke test, check balances and both review screens with a dedicated test account and stop before **Confirm and send**. No deployment, live broadcast or relayer change is part of this patch.
