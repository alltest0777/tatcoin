<p align="center">
  <a href="https://tatcoin.org/"><img src="https://tatcoin.org/assets/tatcoin.png" width="88" height="88" alt="TatCoin"></a>
</p>

<h1 align="center">TatCoin Network</h1>

<p align="center">
  <a href="https://tatcoin.org/">Website</a> ·
  <a href="https://tatcoin.org/docs.html">Documentation</a> ·
  <a href="https://tat-coin.duckdns.org/wallet">Wallet</a> ·
  <a href="https://tat-coin.duckdns.org/explorer">Block explorer</a>
</p>

TatCoin is a public proof-of-stake blockchain built with the **Cosmos SDK** and **CometBFT**. You can send **TAT**, delegate it to validators and transfer it between TatCoin and Osmosis over IBC.

The [`master` branch](https://github.com/alltest0777/tatcoin/tree/master) contains the blockchain node and mainnet files. The [`main` branch](https://github.com/alltest0777/tatcoin/tree/main) contains the React and TypeScript web wallet.

## Use TatCoin

- [Send or receive TAT](https://tat-coin.duckdns.org/wallet) with a TatCoin address beginning with `tat1`. Keep some TAT available for transaction fees.
- [Manage delegations](https://tat-coin.duckdns.org/staking) after unlocking your wallet. Review the validator's commission and the [staking terms](https://tatcoin.org/docs.html#staking) before delegating.
- [Check a transaction](https://tat-coin.duckdns.org/explorer) by pasting its hash into the explorer. You can look up public transactions without unlocking a wallet.

## Transfer TAT between TatCoin and Osmosis

Open [Cross-chain send](https://tat-coin.duckdns.org/transfer) and choose the network that holds your TAT. The wallet uses the following ICS-20 channels. You pay the fee on the sending network.

| From | Source channel | Destination address | Fee token |
| --- | --- | --- | --- |
| TatCoin (`tat-1`) | `channel-1` | Osmosis (`osmo1…`) | TAT |
| Osmosis (`osmosis-1`) | `channel-111108` | TatCoin (`tat1…`) | OSMO |

On Osmosis, you receive an IBC voucher representing TAT. The wallet counts only vouchers received through this channel pair. Keep some native OSMO for the return fee.

**Before signing**, verify the full destination address. The transfer form has no memo field, so use a recipient that accepts transfers without a memo.

**After sending**, save the source transaction hash. A successful source transaction confirms that the packet was sent. A successful IBC acknowledgement confirms delivery. If the status is unclear, check the packet and both balances before sending again. If the deadline passes, verify the timeout on the source chain before assuming a refund.

[Transfer guide](https://tatcoin.org/docs.html#osmosis) · [Wallet implementation notes](https://github.com/alltest0777/tatcoin/blob/main/WALLET-IBC.md) · [IBC channel registry](https://github.com/cosmos/chain-registry/blob/master/_IBC/osmosis-tatcoin.json)

## Network

**`tat-1` is the permanent public mainnet.** No chain reset or genesis replacement is planned.

| Parameter | Mainnet value |
| --- | --- |
| Chain ID | `tat-1` |
| Bech32 address prefix | `tat` |
| Native token | TAT · 6 decimals · 1 TAT = 1,000,000 `utat` |
| Node binary | `tatcoind` |
| Default node home | `~/.tatcoin` |
| Application and consensus | Cosmos SDK v0.53 (TatCoin fork) · CometBFT |
| CometBFT RPC | `https://tat-coin.duckdns.org/rpc/` · [Node status](https://tat-coin.duckdns.org/rpc/status) |
| Cosmos REST | `https://tat-coin.duckdns.org` · [Staking parameters](https://tat-coin.duckdns.org/cosmos/staking/v1beta1/params) |

[Network settings and TAT denomination on Osmosis](https://tatcoin.org/docs.html#settings) · [Mainnet files](networks/tat-1/) · [Cosmos Chain Registry](https://github.com/cosmos/chain-registry/tree/master/tatcoin)

## Architecture

The wallet reads balances through REST and submits signed transactions through RPC. The `tatcoind` application processes transactions, and validators use CometBFT to agree on blocks. For an IBC transfer, a relayer carries the packet and proofs between networks.

The following example shows a successful transfer from TatCoin to Osmosis.

```mermaid
sequenceDiagram
    participant W as TatCoin Wallet
    participant T as TatCoin
    participant R as IBC relayer
    participant O as Osmosis
    W->>T: Broadcast signed transfer
    T-->>W: Source transaction included
    R->>T: Read packet and proof
    R->>O: Submit packet and proof
    O-->>R: Acknowledgement available
    R->>T: Submit acknowledgement and proof
    W->>T: Check packet status
    T-->>W: Successful acknowledgement
```

## Run a new full node

**Use a fresh Linux environment.** These steps create a new node identity. On an existing node or validator, preserve the node home, keys and signing state and follow the upgrade instructions for your release.

### Build from source

Install Git, GNU Make and Go 1.26.12 or later. Check [go.mod](go.mod) for the minimum Go version on your branch. The module's `replace` directive selects the TatCoin fork of the Cosmos SDK (`github.com/alltest0777/tatcoin-cosmos-sdk`). Go applies that replacement automatically.

Check the [release notes](https://github.com/alltest0777/tatcoin/releases) for mainnet compatibility. To build the `master` branch for your Linux host, run these commands from a directory where you can create a new checkout.

```bash
git clone --branch master https://github.com/alltest0777/tatcoin.git &&
cd tatcoin &&
mkdir -p build &&
GOBIN="$PWD/build" CGO_ENABLED=0 make install &&
./build/tatcoind version
```

The [Makefile](Makefile) runs `go mod verify` and passes the version and Git commit to the linker. Setting `GOBIN` for this command keeps `tatcoind` in the checkout's `build/` directory. Run the remaining commands from the repository root. Stop if any step fails.

### Verify the genesis and initialize the node

Review the [mainnet guide](networks/tat-1/README.md) first. The commands below verify the [genesis file](networks/tat-1/genesis.json) against the [SHA-256 checksum](networks/tat-1/genesis.sha256). If `~/.tatcoin` already exists, `mkdir` fails and the commands stop before initialization.

```bash
(
  set -eu
  umask 077
  genesis=networks/tat-1/genesis.json
  expected=$(awk 'NR == 1 { print $1 }' networks/tat-1/genesis.sha256)
  printf '%s  %s\n' "$expected" "$genesis" | sha256sum --check -
  mkdir "$HOME/.tatcoin"
  ./build/tatcoind init mynode --chain-id tat-1 --home "$HOME/.tatcoin"
  cp "$genesis" "$HOME/.tatcoin/config/genesis.json"
  cmp "$genesis" "$HOME/.tatcoin/config/genesis.json"
)
```

### Configure peers and choose a sync method

Use the [peer list](networks/tat-1/peers.txt) and the mainnet guide to configure `persistent_peers` in the `[p2p]` section of `~/.tatcoin/config/config.toml`.

- **Block sync** downloads and verifies blocks from peers. Check the release history for upgrades you may need to replay.
- **State sync** starts from a recent snapshot. Follow the [State Sync guide](networks/tat-1/STATE_SYNC.md) before the first start. Verify the trusted height and block hash against independent sources.

### Start and check the node

Once configuration is complete, start the node in the foreground.

```bash
./build/tatcoind start --home "$HOME/.tatcoin"
```

In a second terminal, query the local RPC endpoint if it uses the default port.

```bash
curl -fsS --max-time 10 http://127.0.0.1:26657/status
```

Check that `result.node_info.network` is `tat-1`. Watch `result.sync_info.latest_block_height` advance. Once `result.sync_info.catching_up` is `false`, compare the height and block time with a [public node](https://tat-coin.duckdns.org/rpc/status).

## Development

| Area | Source |
| --- | --- |
| Application and module wiring | [app/](app/) |
| Node command | [cmd/tatcoind/](cmd/tatcoind/) |
| TatCoin module and message definitions | [x/tatcore/](x/tatcore/) · [proto/](proto/) |
| Network configuration | [networks/tat-1/](networks/tat-1/) |
| Web wallet | [Wallet source](https://github.com/alltest0777/tatcoin/tree/main) · [Local password unlock](https://github.com/alltest0777/tatcoin/blob/main/WALLET-LOCAL-UNLOCK.md) |

### Releases

The [release workflow](.github/workflows/release.yml) builds Linux binaries for AMD64 and ARM64 on pushes and pull requests to `master`. Pushing a tag that matches `v*` also publishes the binaries and their SHA-256 checksums to [GitHub Releases](https://github.com/alltest0777/tatcoin/releases).

Download the binary for your architecture and its matching `.sha256` file into the same directory. For example, on Linux ARM64, run `sha256sum --check tatcoind-linux-arm64.sha256` there and look for `tatcoind-linux-arm64: OK` before using the binary.

### Roadmap

Priorities include preserving mainnet continuity during upgrades, expanding the validator set and public infrastructure, reviewing security, and improving the CLI and developer tooling.

## Contributing

Fork the repository and create a focused branch from `master` for blockchain changes or `main` for wallet changes. Open a pull request against the matching branch. Describe the change, how you tested it and any impact on node operators or wallet users.

Use [GitHub Issues](https://github.com/alltest0777/tatcoin/issues) for reproducible bugs, documentation corrections and feature requests.

## Security

Report vulnerabilities privately using the [security policy](SECURITY.md). Keep recovery phrases, private keys, passwords and validator key files out of issues, pull requests and logs.

## License

TatCoin is licensed under the [Apache License 2.0](LICENSE).
