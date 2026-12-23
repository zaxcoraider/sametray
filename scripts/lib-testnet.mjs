// Shared helpers for the BNB TESTNET scripts. Never prints keys.
import { readFileSync } from 'node:fs';
import { createPublicClient, createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet, sepolia } from 'viem/chains';
import { createFhevmClient, setFhevmRuntimeConfig } from '@fhevm/sdk/viem';
import { bscTestnet as fheBscTestnet, sepolia as fheSepolia } from '@fhevm/sdk/chains';
const RPC = process.env.BSC_TESTNET_RPC ?? 'https://bsc-testnet-dataseed.bnbchain.org';
export const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
export const { abi } = read('../results/v1-artifact.json');
// Some servers fill in a fee of zero and the network then ignores the transaction, so always set it.
const FEE = 200_000_000n; // 0.2 gwei
const fees = { maxFeePerGas: FEE, maxPriorityFeePerGas: FEE };
const withFees = (c) => ({
  ...c,
  sendTransaction: (a) => c.sendTransaction({ ...fees, ...a }),
  writeContract: (a) => c.writeContract({ ...fees, ...a }),
  deployContract: (a) => c.deployContract({ ...fees, ...a }),
});
export const pub = createPublicClient({
  chain: bscTestnet,
  transport: http(RPC, { batch: true }),
  pollingInterval: 400,
});
if ((await pub.getChainId()) !== 97) throw new Error('Not BNB testnet, stopping');
export const w = Object.fromEntries(
  // Online, the test keys come from the host's secret settings instead of a file.
  Object.entries(
    process.env.TEST_WALLETS ? JSON.parse(process.env.TEST_WALLETS) : read('../.secrets/wallets.json'),
  ).map(([r, k]) => [
    r,
    withFees(createWalletClient({ account: privateKeyToAccount(k.key), chain: bscTestnet, transport: http(RPC) })),
  ]),
);
setFhevmRuntimeConfig({});
export const fhe = createFhevmClient({
  publicClient: pub,
  chain: fheBscTestnet,
  options: {
    keyVerification: {
      chain: fheSepolia,
      client: createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia-rpc.publicnode.com') }),
    },
  },
});
/** Signs a read permit with the wallet itself, then decrypts one value. */
export async function decryptAs(who, handle, contractAddress) {
  const kp = await fhe.generateTransportKeyPair();
  const signedPermit = await fhe.signDecryptionPermit({
    contractAddresses: [contractAddress],
    startTimestamp: Math.floor(Date.now() / 1000) - 60,
    durationSeconds: 86400,
    signerAddress: w[who].account.address,
    signer: w[who].account,
    transportKeyPair: kp,
  });
  return (await fhe.decryptValue({ encryptedValue: handle, contractAddress, transportKeyPair: kp, signedPermit }))
    .value;
}
