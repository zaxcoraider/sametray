// Hides amounts in a separate low-priority program, because this keeps a small server's processor
// busy for many seconds and would freeze the web pages. It never receives the test keys.
import { setPriority } from 'node:os';
import { createPublicClient, http } from 'viem';
import { bscTestnet, sepolia } from 'viem/chains';
import { createFhevmClient, setFhevmRuntimeConfig } from '@fhevm/sdk/viem';
import { bscTestnet as fheBscTestnet, sepolia as fheSepolia } from '@fhevm/sdk/chains';

setPriority(15);
setFhevmRuntimeConfig({});
const client = (chain, url) => createPublicClient({ chain, transport: http(url) });
const fhe = createFhevmClient({
  publicClient: client(bscTestnet, process.env.BSC_TESTNET_RPC ?? 'https://bsc-testnet-dataseed.bnbchain.org'),
  chain: fheBscTestnet,
  options: {
    keyVerification: { chain: fheSepolia, client: client(sepolia, 'https://ethereum-sepolia-rpc.publicnode.com') },
  },
});
process.on('disconnect', () => process.exit(0));
process.on('message', async ({ id, values, contractAddress, userAddress }) => {
  try {
    await fhe.ready;
    const r = await fhe.encryptValues({
      values: values.map((v) => ({ type: 'uint64', value: BigInt(v) })),
      contractAddress,
      userAddress,
    });
    process.send({ id, encryptedValues: r.encryptedValues, inputProof: r.inputProof });
  } catch (e) {
    process.send({ id, error: String(e.shortMessage ?? e.message).slice(0, 300) });
  }
});
