// node tools/check-chat-payment.mjs <transaction hash or first block>
import { createPublicClient, http, parseAbi, parseEventLogs } from 'viem';

const token = '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168';
const agent = '0x39BC3261547ad2b4f44C673B324Fb4Be782D7697';
const studio = 'https://offrouter.org/v1/studio/agents/0x002ab5ca9ce6acc02ba340593a43fe96/public';
const rpc = createPublicClient({transport:http('https://rpc.mainnet.chain.robinhood.com')});
const abi = parseAbi([
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'event AuthorizationUsed(address indexed authorizer, bytes32 indexed nonce)',
]);
const timestamp = async blockNumber => new Date(Number((await rpc.getBlock({blockNumber})).timestamp)*1000).toISOString();

async function inspect(hash) {
  const receipt = await rpc.getTransactionReceipt({hash});
  const logs = parseEventLogs({abi,logs:receipt.logs.filter(log=>log.address.toLowerCase()===token.toLowerCase())});
  const incoming = logs.filter(l=>l.eventName==='Transfer' && l.args.to.toLowerCase()===agent.toLowerCase());
  const matching = incoming.filter(l=>l.args.value===30000n && logs.some(a=>
    a.eventName==='AuthorizationUsed' && a.args.authorizer.toLowerCase()===l.args.from.toLowerCase()));
  const verified = receipt.status==='success' && matching.length===1;
  console.log(JSON.stringify({
    block:Number(receipt.blockNumber),at:await timestamp(receipt.blockNumber),status:receipt.status,
    incomingAtomic:incoming.map(l=>l.args.value.toString()),matchingAuthorizations:matching.length,
    ...verified && {explorer:'https://robinhoodchain.blockscout.com/tx/'+hash},
  }));
  return verified;
}

async function main(input) {
  if (!/^(0x[a-f0-9]{64}|[0-9]+)$/i.test(input||'')) throw Error('Provide a public transaction hash or first block number.');
  if (await rpc.getChainId()!==4663) throw Error('Unexpected chain.');
  const last=await rpc.getBlockNumber();
  const hashes=new Set();
  if (input.startsWith('0x')) hashes.add(input);
  else {
    const first=BigInt(input);
    if (first>last || last-first>100000n) throw Error('Choose a block within the last 100,000 blocks.');
    for(let i=first;i<=last;i+=1500n) {
      const logs=await rpc.getLogs({address:token,event:abi[0],args:{to:agent},fromBlock:i,toBlock:i+1499n>last?last:i+1499n});
      for (const l of logs) hashes.add(l.transactionHash);
    }
  }
  let count=0;
  for (const hash of hashes) if(await inspect(hash)) count++;
  console.log(JSON.stringify({through:Number(last),at:await timestamp(last),matchingTransactions:count}));
  if(input.startsWith('0x') && !count) process.exitCode=2;
  const response=await fetch(studio,{cache:'no-store'});
  if(!response.ok)throw Error('Studio history unavailable.');
  const card=await response.json();
  if(card.address.toLowerCase()!==agent.toLowerCase() || card.chat?.token?.toLowerCase()!==token.toLowerCase()) throw Error('Studio configuration changed.');
  const chats=card.runs.filter(r=>r.kind==='chat').slice(0,3);
  console.log('Recent Studio chats, shared across clients',chats.map(r=>({at:new Date(r.at*1000).toISOString(),ok:r.ok})));
  console.log('A transfer alone cannot identify the client or prove delivery of a private reply.');
}
main(process.argv[2]).catch(e=>{console.error(e.shortMessage||e.message);process.exitCode=1});
